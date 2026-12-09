import { execFileSync } from "node:child_process";
import { mkdtemp, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("resolves AWS_PROFILE through the real AWS SDK chain without sending a request", async () => {
    const directory = await mkdtemp(join(tmpdir(), "zep-ses-profile-"));
    const configFile = join(directory, "config");
    const credentialsFile = join(directory, "credentials");
    try {
        await writeFile(configFile, "[profile synthetic-profile]\nregion = ap-southeast-2\n");
        await writeFile(credentialsFile, [
            "[synthetic-profile]",
            "aws_access_key_id = synthetic-test-id",
            "aws_secret_access_key = synthetic-test-secret",
        ].join("\n"));
        const childEnv = { ...process.env };
        delete childEnv.AWS_ACCESS_KEY_ID;
        delete childEnv.AWS_SECRET_ACCESS_KEY;
        delete childEnv.AWS_SESSION_TOKEN;
        const probe = `
            import { SESv2Client } from "@aws-sdk/client-sesv2";
            const client = new SESv2Client({ region: "ap-southeast-2", maxAttempts: 1 });
            try {
                const credentials = await client.config.credentials();
                if (credentials.accessKeyId !== "synthetic-test-id") process.exitCode = 1;
            } finally {
                client.destroy();
            }
        `;
        expect(() => execFileSync(process.execPath, ["--input-type=module", "-e", probe], {
            env: {
                ...childEnv, AWS_PROFILE: "synthetic-profile", AWS_CONFIG_FILE: configFile,
                AWS_SHARED_CREDENTIALS_FILE: credentialsFile, AWS_EC2_METADATA_DISABLED: "true",
            },
            stdio: "ignore",
            timeout: 4_000,
        })).not.toThrow();
    } finally {
        await Promise.all([rm(configFile, { force: true }), rm(credentialsFile, { force: true })]);
        await rmdir(directory);
    }
});
