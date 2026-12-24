import { spawnSync } from "node:child_process";
import database from "./development.json" with { type: "json" };

const aws = process.platform === "win32" ? "aws.exe" : "aws";
const options = ["--profile", "zep-docx-dev", "--region", database.region];
const identity = spawnSync(aws, [
    "sts", "get-caller-identity", ...options, "--query", "Account", "--output", "text",
], { encoding: "utf8", windowsHide: true });
if (identity.status !== 0 || identity.stdout.trim() !== database.account) {
    console.error("The zep-docx-dev AWS profile must authenticate to the configured RDS account.");
    process.exit(1);
}
console.log(`Forwarding 127.0.0.1:${database.localPort} to the private RDS instance. Keep this terminal open.`);
const session = spawnSync(aws, [
    "ssm", "start-session", ...options, "--target", "i-07bb05176fa92f1e8",
    "--document-name", "AWS-StartPortForwardingSessionToRemoteHost",
    "--parameters", JSON.stringify({
        host: [database.host], portNumber: [String(database.port)], localPortNumber: [String(database.localPort)],
    }),
], { stdio: "inherit" });
if (session.error) console.error("AWS CLI and the Session Manager Plugin are required to open the tunnel.");
process.exitCode = session.status ?? 1;
