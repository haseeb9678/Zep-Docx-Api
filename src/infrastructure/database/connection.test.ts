import { describe, expect, it } from "vitest";
import { databaseConnectionOptions, databasePoolOptions } from "./connection.js";

const host = "zep-doc-prod.cwz6gyku4cwa.us-east-1.rds.amazonaws.com";
const local = `postgresql://zep_docx_development:fixture%40token@${host}:5432/zep`;
const lambda = `postgresql://zep_docx_runtime:fixture@${host}:5432/zep`;

describe("RDS database connection", () => {
    it("uses the loopback socket while validating the RDS hostname and certificate", () => {
        expect(databaseConnectionOptions({ NODE_ENV: "development", DATABASE_URL: local })).toMatchObject({
            host: "127.0.0.1", port: 15432, database: "zep", user: "zep_docx_development", password: "fixture@token",
            ssl: { ca: expect.stringContaining("BEGIN CERTIFICATE"), servername: host, rejectUnauthorized: true },
        });
    });

    it("opens a private RDS socket for the restricted production login", () => {
        expect(databaseConnectionOptions({ NODE_ENV: "production", DATABASE_URL: lambda })).toMatchObject({
            host, port: 5432, database: "zep", user: "zep_docx_runtime",
            ssl: { ca: expect.stringContaining("BEGIN CERTIFICATE"), servername: host, rejectUnauthorized: true },
        });
    });

    it("retains tunneled development connections longer while preserving Lambda pool limits and TLS", () => {
        expect(databasePoolOptions({ NODE_ENV: "development", DATABASE_URL: local, DB_POOL_MAX: 2 })).toMatchObject({
            max: 2, idleTimeoutMillis: 120_000, connectionTimeoutMillis: 10_000,
            ssl: { servername: host, rejectUnauthorized: true },
        });
        expect(databasePoolOptions({ NODE_ENV: "production", DATABASE_URL: lambda, DB_POOL_MAX: 1 })).toMatchObject({
            max: 1, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000,
            ssl: { servername: host, rejectUnauthorized: true },
        });
    });

    it.each([
        local.replace(host, "other-db.example.test"),
        local.replace(host, "127.0.0.1"),
        local.replace("5432", "15432"),
        local.replace("/zep", "/unknown"),
        local.replace("zep_docx_development:", "postgres:"),
        local.replace("zep_docx_development:", "zep_docx_migration:"),
        local.replace("zep_docx_development:", "zep_docx_runtime:"),
        local + "?sslmode=require",
        local + "#option",
    ])("rejects a target outside the approved local configuration", DATABASE_URL => {
        expect(() => databaseConnectionOptions({ NODE_ENV: "development", DATABASE_URL })).toThrow(/DATABASE_URL/);
    });

    it("rejects the development role in Lambda", () => {
        expect(() => databaseConnectionOptions({ NODE_ENV: "production", DATABASE_URL: local })).toThrow(/DATABASE_URL/);
    });

    it("permits explicitly named disposable loopback test databases only", () => {
        const DATABASE_URL = "postgresql://fixture:fixture@127.0.0.1:5432/zep_test";
        expect(databaseConnectionOptions({ NODE_ENV: "test", DATABASE_URL })).toEqual({ connectionString: DATABASE_URL });
        expect(() => databaseConnectionOptions({ NODE_ENV: "test", DATABASE_URL: lambda })).toThrow(/Tests must use/);
        expect(() => databaseConnectionOptions({
            NODE_ENV: "test", DATABASE_URL: DATABASE_URL.replace("5432", "15432"),
        })).toThrow(/Tests must use/);
    });
});
