import { readFileSync } from "node:fs";
import type { ClientConfig, PoolConfig } from "pg";

type DatabaseEnvironment = {
    DATABASE_URL: string;
    NODE_ENV: "development" | "production" | "test";
};

const rds = JSON.parse(readFileSync(new URL("../../../aws/rds/development.json", import.meta.url), "utf8")) as {
    host: string;
    database: string;
    port: number;
    localPort: number;
    localRole: string;
    runtimeRole: string;
};
const ca = new URL("../../../aws/rds/us-east-1-bundle.pem", import.meta.url);

function databaseTarget({ DATABASE_URL, NODE_ENV }: DatabaseEnvironment) {
    const url = URL.parse(DATABASE_URL);
    if (!url || !["postgresql:", "postgres:"].includes(url.protocol) || !url.username ||
        !url.password || /[?#]/.test(DATABASE_URL)) {
        throw new Error("DATABASE_URL must contain PostgreSQL credentials and a database without URL options.");
    }
    let password: string;
    try {
        password = decodeURIComponent(url.password);
    } catch {
        throw new Error("DATABASE_URL contains invalid percent-encoding.");
    }

    // Test connections are explicit and cannot resolve to the shared RDS tunnel or hostname.
    if (NODE_ENV === "test") {
        if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
            Number(url.port) === rds.localPort || !/^\/[\w-]+_(?:test|ci|build)$/.test(url.pathname)) {
            throw new Error("Tests must use a disposable loopback database and may not use the RDS tunnel.");
        }
        return { url, password };
    }

    const role = NODE_ENV === "development" ? rds.localRole : rds.runtimeRole;
    if (url.hostname !== rds.host || (url.port && Number(url.port) !== rds.port) ||
        url.pathname !== `/${rds.database}` || url.username !== role) {
        throw new Error(`DATABASE_URL must use the configured private RDS endpoint, database and ${role} login.`);
    }
    return { url, password };
}

export function validateDatabaseTarget(environment: DatabaseEnvironment): void {
    databaseTarget(environment);
}

export function databaseConnectionOptions(environment: DatabaseEnvironment): ClientConfig {
    const { url, password } = databaseTarget(environment);
    if (environment.NODE_ENV === "test") return { connectionString: url.href };

    const local = environment.NODE_ENV === "development";
    return {
        host: local ? "127.0.0.1" : rds.host,
        port: local ? rds.localPort : rds.port,
        database: rds.database,
        user: url.username,
        password,
        ssl: { ca: readFileSync(ca, "utf8"), servername: rds.host, rejectUnauthorized: true },
    };
}

export function databasePoolOptions(environment: DatabaseEnvironment & { DB_POOL_MAX: number }): PoolConfig {
    return {
        ...databaseConnectionOptions(environment),
        max: environment.DB_POOL_MAX,
        connectionTimeoutMillis: 10_000,
        // Keep a tunneled development connection across short pauses between requests.
        idleTimeoutMillis: environment.NODE_ENV === "development" ? 120_000 : 30_000,
    };
}
