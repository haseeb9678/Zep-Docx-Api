import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { Client, escapeIdentifier } from "pg";
import config from "./development.json" with { type: "json" };

const ca = readFileSync(new URL("us-east-1-bundle.pem", import.meta.url));
const requireCheck = (condition, message) => {
    if (!condition) throw new Error(message);
};
const hash = value => createHash("sha256").update(value).digest("hex");

async function useClient(settings, action) {
    const client = new Client({ connectionTimeoutMillis: 15000, ...settings });
    await client.connect();
    try { return await action(client); }
    finally { await client.end(); }
}

function tunnel(user, password) {
    return {
        host: "127.0.0.1", port: config.localPort, database: config.database, user, password,
        ssl: { ca, servername: config.host, rejectUnauthorized: true },
    };
}

async function identity(client, user) {
    const { rows: [session] } = await client.query(`
        SELECT current_user AS username, current_database() AS database,
               current_setting('server_version') AS postgres, ssl, version AS tls
        FROM pg_stat_ssl WHERE pid = pg_backend_pid()`);
    requireCheck(session?.ssl && session.username === user && session.database === config.database &&
        /^18\.3(?:\s|$)/.test(session.postgres), "RDS identity verification failed");
    return session;
}

async function catalog(client) {
    const queries = {
        tables: `SELECT relname AS name, relkind AS kind, relrowsecurity, relforcerowsecurity
            FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p')
                AND relname <> '_prisma_migrations' ORDER BY 1`,
        columns: `SELECT c.relname || '.' || a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type,
            a.attnotnull AS required, a.attidentity AS identity, a.attgenerated AS generated,
            pg_get_expr(d.adbin, d.adrelid) AS default
            FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
            LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
            WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r','p')
                AND c.relname <> '_prisma_migrations' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1`,
        enums: `SELECT t.typname AS name, array_agg(e.enumlabel ORDER BY e.enumsortorder) AS labels
            FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
            WHERE t.typnamespace = 'public'::regnamespace GROUP BY 1 ORDER BY 1`,
        indexes: `SELECT c.relname || '.' || i.relname AS name, pg_get_indexdef(i.oid) AS definition,
            x.indisvalid AS valid FROM pg_index x JOIN pg_class c ON c.oid = x.indrelid
            JOIN pg_class i ON i.oid = x.indexrelid WHERE c.relnamespace = 'public'::regnamespace
                AND c.relname <> '_prisma_migrations' ORDER BY 1`,
        constraints: `SELECT c.relname || '.' || x.conname AS name, x.contype AS kind,
            pg_get_constraintdef(x.oid) AS definition, x.convalidated AS valid
            FROM pg_constraint x JOIN pg_class c ON c.oid = x.conrelid
            WHERE c.relnamespace = 'public'::regnamespace AND c.relname <> '_prisma_migrations' ORDER BY 1`,
        sequences: `SELECT sequencename AS name, data_type, start_value, min_value, max_value, increment_by,
            cycle, cache_size FROM pg_sequences WHERE schemaname = 'public' ORDER BY 1`,
        routines: `SELECT p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS name,
            pg_get_functiondef(p.oid) AS definition FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f','p','w') ORDER BY 1`,
        triggers: `SELECT c.relname || '.' || t.tgname AS name, pg_get_triggerdef(t.oid) AS definition,
            t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal ORDER BY 1`,
        views: `SELECT relname AS name, relkind AS kind, pg_get_viewdef(oid) AS definition FROM pg_class
            WHERE relnamespace = 'public'::regnamespace AND relkind IN ('v','m') ORDER BY 1`,
        policies: `SELECT tablename || '.' || policyname AS name, permissive, roles, cmd, qual, with_check
            FROM pg_policies WHERE schemaname = 'public' ORDER BY 1`,
        extensions: `SELECT e.extname AS name, e.extversion AS version, n.nspname AS schema FROM pg_extension e
            JOIN pg_namespace n ON n.oid = e.extnamespace ORDER BY 1`,
        ledger: `SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS finished,
            rolled_back_at IS NOT NULL AS rolled_back FROM public._prisma_migrations ORDER BY 1`,
    };
    const result = {};
    for (const [key, sql] of Object.entries(queries)) {
        result[key] = (await client.query(sql)).rows.map(row =>
            key === "ledger" || key === "extensions" ? row :
                { name: row.name, ...(row.kind ? { kind: row.kind } : {}), hash: hash(JSON.stringify(row)) });
    }
    return result;
}

async function readOnly(client, action) {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    try { return await action(); }
    finally { await client.query("ROLLBACK"); }
}

async function audit(passwords) {
    const schema = await useClient(tunnel(config.migrationRole, passwords.migration), client => readOnly(client, async () => {
        const session = await identity(client, config.migrationRole);
        const objects = await catalog(client);
        const directory = new URL("../../prisma/migrations/", import.meta.url);
        const approved = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
        requireCheck(approved.length === 24 && objects.ledger.length === 24, "Expected 24 migrations");
        for (const name of approved) {
            const source = readFileSync(new URL(`${name}/migration.sql`, directory), "utf8");
            requireCheck(objects.ledger.some(row => row.name === name && row.finished && !row.rolled_back &&
                [hash(source), hash(source.replace(/\r\n/g, "\n"))].includes(row.checksum)), "Ledger checksum or status mismatch");
        }
        const rowCounts = {};
        for (const { name } of objects.tables) {
            rowCounts[name] = Number((await client.query(`SELECT count(*) AS rows FROM public.${escapeIdentifier(name)}`)).rows[0].rows);
        }
        requireCheck(Object.values(rowCounts).every(count => count === 0), "An application table contains data");
        const foreignKeys = objects.constraints.filter(row => row.kind === "f").length;
        requireCheck(foreignKeys === 53, "Foreign-key count differs from the rehearsal");
        const { rows: roleRights } = await client.query(`
            SELECT rolname AS name, rolcanlogin AS login, rolsuper AS superuser, rolcreatedb AS createdb,
                rolcreaterole AS createrole, rolreplication AS replication, rolbypassrls AS bypassrls, rolinherit AS inherit,
                has_database_privilege(oid, current_database(), 'CONNECT') AS connect,
                has_database_privilege(oid, current_database(), 'CREATE') AS database_create,
                has_database_privilege(oid, current_database(), 'TEMP') AS temp,
                has_schema_privilege(oid, 'public', 'USAGE') AS usage,
                has_schema_privilege(oid, 'public', 'CREATE') AS schema_create,
                (SELECT count(*)::int FROM pg_auth_members m WHERE m.member = r.oid) AS memberships
            FROM pg_roles r WHERE rolname = ANY($1::text[]) ORDER BY 1`, [[config.runtimeRole, config.migrationRole]]);
        requireCheck(roleRights.length === 2 && roleRights.every(r => r.login && r.connect && r.usage &&
            !r.superuser && !r.createdb && !r.createrole && !r.replication && !r.bypassrls && !r.inherit &&
            !r.database_create && !r.temp && r.memberships === 0 && r.schema_create === (r.name === config.migrationRole)),
        "A database login has unexpected privileges");
        const { rows: [ownership] } = await client.query(`
            SELECT count(*)::int AS tables, count(*) FILTER (WHERE c.relowner = current_user::regrole)::int AS owned
            FROM pg_class c WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p')`);
        requireCheck(ownership.tables === objects.tables.length + 1 && ownership.owned === ownership.tables,
            "Migration role should own every application table and the ledger");
        return { session, catalog: objects, rowCounts, roleRights, ownership, foreignKeys };
    }));
    const runtime = await useClient(tunnel(config.runtimeRole, passwords.runtime), client => readOnly(client, async () => {
        const session = await identity(client, config.runtimeRole);
        const { rows: [health] } = await client.query("SELECT 1 AS ok");
        await client.query("SAVEPOINT permission_probe");
        let denied = false;
        try { await client.query("SELECT 1 FROM public._prisma_migrations LIMIT 0"); }
        catch (error) { if (error.code !== "42501") throw error; denied = true; }
        await client.query("ROLLBACK TO permission_probe");
        const { rows: [rights] } = await client.query(`
            SELECT count(*) FILTER (WHERE has_table_privilege(c.oid,
                'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR c.relowner = current_user::regrole)::int AS tables_with_access
            FROM pg_class c WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r','p')`);
        requireCheck(health.ok === 1 && denied && rights.tables_with_access === 0, "Runtime permissions or health failed");
        return { session, health: true, ledgerDenied: true, applicationTableAccess: rights.tables_with_access };
    }));
    return { ...schema, runtime };
}

const action = process.argv[2];
try {
    requireCheck(action === "audit", "Use the audit command");
    const passwords = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
    const output = await audit(passwords);
    console.log(JSON.stringify(output, null, 2));
} catch (error) {
    const safe = /^[A-Z][A-Za-z -]+$/.test(error.message) ? error.message : undefined;
    console.error(`Phase 04 ${action} failed${error.code ? ` (${error.code})` : safe ? `: ${safe}` : ""}.`);
    process.exitCode = 1;
}
