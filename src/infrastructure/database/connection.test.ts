import { describe, expect, it } from "vitest";
import { databaseConnectionOptions } from "./connection.js";

const host = "fixture.us-east-1.rds.amazonaws.com";
const rds = {
    RDS_DATABASE_HOST: host,
    RDS_DATABASE_NAME: "zep_docx",
    RDS_DATABASE_USER: "zep_docx_runtime",
};
const url = `postgresql://zep_docx_runtime:fixture%40password@${host}:5432/zep_docx`;

describe("database connection options", () => {
    it("preserves other hosts and provider-specific options outside RDS mode", () => {
        const DATABASE_URL = "postgresql://fixture:fixture@postgres.example.test/zep_docx?sslmode=require";
        expect(databaseConnectionOptions({ DATABASE_URL })).toEqual({ connectionString: DATABASE_URL });
    });

    it("requires a trusted certificate and selects the exact RDS database and role", () => {
        expect(databaseConnectionOptions({ ...rds, DATABASE_URL: url })).toMatchObject({
            host, port: 5432, user: "zep_docx_runtime", database: "zep_docx", password: "fixture@password",
            ssl: { ca: expect.stringContaining("BEGIN CERTIFICATE"), rejectUnauthorized: true },
        });
    });

    it.each([
        url.replace(host, "fixture.neon.tech"),
        url.replace("zep_docx_runtime", "master"),
        url + "?sslmode=disable",
        url.replace(":5432", ":5433"),
    ])("rejects a connection string that can bypass the RDS target", DATABASE_URL => {
        expect(() => databaseConnectionOptions({ ...rds, DATABASE_URL })).toThrow("configured database");
    });
});
