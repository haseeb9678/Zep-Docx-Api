#!/usr/bin/env bash
set -euo pipefail

api=$(jq -er '.ZepDocxDevApiStack.ApiUrl | strings' "$1")
if [[ ! $api =~ ^https://[a-z0-9]+\.execute-api\.us-east-1\.amazonaws\.com/?$ ]]; then
    echo 'Unexpected development API endpoint.' >&2
    exit 1
fi
api=${api%/}

curl --fail --silent --show-error --max-time 20 --retry 4 --retry-delay 2 "$api/health" \
    | jq -e '.success == true' >/dev/null
curl --fail --silent --show-error --max-time 20 --retry 4 --retry-delay 2 \
    -H 'Content-Type: application/json' --data '{"query":"{ health { success } }"}' "$api/graphql" \
    | jq -e '.data.health.success == true and ((.errors // []) | length == 0)' >/dev/null
echo 'REST and GraphQL health checks passed.'
