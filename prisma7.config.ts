import { fileURLToPath } from "node:url";
import { defineConfig } from "prisma/config";
import database from "./aws/rds/development.json";

const args = process.argv.slice(2);
const databaseCommand = args.findIndex(arg => arg === "db" || arg === "migrate");
const group = args[databaseCommand];
const command = args[databaseCommand + 1];

if (group === "db" || (group === "migrate" && !["status", "diff", "deploy", "resolve"].includes(command))) {
    throw new Error("Destructive or interactive Prisma database commands are disabled in this shared RDS project.");
}
if (group === "migrate" && ["deploy", "resolve"].includes(command) &&
    (process.env.NODE_ENV === "test" || process.env.PRISMA_ALLOW_RDS_MIGRATIONS !== "1")) {
    throw new Error("Prisma migration changes require a separately approved operator session.");
}

// Build and schema validation are offline. Application credentials are never loaded by the Prisma CLI.
const operatorUrl = process.env.PRISMA_MIGRATION_URL;
let datasource: { url: string } | undefined;
if (group === "migrate" && operatorUrl) {
    const url = URL.parse(operatorUrl);
    if (!url || !["postgres:", "postgresql:"].includes(url.protocol) ||
        url.hostname !== database.host || (url.port && Number(url.port) !== database.port) ||
        url.pathname !== `/${database.database}` || url.username !== database.migrationRole ||
        !url.password || /[?#]/.test(operatorUrl)) {
        throw new Error("PRISMA_MIGRATION_URL must use the approved private RDS endpoint and migration login without URL options.");
    }
    url.searchParams.set("sslmode", "require");
    url.searchParams.set("sslaccept", "strict");
    url.searchParams.set("sslcert", fileURLToPath(new URL("./aws/rds/us-east-1-bundle.pem", import.meta.url)));
    datasource = { url: url.href };
}
if (group === "migrate" && ["status", "deploy", "resolve"].includes(command) && !datasource) {
    throw new Error("A protected PRISMA_MIGRATION_URL is required for this RDS operator command.");
}

export default defineConfig({
    schema: "prisma/schema.prisma",
    migrations: { path: "prisma/migrations" },
    ...(datasource && { datasource }),
});
