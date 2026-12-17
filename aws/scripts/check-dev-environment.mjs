import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { checkRdsNetwork } from "./check-rds-network.mjs";
import database from "../rds/development.json" with { type: "json" };

function fail(message) {
    console.error(message);
    process.exit(1);
}

const [templatePath, profile, migrationGroupId] = process.argv.slice(2);
if (!templatePath || !profile || !migrationGroupId) {
    fail("Usage: node aws/scripts/check-dev-environment.mjs <template.json> <aws-profile> <migration-security-group>");
}

const aws = (args) => spawnSync("aws", [
    ...args, "--profile", profile, "--region", "us-east-1", "--no-cli-pager",
], { encoding: "utf8", windowsHide: true });
function awsJson(args) {
    const result = aws([...args, "--output", "json"]);
    if (result.status !== 0) throw new Error(`Preflight could not read ${args[0]} ${args[1]}.`);
    return JSON.parse(result.stdout);
}
const identity = aws(["sts", "get-caller-identity", "--query", "Account", "--output", "text"]);
if (identity.status !== 0 || identity.stdout.trim() !== "718468742783") {
    fail("Expected AWS account 718468742783 for development preflight.");
}

let lambda;
try {
    const template = JSON.parse(readFileSync(templatePath, "utf8"));
    lambda = Object.values(template.Resources).find(resource =>
        resource.Type === "AWS::Lambda::Function" && resource.Properties.FunctionName === "zep-docx-dev-api").Properties;
} catch {
    fail("The synthesized development Lambda environment could not be read.");
}
try {
    checkRdsNetwork(lambda, migrationGroupId, awsJson);
} catch (error) {
    fail(error.message);
}
const variables = Object.entries(lambda.Environment.Variables);
if (lambda.Environment.Variables.DATABASE_URL !== "{{resolve:secretsmanager:zep-docx/dev/api:SecretString:RDS_DATABASE_URL::}}" ||
    lambda.Environment.Variables.RDS_DATABASE_HOST !== database.host ||
    lambda.Environment.Variables.RDS_DATABASE_NAME !== database.database ||
    lambda.Environment.Variables.RDS_DATABASE_USER !== database.runtimeRole) {
    fail("The synthesized function must use the reviewed RDS endpoint and runtime secret field.");
}

const secretName = "zep-docx/dev/api";
const result = aws(["secretsmanager", "get-secret-value", "--secret-id", secretName,
    "--query", "SecretString", "--output", "json"]);
let secret;
try {
    if (result.status !== 0) throw new Error();
    secret = JSON.parse(JSON.parse(result.stdout));
    if (!secret || typeof secret !== "object" || Array.isArray(secret)) throw new Error();
} catch {
    fail("The development secret must be readable and contain a JSON object.");
}

const reference = /^\{\{resolve:secretsmanager:zep-docx\/dev\/api:SecretString:([A-Z0-9_]+)::\}\}$/;
const environment = {};
for (const [key, value] of variables) {
    if (typeof value !== "string") fail(`Unexpected template expression for ${key}.`);
    const field = value.match(reference)?.[1];
    if (!field && value.startsWith("{{resolve:")) fail(`Unexpected secret reference for ${key}.`);
    const resolved = field ? secret[field] : value;
    if (typeof resolved !== "string" || !resolved.trim()) fail(`Missing value for ${key}.`);
    environment[key] = resolved;
}

for (const name of ["DATABASE_URL", "RDS_DATABASE_URL", "JWT_SECRET", "INVITATION_ENCRYPTION_KEY", "DB_HEALTH_TOKEN"]) {
    if (typeof secret[name] !== "string" || !secret[name].trim()) fail(`The development secret is missing ${name}.`);
}
if (!/^[a-fA-F0-9]{128}$/.test(secret.JWT_SECRET) || !/^[a-fA-F0-9]{64}$/.test(secret.INVITATION_ENCRYPTION_KEY)) {
    fail("The development application keys do not match the required formats.");
}
if (environment.DB_POOL_MAX !== "1" || environment.JOB_PROVIDER !== "local" ||
    environment.EMAIL_PROVIDER !== "none" || environment.STORAGE_ENABLED !== "false") {
    fail("The Lambda smoke-test environment does not use its required restricted settings.");
}

const size = Object.entries(environment).reduce((bytes, [key, value]) =>
    bytes + Buffer.byteLength(key) + Buffer.byteLength(value), 0);
if (size > 4096) fail(`Lambda environment uses ${size} UTF-8 bytes. The limit is 4096.`);

const envModule = new URL("../../dist/config/env.js", import.meta.url).href;
const databaseModule = new URL("../../dist/infrastructure/database/connection.js", import.meta.url).href;
const validation = spawnSync(process.execPath, [
    "--input-type=module", "-e",
    `const { env } = await import(${JSON.stringify(envModule)});
     const { databaseConnectionOptions } = await import(${JSON.stringify(databaseModule)});
     databaseConnectionOptions(env);`,
], {
    env: { ...environment, DOTENV_CONFIG_PATH: "unused-phase6-preflight.env" },
    stdio: "ignore",
    windowsHide: true,
});
if (validation.status !== 0) fail("Build the backend and verify the RDS URL, application environment and CA bundle.");
console.log(`Development Lambda environment validates and uses ${size}/4096 UTF-8 bytes.`);
