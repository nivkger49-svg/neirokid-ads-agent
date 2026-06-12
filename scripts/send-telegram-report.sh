#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEV_VARS="${ROOT_DIR}/.dev.vars"
OPS_JSON="${ROOT_DIR}/ops.json"

if [[ ! -f "${DEV_VARS}" ]]; then
  echo "Missing ${DEV_VARS}. Create it from .env.example and set REPORT_API_KEY." >&2
  exit 1
fi

if [[ ! -f "${OPS_JSON}" ]]; then
  echo "Missing ${OPS_JSON}." >&2
  exit 1
fi

REPORT_API_KEY="$(grep '^REPORT_API_KEY=' "${DEV_VARS}" | cut -d= -f2-)"
if [[ -z "${REPORT_API_KEY}" ]]; then
  echo "REPORT_API_KEY is empty in ${DEV_VARS}." >&2
  exit 1
fi

WORKER_URL="$(node -e "console.log(JSON.parse(require('fs').readFileSync('${OPS_JSON}', 'utf8')).workerUrl)")"
DATE="${1:-}"

URL="${WORKER_URL}/reports/send-telegram"
if [[ -n "${DATE}" ]]; then
  URL="${URL}?date=${DATE}"
fi

RESPONSE="$(curl -sS -w "\nHTTP_STATUS:%{http_code}" -X POST \
  -H "x-api-key: ${REPORT_API_KEY}" \
  "${URL}")"

BODY="${RESPONSE%HTTP_STATUS:*}"
STATUS="${RESPONSE##*HTTP_STATUS:}"

printf '%s\n' "${BODY}"
printf 'HTTP_STATUS:%s\n' "${STATUS}"

if [[ "${STATUS}" != "200" ]]; then
  exit 1
fi
