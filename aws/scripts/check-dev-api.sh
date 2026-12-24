#!/usr/bin/env bash
set -euo pipefail

api=$(jq -er '.ZepDocxDevApiStack.ApiUrl | strings' "$1")
if [[ ${api%/} != 'https://1fvzusb0vd.execute-api.us-east-1.amazonaws.com/production' ]]; then
    echo 'Unexpected production API endpoint.' >&2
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
status=$(curl --silent --show-error --max-time 20 -o /dev/null -w '%{http_code}' \
    -H 'Content-Type: application/json' --data '[{"query":"{ health { success } }"},{"query":"{ health { success } }"}]' "$api/graphql")
[[ "$status" == 403 ]]
status=$(curl --silent --show-error --max-time 20 -o /dev/null -w '%{http_code}' \
    -H 'Content-Type: application/json' --data '{"query":"{ me { id } }"}' "$api/graphql")
[[ "$status" == 403 ]]
status=$(curl --silent --show-error --max-time 20 -o /dev/null -w '%{http_code}' "$api/api/v1/envelopes")
[[ "$status" == 404 ]]
echo 'Public REST/GraphQL health and unauthorized-route checks passed.'
echo 'Authenticated database connectivity is a separate authorized manual check; this workflow does not read Secrets Manager.'
