#!/usr/bin/env bash
set -euo pipefail
umask 022

if [[ $(node -p 'process.platform + ":" + process.arch + ":" + process.versions.node.split(".")[0]') != linux:x64:24 ]]; then
    echo "Run this script with Node.js 24 on x86_64 Linux." >&2
    exit 1
fi

source /etc/os-release
if [[ ${ID:-} != amzn || ${VERSION_ID:-} != 2023 ]]; then
    echo "Use Amazon Linux 2023 to build and verify native dependencies." >&2
    exit 1
fi

for command in npm zip unzip; do
    command -v "$command" >/dev/null || { echo "Required command: $command" >&2; exit 1; }
done

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
output=${1:-"$root/dist/zep-docx-lambda.zip"}
[[ $output = /* ]] || output="$PWD/$output"
migration_output=${2:-}
if [[ -n $migration_output && $migration_output != /* ]]; then
    migration_output="$PWD/$migration_output"
fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

mkdir -- "$work/build" "$work/runtime"
cp -- "$root"/{package.json,package-lock.json,tsconfig.json,prisma7.config.ts} "$work/build/"
cp -R -- "$root"/{src,prisma} "$work/build/"

(
    cd -- "$work/build"
    npm ci --include=dev --no-audit --no-fund
    # The Prisma config requires a valid URL for these offline commands.
    export DIRECT_URL="postgresql://fixture:fixture@127.0.0.1:1/zep_lambda_build"
    export DOTENV_CONFIG_PATH="$work/no-env-file"
    ./node_modules/.bin/prisma validate --config prisma7.config.ts
    ./node_modules/.bin/prisma generate --config prisma7.config.ts
    ./node_modules/.bin/tsc --sourceMap false
    find dist -type f -name '*.test.js' -delete
)

if [[ -n $migration_output ]]; then
    mkdir -p -- "$work/build/aws/rds" "$(dirname -- "$migration_output")"
    cp -- "$root/aws/rds/"{initialize.mjs,development.json,us-east-1-bundle.pem} "$work/build/aws/rds/"
    cp -L -- "$(command -v node)" "$work/build/node"
    tar -czf "$migration_output" -C "$work/build" node node_modules prisma prisma7.config.ts aws
fi

cp -R -- "$work/build/dist" "$root/assets" "$work/runtime/"
mkdir -p -- "$work/runtime/aws/rds"
cp -- "$root/aws/rds/us-east-1-bundle.pem" "$work/runtime/aws/rds/"
cp -- "$root"/{package.json,package-lock.json} "$work/runtime/"
(
    cd -- "$work/runtime"
    # Prisma's optional CLI peer is only needed to generate the client above.
    npm ci --omit=dev --omit=optional --no-audit --no-fund
    rm -- package-lock.json

    test -f dist/lambda.js
    test -f dist/generated/prisma/client.js
    test -s aws/rds/us-east-1-bundle.pem
    test -s assets/fonts/Allura-Regular.ttf
    test -s 'assets/fonts/Inter[opsz,wght].ttf'
    node --input-type=module <<'JS'
import { hashPassword, verifyPassword } from "./dist/common/security/password.js";
const fixture = "lambda-package-native-smoke";
if (!await verifyPassword(fixture, await hashPassword(fixture))) {
    throw new Error("Native Argon2 smoke test failed");
}
Object.assign(process.env, {
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/zep_lambda_build",
    CLIENT_URL: "https://frontend.example.test",
    JWT_SECRET: "a".repeat(128),
    EMAIL_PROVIDER: "none",
    JOB_PROVIDER: "local",
    STORAGE_ENABLED: "false",
    DOTENV_CONFIG_PATH: "unused-lambda-build.env",
});
const { handler } = await import("./dist/lambda.js");
const health = await handler({
    version: "2.0",
    rawPath: "/health",
    rawQueryString: "",
    headers: {},
    requestContext: { http: { method: "GET", sourceIp: "203.0.113.1" } },
});
if (health.statusCode !== 200 || !JSON.parse(health.body).success) {
    throw new Error("Packaged Lambda health smoke test failed");
}
JS

    export TZ=UTC LC_ALL=C
    find dist assets aws node_modules package.json -exec touch -h -t 198001010000 {} +
    find dist assets aws node_modules package.json -print | sort | zip -q -X -y "$work/lambda.zip" -@
)

unzip -tq "$work/lambda.zip"
uncompressed_bytes=$(unzip -l "$work/lambda.zip" | awk 'END { print $1 }')
if (( uncompressed_bytes > 250 * 1024 * 1024 )); then
    echo "Archive exceeds Lambda's 250 MiB uncompressed ZIP limit." >&2
    exit 1
fi

mkdir -p -- "$(dirname -- "$output")"
mv -- "$work/lambda.zip" "$output"
compressed_bytes=$(wc -c < "$output")
printf 'Lambda archive %s\nCompressed: %s bytes. Uncompressed: %s bytes.\n' "$output" "$compressed_bytes" "$uncompressed_bytes"
if (( compressed_bytes > 50 * 1024 * 1024 )); then
    echo "Archive exceeds the 50 MiB direct upload limit. Publish it through CDK asset staging."
fi
