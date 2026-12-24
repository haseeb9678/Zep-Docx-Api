import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Client } from "pg";
import database from "./development.json" with { type: "json" };

const user = process.env.RDS_INSPECT_USER;
if (!user) {
    console.error("Set RDS_INSPECT_USER and provide its password through a protected pgpass file or masked local input.");
    process.exit(1);
}

const require = createRequire(import.meta.url);
const pgpass = createRequire(require.resolve("pg"))("pgpass");
const tunnelPort = 15432;
const lookupPassword = (host, port) => new Promise(resolve => {
    pgpass({ host, port, database: database.database, user }, resolve);
});
// Match the verified RDS hostname in pgpass even though the socket uses loopback.
const password = process.env.RDS_INSPECT_PASSWORD ??
    await lookupPassword(database.host, tunnelPort) ??
    await lookupPassword(database.host, database.port) ??
    await lookupPassword("127.0.0.1", tunnelPort) ??
    await lookupPassword("localhost", tunnelPort);
if (!password) {
    console.error("No protected pgpass entry matched this RDS login and tunnel.");
    process.exit(1);
}

const client = new Client({
    host: "127.0.0.1",
    port: tunnelPort,
    database: database.database,
    user,
    password,
    ssl: {
        servername: database.host,
        ca: readFileSync(new URL("us-east-1-bundle.pem", import.meta.url)),
        rejectUnauthorized: true,
    },
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
    application_name: "zepdoc-phase03-read-only",
});

try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    const { rows: [connection] } = await client.query(`
        SELECT current_database() AS database,
               current_setting('server_version') AS version,
               current_setting('rds.force_ssl', true) AS force_ssl,
               ssl, version AS tls_version,
               current_setting('max_connections')::int AS max_connections,
               current_setting('superuser_reserved_connections')::int AS superuser_reserved,
               current_setting('reserved_connections')::int AS reserved,
               (SELECT count(*)::int FROM pg_stat_activity WHERE backend_type = 'client backend') AS clients
        FROM pg_stat_ssl WHERE pid = pg_backend_pid()
    `);
    if (!connection?.ssl || connection.database !== database.database) {
        throw new Error("Unexpected RDS inspection target.");
    }

    const { rows: schemas } = await client.query(`
        SELECT nspname AS name FROM pg_namespace
        WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
        ORDER BY nspname
    `);
    const { rows: tables } = await client.query(`
        SELECT schemaname AS schema, tablename AS name, tableowner AS owner FROM pg_tables
        WHERE schemaname NOT LIKE 'pg\\_%' AND schemaname <> 'information_schema'
        ORDER BY schemaname, tablename
    `);
    const { rows: roles } = await client.query(`
        SELECT r.rolname AS name, r.rolcanlogin AS login, r.rolsuper AS superuser,
               r.rolcreatedb AS create_database, r.rolcreaterole AS create_role,
               has_database_privilege(r.oid, current_database(), 'CONNECT') AS connect,
               has_database_privilege(r.oid, current_database(), 'TEMP') AS temp,
               has_schema_privilege(r.oid, 'public', 'USAGE') AS public_usage,
               has_schema_privilege(r.oid, 'public', 'CREATE') AS public_create,
               ARRAY(SELECT parent.rolname
                     FROM pg_auth_members m JOIN pg_roles parent ON parent.oid = m.roleid
                     WHERE m.member = r.oid ORDER BY parent.rolname) AS memberships
        FROM pg_roles r WHERE r.rolname NOT LIKE 'pg\\_%' ORDER BY r.rolname
    `);
    const { rows: extensions } = await client.query(`
        SELECT e.extname AS name, e.extversion AS version, n.nspname AS schema
        FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        ORDER BY e.extname
    `);
    const { rows: [applicationObjects] } = await client.query(`
        SELECT (SELECT count(*)::int FROM pg_class WHERE relnamespace = 'public'::regnamespace) AS relations,
               (SELECT count(*)::int FROM pg_proc WHERE pronamespace = 'public'::regnamespace) AS routines,
               (SELECT count(*)::int FROM pg_type WHERE typnamespace = 'public'::regnamespace) AS types
    `);
    const { rows: [permissions] } = await client.query(`
        SELECT current_user AS inspected_as, current_setting('transaction_read_only') AS read_only,
               datacl AS database_acl, (SELECT nspacl FROM pg_namespace WHERE nspname = 'public') AS public_acl
        FROM pg_database WHERE datname = current_database()
    `);
    const migrationLedger = tables.some(table => table.schema === "public" && table.name === "_prisma_migrations")
        ? (await client.query(`
            SELECT migration_name, started_at, finished_at, rolled_back_at
            FROM public._prisma_migrations ORDER BY started_at, migration_name
        `)).rows
        : null;
    const availableOrdinaryConnections = Math.max(0,
        connection.max_connections - connection.superuser_reserved - connection.reserved - connection.clients);
    console.log(JSON.stringify({
        connection: { ...connection, availableOrdinaryConnections },
        permissions, schemas, tables, extensions, roles, applicationObjects, migrationLedger,
    }, null, 2));
} catch (error) {
    const code = typeof error.code === "string" && /^[A-Z0-9_]+$/.test(error.code) ? ` (${error.code})` : "";
    console.error(`Verified read-only RDS inspection could not be completed${code}.`);
    process.exitCode = 1;
} finally {
    if (client.readyForQuery) await client.query("ROLLBACK");
    await client.end();
}
