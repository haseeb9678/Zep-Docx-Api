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
worker_output=${3:-}
if [[ -n $worker_output && $worker_output != /* ]]; then
    worker_output="$PWD/$worker_output"
fi
if [[ -n $worker_output && $worker_output == "$output" ]]; then
    echo "The API and worker ZIPs require separate paths." >&2
    exit 1
fi
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

mkdir -- "$work/build" "$work/runtime"
cp -- "$root"/{package.json,package-lock.json,tsconfig.json,prisma7.config.ts} "$work/build/"
cp -R -- "$root"/{src,prisma} "$work/build/"
cp -R -- "$root/assets" "$work/build/"
mkdir -p -- "$work/build/aws/rds"
cp -- "$root/aws/rds/"{development.json,us-east-1-bundle.pem} "$work/build/aws/rds/"

(
    cd -- "$work/build"
    npm ci --include=dev --no-audit --no-fund
    ./node_modules/.bin/prisma validate --config prisma7.config.ts
    ./node_modules/.bin/prisma generate --config prisma7.config.ts
    if [[ ${ZEP_DOCX_PACKAGE_RUN_TESTS:-0} == 1 ]]; then
        NODE_ENV=test \
        DATABASE_URL=postgresql://fixture:fixture@127.0.0.1:1/zep_lambda_build \
        CLIENT_URL=https://frontend.example.test \
        COGNITO_USER_POOL_ID=us-east-1_TestPool \
        COGNITO_CLIENT_ID=TestClient \
        COGNITO_CLIENT_SECRET=fixture-cognito-client-secret \
        COGNITO_RATE_LIMIT_KEY=fixture-cognito-rate-limit-key-for-tests \
        DOTENV_CONFIG_PATH=unused-lambda-build.env \
        npm test
    fi
    tsc_options=(--sourceMap false)
    if [[ ${ZEP_DOCX_PACKAGE_EMIT_ONLY:-0} == 1 ]]; then
        if [[ ${ZEP_DOCX_PACKAGE_RUN_TESTS:-0} == 1 ]]; then
            echo 'Verified packaging requires type-checked emission.' >&2
            exit 1
        fi
        # A separately type-checked source snapshot can be emitted on a small build host.
        tsc_options+=(--noCheck)
    fi
    ./node_modules/.bin/tsc "${tsc_options[@]}"
    find dist -type f -name '*.test.js' -delete
)

if [[ -n $migration_output ]]; then
    mkdir -p -- "$work/build/aws/rds" "$(dirname -- "$migration_output")"
    cp -- "$root/aws/rds/"{initialize.mjs,development.json,us-east-1-bundle.pem} "$work/build/aws/rds/"
    cp -L -- "$(command -v node)" "$work/build/node"
    tar -czf "$migration_output" -C "$work/build" node node_modules prisma prisma7.config.ts aws
fi

cp -R -- "$work/build/"{dist,assets} "$work/runtime/"
mkdir -p -- "$work/runtime/aws/rds"
cp -- "$root/aws/rds/"{development.json,us-east-1-bundle.pem} "$work/runtime/aws/rds/"
cp -- "$root"/{package.json,package-lock.json} "$work/runtime/"
(
    cd -- "$work/runtime"
    # Prisma's optional CLI peer is only needed to generate the client above.
    npm ci --omit=dev --omit=optional --no-audit --no-fund
    rm -- package-lock.json

    test -f dist/lambda.js
    test -f dist/generated/prisma/client.js
    test -f node_modules/pg/package.json
    test -s aws/rds/development.json
    test -s aws/rds/us-east-1-bundle.pem
    for font in Allura-Regular.ttf GreatVibes-Regular.ttf IBMPlexMono-Regular.ttf \
        'Inter[opsz,wght].ttf' KaushanScript-Regular.ttf 'NotoSansSC[wght].ttf' Pacifico-Regular.ttf; do
        test -s "assets/fonts/$font" || { echo "Missing PDF font: $font" >&2; exit 1; }
    done
    ZEP_DOCX_VERIFY_WORKER="$worker_output" node --input-type=module <<'JS'
Object.assign(process.env, {
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://fixture:fixture@127.0.0.1:1/zep_lambda_build",
    CLIENT_URL: "https://frontend.example.test",
            COGNITO_USER_POOL_ID: "us-east-1_TestPool",
            COGNITO_CLIENT_ID: "TestClient",
            COGNITO_CLIENT_SECRET: "fixture-cognito-client-secret",
            COGNITO_RATE_LIMIT_KEY: "fixture-cognito-rate-limit-key-for-tests",
    EMAIL_PROVIDER: "none",
    DB_HEALTH_TOKEN: "local-package-probe-fixture",
    STORAGE_ENABLED: "false",
    AWS_REGION: "us-east-1",
    SQS_JOB_QUEUE_URL: "https://sqs.us-east-1.amazonaws.com/123456789012/zep-package-fixture",
    DOTENV_CONFIG_PATH: "unused-lambda-build.env",
});
const { handler } = await import("./dist/lambda.js");
if (handler.length !== 2) {
    throw new Error("Packaged Lambda handler must accept only event and context");
}
const { disconnectDatabase } = await import("./dist/infrastructure/database/prisma.js");
const healthEvent = {
    resource: "/{proxy+}",
    path: "/health",
    httpMethod: "GET",
    headers: {},
    body: null,
    pathParameters: { proxy: "health" },
    requestContext: { stage: "production", path: "/production/health", identity: { sourceIp: "203.0.113.1" } },
};
const health = await handler(healthEvent, {});
if (health.statusCode !== 200 || !JSON.parse(health.body).success) {
    throw new Error("Packaged Lambda health smoke test failed");
}
const graphQL = await handler({
    ...healthEvent,
    path: "/graphql",
    httpMethod: "POST",
    headers: { "Content-Type": "application/json" },
    body: Buffer.from(JSON.stringify({ query: "{ health { success } }" })).toString("base64"),
    isBase64Encoded: true,
    pathParameters: { proxy: "graphql" },
    requestContext: { ...healthEvent.requestContext, path: "/production/graphql" },
}, {});
if (graphQL.statusCode !== 200 || JSON.parse(graphQL.body).data?.health?.success !== true) {
    throw new Error("Packaged Lambda GraphQL health smoke test failed");
}
const probeEvent = {
    ...healthEvent,
    path: "/health/db",
    pathParameters: { proxy: "health/db" },
    requestContext: { ...healthEvent.requestContext, path: "/production/health/db" },
};
try {
    const probe = await handler(probeEvent, {});
    if (probe.statusCode !== 401) {
        throw new Error("Packaged Lambda database probe did not require authorization");
    }
    const authorizedProbe = await handler({
        ...probeEvent,
        headers: { Authorization: `Bearer ${process.env.DB_HEALTH_TOKEN}` },
    }, {});
    if (authorizedProbe.statusCode !== 503 || JSON.parse(authorizedProbe.body).success !== false) {
        throw new Error("Packaged Lambda database probe did not handle the unavailable fixture");
    }
} finally {
    await disconnectDatabase();
}
console.log("Verified the packaged handler, REST and GraphQL health, and Prisma probe authorization and failure handling.");
if (process.env.ZEP_DOCX_VERIFY_WORKER) {
    const { handler: worker } = await import("./dist/job-worker.js");
    const failure = await worker({ Records: [{ messageId: "invalid-fixture", body: "{}" }] });
    if (failure.batchItemFailures?.[0]?.itemIdentifier !== "invalid-fixture") {
        throw new Error("Packaged worker did not report the failed SQS batch item");
    }
    console.log("Verified the packaged worker handler and SQS partial batch failure response.");
}
JS

    export TZ=UTC LC_ALL=C
    find dist assets aws node_modules package.json -exec touch -h -t 198001010000 {} +
    find dist assets aws node_modules package.json -print | sort \
        | awk '$0 != "dist/job-worker.js"' | zip -q -X -y "$work/lambda.zip" -@
    if [[ -n $worker_output ]]; then
        find dist assets aws node_modules package.json -print | sort \
            | awk '$0 != "dist/lambda.js" && $0 != "dist/lambda-app.js" && $0 != "dist/server.js"' \
            | zip -q -X -y "$work/worker.zip" -@
    fi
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
if [[ -n $worker_output ]]; then
    unzip -tq "$work/worker.zip"
    worker_bytes=$(unzip -l "$work/worker.zip" | awk 'END { print $1 }')
    if (( worker_bytes > 250 * 1024 * 1024 )); then
        echo "Worker archive exceeds Lambda's 250 MiB uncompressed ZIP limit." >&2
        exit 1
    fi
    mkdir -p -- "$(dirname -- "$worker_output")"
    mv -- "$work/worker.zip" "$worker_output"
    printf 'Worker archive %s\nUncompressed: %s bytes.\n' "$worker_output" "$worker_bytes"
fi
