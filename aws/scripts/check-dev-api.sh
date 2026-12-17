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
status=$(curl --silent --show-error --max-time 20 -o /dev/null -w '%{http_code}' "$api/health/db")
[[ "$status" == 401 ]]
status=$(curl --silent --show-error --max-time 20 -o /dev/null -w '%{http_code}' \
    -H 'Content-Type: application/json' --data '{"query":"mutation { _empty }"}' "$api/graphql")
[[ "$status" == 403 ]]
status=$(curl --silent --show-error --max-time 20 -o /dev/null -w '%{http_code}' "$api/api/v1/envelopes")
[[ "$status" == 404 ]]
db_token=$(aws secretsmanager get-secret-value --secret-id zep-docx/dev/api \
    --query SecretString --output text --no-cli-pager | jq -er '.DB_HEALTH_TOKEN')
curl --fail --silent --show-error --max-time 20 -H "Authorization: Bearer $db_token" "$api/health/db" \
    | jq -e '.success == true' >/dev/null
unset db_token
echo 'REST, GraphQL, protected database connectivity, and blocked-operation checks passed.'
