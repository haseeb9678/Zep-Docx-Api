import { spawnSync } from "node:child_process";
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client, escapeIdentifier, escapeLiteral } from "pg";
import database from "./development.json" with { type: "json" };

const root = new URL("../../", import.meta.url);
const baselineEnd = "20261211150000_admin_audit_history_indexes";
const phaseEightRepair = "20261204141826_phase_8_mig";
const wrappedMigration = "20261204150000_phase_three_single_document_architecture";
const finalizationForeignKey = "20261204193200_phase_eight_finalization_revision_fk";
const receipt = "public._zep_docx_stage02_baseline";
const lock = 219480201;
const caUrl = new URL("us-east-1-bundle.pem", import.meta.url);

const sha256 = value => createHash("sha256").update(value).digest("hex");
const migrationUrl = path => new URL(`prisma/migrations/${path}`, root);

function history() {
    const allNames = readdirSync(migrationUrl(""), { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name).sort();
    const names = allNames.filter(name => name <= baselineEnd);
    if (names.length !== 23 || names.at(-1) !== baselineEnd ||
        !names.includes(phaseEightRepair) || !names.includes(finalizationForeignKey)) {
        throw new Error("The reviewed Stage 02 baseline migration list has changed.");
    }
    const sql = new Map(allNames.map(name => [name, readFileSync(migrationUrl(`${name}/migration.sql`), "utf8")]));
    const order = names.filter(name => name !== phaseEightRepair);
    order.splice(order.indexOf(finalizationForeignKey) + 1, 0, phaseEightRepair);
    const digest = sha256(JSON.stringify(order.map(name => [name, sha256(sql.get(name).replace(/\r\n/g, "\n"))])));
    return { names, order, sql, digest };
}

function baselineSql(name, source) {
    if (name !== wrappedMigration) return source;
    // Prisma's original file keeps its transaction and checksum. The replay owns one encompassing transaction.
    const wrapper = /^BEGIN;\r?\n([\s\S]+)\r?\nCOMMIT;\s*$/.exec(source);
    if (!wrapper) throw new Error("The reviewed Phase 3 migration transaction wrapper has changed.");
    return wrapper[1];
}

async function countSchemaObjects(client) {
    const { rows: [result] } = await client.query(`
        WITH user_schemas AS (
            SELECT oid, nspname FROM pg_namespace
            WHERE left(nspname, 3) <> 'pg_' AND nspname <> 'information_schema'
        )
        SELECT ((SELECT count(*) FROM user_schemas WHERE nspname <> 'public')
            + (SELECT count(*) FROM pg_class WHERE relnamespace IN (SELECT oid FROM user_schemas))
            + (SELECT count(*) FROM pg_proc WHERE pronamespace IN (SELECT oid FROM user_schemas))
            + (SELECT count(*) FROM pg_type WHERE typnamespace IN (SELECT oid FROM user_schemas))
            + (SELECT count(*) FROM pg_extension WHERE extname <> 'plpgsql'))::int AS objects
    `);
    return result.objects;
}

async function requireEmpty(client) {
    if (await countSchemaObjects(client)) {
        throw new Error("The target contains existing database objects. Stop and review it before initialization.");
    }
}

function scramVerifier(password) {
    if (!/^[a-f0-9]{64}$/.test(password ?? "")) {
        throw new Error("Supply a unique 32-byte hexadecimal password for each database login.");
    }
    const salt = randomBytes(16);
    const salted = pbkdf2Sync(password, salt, 4096, 32, "sha256");
    const hmac = label => createHmac("sha256", salted).update(label).digest();
    const stored = createHash("sha256").update(hmac("Client Key")).digest("base64");
    return `SCRAM-SHA-256$4096:${salt.toString("base64")}$${stored}:${hmac("Server Key").toString("base64")}`;
}

export async function createDatabaseRoles(client, config, passwords) {
    if (passwords.runtime === passwords.migration) throw new Error("Use separate credentials for each database role.");
    const runtimeVerifier = escapeLiteral(scramVerifier(passwords.runtime));
    const migrationVerifier = escapeLiteral(scramVerifier(passwords.migration));
    const runtime = escapeIdentifier(config.runtimeRole);
    const migration = escapeIdentifier(config.migrationRole);
    const databaseName = escapeIdentifier(config.database);

    await client.query("BEGIN");
    try {
        await client.query("SELECT pg_advisory_xact_lock($1)", [lock]);
        await requireEmpty(client);
        const { rowCount } = await client.query("SELECT 1 FROM pg_roles WHERE rolname = ANY($1)", [
            [config.runtimeRole, config.migrationRole],
        ]);
        if (rowCount) throw new Error("A target role already exists. Review its ownership and credentials.");
        const attributes = "LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT";
        await client.query(`CREATE ROLE ${runtime} ${attributes} PASSWORD ${runtimeVerifier}`);
        await client.query(`CREATE ROLE ${migration} ${attributes} PASSWORD ${migrationVerifier}`);
        await client.query(`REVOKE CONNECT, TEMPORARY ON DATABASE ${databaseName} FROM PUBLIC`);
        await client.query("REVOKE CREATE, USAGE ON SCHEMA public FROM PUBLIC");
        await client.query(`GRANT CONNECT ON DATABASE ${databaseName} TO ${runtime}, ${migration}`);
        await client.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${migration}`);
        await client.query(`GRANT USAGE ON SCHEMA public TO ${runtime}`);
        await client.query("COMMIT");
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    }
}

export async function initializeBaseline(client, prisma) {
    const { names, order, sql, digest } = history();
    const { rows: [state] } = await client.query("SELECT pg_try_advisory_lock($1) AS locked", [lock]);
    if (!state.locked) throw new Error("An initialization is already running for this database.");
    try {
        const { rows: [existing] } = await client.query("SELECT to_regclass($1) AS receipt", [receipt]);
        if (existing.receipt) {
            const { rows } = await client.query(`SELECT digest FROM ${receipt}`);
            if (rows.length !== 1 || rows[0].digest !== digest) throw new Error("The baseline receipt does not match this release.");
        } else {
            await client.query("BEGIN");
            try {
                await requireEmpty(client);
                await client.query("SET LOCAL search_path TO public");
                for (const name of order) {
                    try {
                        await client.query(baselineSql(name, sql.get(name)));
                    } catch {
                        throw new Error(`Baseline SQL failed at migration ${name}.`);
                    }
                }
                await client.query(`CREATE TABLE ${receipt} (digest text PRIMARY KEY)`);
                await client.query(`INSERT INTO ${receipt} VALUES ($1)`, [digest]);
                await client.query("COMMIT");
            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            }
        }

        const { rows: [ledger] } = await client.query("SELECT to_regclass('public._prisma_migrations') AS present");
        const records = ledger.present ? (await client.query(
            "SELECT migration_name, checksum, finished_at, rolled_back_at FROM public._prisma_migrations",
        )).rows : [];
        const applied = new Set();
        for (const record of records) {
            const source = sql.get(record.migration_name);
            if (!source || ![sha256(source), sha256(source.replace(/\r\n/g, "\n"))].includes(record.checksum) ||
                !record.finished_at || record.rolled_back_at || applied.has(record.migration_name)) {
                throw new Error("The existing Prisma ledger differs from the reviewed baseline.");
            }
            applied.add(record.migration_name);
        }
        for (const name of names) {
            if (!applied.has(name)) prisma("resolve", "--applied", name);
        }
        prisma("deploy");
        prisma("status");
        await client.query(`DROP TABLE ${receipt}`);
        prisma("diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--exit-code");
        return names.length;
    } finally {
        await client.query("SELECT pg_advisory_unlock($1)", [lock]);
    }
}

export function prismaCommand(connection) {
    const {
        RDS_MASTER_USER, RDS_MASTER_PASSWORD, RDS_MIGRATION_PASSWORD, RDS_RUNTIME_PASSWORD,
        ...migrationEnvironment
    } = process.env;
    return (command, ...args) => {
        const result = spawnSync(process.execPath, [
            fileURLToPath(new URL("node_modules/prisma/build/index.js", root)),
            "migrate", command, "--config", "prisma7.config.ts", ...args,
        ], {
            cwd: root,
            env: {
                ...migrationEnvironment,
                PRISMA_MIGRATION_URL: connection,
                PRISMA_ALLOW_RDS_MIGRATIONS: "1",
                CHECKPOINT_DISABLE: "1",
            },
            encoding: "utf8",
        });
        if (result.status !== 0) {
            const subject = command === "resolve" ? ` for ${args[1]}` : "";
            throw new Error(`Prisma migrate ${command}${subject} failed (exit ${result.status ?? "unknown"}).`);
        }
    };
}

export async function grantRuntimePrivileges(client, config) {
    const { rows: [session] } = await client.query("SELECT current_user AS owner");
    if (session.owner !== config.migrationRole || config.runtimeRole === config.migrationRole) {
        throw new Error("Run application grants as the separate migration owner.");
    }
    const runtime = escapeIdentifier(config.runtimeRole);
    await client.query("BEGIN");
    try {
        await client.query("SELECT pg_advisory_xact_lock($1)", [lock]);
        const { rows: objects } = await client.query(`
            SELECT c.relname, c.relkind
            FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'S')
            AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
            AND c.relname NOT IN ('_prisma_migrations', '_zep_docx_stage02_baseline')
            ORDER BY c.relname
        `);
        if (!objects.some(object => object.relkind !== "S")) {
            throw new Error("No application tables are owned by the migration login.");
        }
        for (const { relname, relkind } of objects) {
            const object = `public.${escapeIdentifier(relname)}`;
            await client.query(relkind === "S"
                ? `GRANT USAGE ON SEQUENCE ${object} TO ${runtime}`
                : `GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE ${object} TO ${runtime}`);
        }
        await client.query("COMMIT");
        return objects.length;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    }
}

async function main(command) {
    if (!["inspect", "roles", "baseline", "grant-runtime", "verify-runtime"].includes(command)) {
        throw new Error("Usage: node aws/rds/initialize.mjs inspect|roles|baseline|grant-runtime|verify-runtime");
    }
    const master = command === "inspect" || command === "roles";
    const migration = command === "baseline" || command === "grant-runtime";
    const user = master ? process.env.RDS_MASTER_USER
        : migration ? database.migrationRole : database.runtimeRole;
    const password = process.env[master ? "RDS_MASTER_PASSWORD"
        : migration ? "RDS_MIGRATION_PASSWORD" : "RDS_RUNTIME_PASSWORD"];
    if (!user || !password) throw new Error("Supply the credential for the requested operation through masked input.");

    const client = new Client({
        host: database.host, port: database.port, database: database.database, user, password,
        ssl: { ca: readFileSync(caUrl, "utf8"), rejectUnauthorized: true },
        connectionTimeoutMillis: 10_000,
    });
    await client.connect();
    try {
        const { rows: [identity] } = await client.query(`
            SELECT current_database() AS database, current_user AS username, ssl
            FROM pg_stat_ssl WHERE pid = pg_backend_pid()
        `);
        if (!identity?.ssl || identity.database !== database.database || identity.username !== user) {
            throw new Error("The verified session identity does not match the RDS target.");
        }
        if (command === "inspect") {
            await client.query("BEGIN READ ONLY");
            await requireEmpty(client);
            await client.query("ROLLBACK");
            console.log("Verified the private RDS database is empty over TLS.");
        } else if (command === "roles") {
            await createDatabaseRoles(client, database, {
                runtime: process.env.RDS_RUNTIME_PASSWORD,
                migration: process.env.RDS_MIGRATION_PASSWORD,
            });
            console.log("Created the restricted runtime and migration roles.");
        } else if (command === "baseline") {
            const url = new URL(`postgresql://${database.host}:${database.port}/${database.database}`);
            url.username = user;
            url.password = password;
            const count = await initializeBaseline(client, prismaCommand(url.href));
            console.log(`Verified the RDS schema and recorded ${count} preserved Prisma migrations.`);
        } else if (command === "grant-runtime") {
            const count = await grantRuntimePrivileges(client, database);
            console.log(`Granted application access on ${count} tables and sequences.`);
        } else {
            const { rows: [rights] } = await client.query(`
                SELECT has_schema_privilege('public', 'USAGE') AS can_use_schema,
                    has_schema_privilege('public', 'CREATE') AS can_create,
                    has_database_privilege(current_database(), 'TEMP') AS can_create_temp,
                    has_table_privilege('public._prisma_migrations', 'SELECT,INSERT,UPDATE,DELETE') AS can_access_ledger
            `);
            if (!rights.can_use_schema || rights.can_create || rights.can_create_temp || rights.can_access_ledger) {
                throw new Error("The runtime role must use the application schema without DDL or ledger access.");
            }
            console.log("The restricted runtime login passed SELECT 1 over verified TLS.");
        }
    } finally {
        await client.end();
    }
}

if (import.meta.main) {
    try {
        await main(process.argv[2]);
    } catch (error) {
        // PostgreSQL and Prisma diagnostics can include SQL or connection details.
        console.error(error.code ? `RDS operation failed (${error.code}).` : error.message);
        process.exitCode = 1;
    }
}
