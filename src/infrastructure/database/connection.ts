import { readFileSync } from "node:fs";
import type { ClientConfig } from "pg";

type DatabaseEnvironment = {
    DATABASE_URL: string;
    RDS_DATABASE_HOST?: string;
    RDS_DATABASE_NAME?: string;
    RDS_DATABASE_USER?: string;
};

export function databaseConnectionOptions(environment: DatabaseEnvironment): ClientConfig {
    const { DATABASE_URL, RDS_DATABASE_HOST, RDS_DATABASE_NAME, RDS_DATABASE_USER } = environment;
    if ([RDS_DATABASE_HOST, RDS_DATABASE_NAME, RDS_DATABASE_USER].every(value => value === undefined)) {
        return { connectionString: DATABASE_URL };
    }

    const url = URL.parse(DATABASE_URL);
    if (!RDS_DATABASE_HOST?.endsWith(".rds.amazonaws.com") || !RDS_DATABASE_NAME || !RDS_DATABASE_USER ||
        !url || !["postgresql:", "postgres:"].includes(url.protocol) ||
        url.hostname !== RDS_DATABASE_HOST || (url.port && url.port !== "5432") ||
        url.pathname !== `/${RDS_DATABASE_NAME}` || url.username !== RDS_DATABASE_USER ||
        !url.password || url.search || url.hash) {
        throw new Error("The RDS connection must target the configured database and runtime role without URL options.");
    }

    return {
        host: url.hostname,
        port: 5432,
        database: RDS_DATABASE_NAME,
        user: RDS_DATABASE_USER,
        password: decodeURIComponent(url.password),
        ssl: {
            ca: readFileSync(new URL("../../../aws/rds/us-east-1-bundle.pem", import.meta.url), "utf8"),
            rejectUnauthorized: true,
        },
    };
}
