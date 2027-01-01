#!/usr/bin/env bash
# Create local Keycloak users and the catalog records they need to sign in.
# Run after: docker compose up -d
# The API/web app can be started before or after this script.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/api/.env"

KEYCLOAK_URL="${KEYCLOAK_URL:-http://localhost:8080}"
REALM="${REALM:-dealer-catalog}"
ADMIN_USER="${KC_BOOTSTRAP_ADMIN_USERNAME:-admin}"
ADMIN_PASSWORD="${KC_BOOTSTRAP_ADMIN_PASSWORD:-local-dev-only}"

TENANT_ID="${BOOTSTRAP_TENANT_ID:-manufacturer-demo}"
TENANT_NAME="${BOOTSTRAP_TENANT_NAME:-Demo Manufacturer}"

MADMIN_USERNAME="${MADMIN_USERNAME:-m-admin}"
MADMIN_PASSWORD="${MADMIN_PASSWORD:-password}"
DEALER_USERNAME="${DEALER_USERNAME:-dealer-user}"
DEALER_PASSWORD="${DEALER_PASSWORD:-password}"
DEALER_CODE="${DEALER_CODE:-DLR-001}"
DEALER_NAME="${DEALER_NAME:-Demo Dealer}"

if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  set -a
  source "$ENV_FILE"
  set +a
fi

TENANT_ID="${BOOTSTRAP_TENANT_ID:-$TENANT_ID}"
TENANT_NAME="${BOOTSTRAP_TENANT_NAME:-$TENANT_NAME}"

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing required command: $1" >&2
    exit 1
  }
}

need curl
need python3
need docker

wait_for_keycloak() {
  local i
  for i in $(seq 1 60); do
    if curl -sf "$KEYCLOAK_URL/realms/$REALM/.well-known/openid-configuration" >/dev/null; then
      return 0
    fi
    sleep 2
  done
  echo "Keycloak realm $REALM is not ready at $KEYCLOAK_URL" >&2
  exit 1
}

admin_token() {
  curl -sf -X POST "$KEYCLOAK_URL/realms/master/protocol/openid-connect/token" \
    -H 'Content-Type: application/x-www-form-urlencoded' \
    --data-urlencode "client_id=admin-cli" \
    --data-urlencode "username=$ADMIN_USER" \
    --data-urlencode "password=$ADMIN_PASSWORD" \
    --data-urlencode 'grant_type=password' \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])'
}

kc() {
  local method="$1" path="$2"
  shift 2
  curl -sS -X "$method" "$KEYCLOAK_URL$path" \
    -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    "$@"
}

find_user_id() {
  local username="$1"
  kc GET "/admin/realms/$REALM/users?username=${username}&exact=true" \
    | python3 -c 'import json,sys; users=json.load(sys.stdin); print(users[0]["id"] if users else "")'
}

upsert_user() {
  local username="$1" password="$2" email="$3" first="$4" last="$5" attrs_json="$6"
  local user_id payload
  user_id="$(find_user_id "$username")"

  payload="$(USERNAME="$username" EMAIL="$email" FIRST="$first" LAST="$last" ATTRS="$attrs_json" USER_ID="$user_id" python3 - <<'PY'
import json, os
body = {
  "username": os.environ["USERNAME"],
  "enabled": True,
  "email": os.environ["EMAIL"],
  "emailVerified": True,
  "firstName": os.environ["FIRST"],
  "lastName": os.environ["LAST"],
  "requiredActions": [],
  "attributes": json.loads(os.environ["ATTRS"]),
}
if os.environ.get("USER_ID"):
  body["id"] = os.environ["USER_ID"]
print(json.dumps(body))
PY
)"

  if [[ -z "$user_id" ]]; then
    local headers http_code
    headers="$(mktemp)"
    http_code="$(kc POST "/admin/realms/$REALM/users" -D "$headers" -o /dev/null -w '%{http_code}' --data "$payload")"
    if [[ "$http_code" != "201" ]]; then
      echo "Failed to create user $username (HTTP $http_code)" >&2
      cat "$headers" >&2
      rm -f "$headers"
      exit 1
    fi
    user_id="$(python3 -c 'import sys,re; loc=open(sys.argv[1]).read(); m=re.search(r"/users/([^/\s]+)", loc); print(m.group(1) if m else "")' "$headers")"
    rm -f "$headers"
  else
    kc PUT "/admin/realms/$REALM/users/$user_id" --data "$payload" >/dev/null
  fi

  if [[ -z "$user_id" ]]; then
    user_id="$(find_user_id "$username")"
  fi

  if [[ -z "$user_id" ]]; then
    echo "Could not resolve Keycloak user id for $username" >&2
    exit 1
  fi

  kc PUT "/admin/realms/$REALM/users/$user_id/reset-password" --data "$(PASSWORD="$password" python3 - <<'PY'
import json, os
print(json.dumps({"type": "password", "value": os.environ["PASSWORD"], "temporary": False}))
PY
)" >/dev/null

  printf '%s' "$user_id"
}

assign_realm_role() {
  local user_id="$1" role_name="$2"
  local role_json
  role_json="$(kc GET "/admin/realms/$REALM/roles/$role_name")"
  kc POST "/admin/realms/$REALM/users/$user_id/role-mappings/realm" --data "[$role_json]" >/dev/null
}

update_env_sub() {
  local sub="$1"
  python3 - "$ENV_FILE" "$sub" <<'PY'
from pathlib import Path
import sys
path = Path(sys.argv[1])
sub = sys.argv[2]
text = path.read_text() if path.exists() else ""
line = f'BOOTSTRAP_MANUFACTURER_SUB="{sub}"'
if "BOOTSTRAP_MANUFACTURER_SUB=" in text:
    lines = [line if row.startswith("BOOTSTRAP_MANUFACTURER_SUB=") else row for row in text.splitlines()]
    path.write_text("\n".join(lines) + "\n")
else:
    path.write_text(text + ("" if text.endswith("\n") or text == "" else "\n") + line + "\n")
PY
}

psql_catalog() {
  docker exec -i vp-postgres-1 psql -U catalog -d dealer_catalog -v ON_ERROR_STOP=1 "$@"
}

echo "Waiting for Keycloak realm $REALM..."
wait_for_keycloak
TOKEN="$(admin_token)"

echo "Creating manufacturer user $MADMIN_USERNAME..."
MADMIN_SUB="$(upsert_user \
  "$MADMIN_USERNAME" \
  "$MADMIN_PASSWORD" \
  "m-admin@example.local" \
  "Manufacturer" \
  "Admin" \
  "{\"tenant_id\":[\"$TENANT_ID\"]}")"
assign_realm_role "$MADMIN_SUB" manufacturer

echo "Creating tenant $TENANT_ID..."
psql_catalog <<SQL
INSERT INTO "Tenant" (id, name, "manufacturerSub", slug, "onboardingEnabled", "createdAt")
VALUES ('$TENANT_ID', '$TENANT_NAME', '$MADMIN_SUB', '$TENANT_ID', TRUE, NOW())
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    "manufacturerSub" = EXCLUDED."manufacturerSub",
    slug = COALESCE("Tenant".slug, EXCLUDED.slug),
    "onboardingEnabled" = TRUE;
SQL

DEALER_ID="$(psql_catalog -tAc "SELECT id FROM \"Dealer\" WHERE \"tenantId\" = '$TENANT_ID' AND code = '$DEALER_CODE' LIMIT 1;")"
DEALER_ID="$(echo "$DEALER_ID" | tr -d '[:space:]')"
if [[ -z "$DEALER_ID" ]]; then
  DEALER_ID="dealer-demo-001"
  psql_catalog <<SQL
INSERT INTO "Dealer" (id, "tenantId", code, name, active, "createdAt")
VALUES ('$DEALER_ID', '$TENANT_ID', '$DEALER_CODE', '$DEALER_NAME', TRUE, NOW());
SQL
fi

echo "Creating dealer user $DEALER_USERNAME..."
DEALER_SUB="$(upsert_user \
  "$DEALER_USERNAME" \
  "$DEALER_PASSWORD" \
  "dealer-user@example.local" \
  "Dealer" \
  "User" \
  "{\"tenant_id\":[\"$TENANT_ID\"],\"dealer_id\":[\"$DEALER_ID\"]}")"
assign_realm_role "$DEALER_SUB" dealer

if [[ -f "$ENV_FILE" ]]; then
  update_env_sub "$MADMIN_SUB"
fi

cat <<EOF

Local catalog logins are ready.

Manufacturer
  username: $MADMIN_USERNAME
  password: $MADMIN_PASSWORD
  role:     manufacturer
  tenant:   $TENANT_ID
  sub:      $MADMIN_SUB

Dealer
  username:  $DEALER_USERNAME
  password:  $DEALER_PASSWORD
  role:      dealer
  tenant:    $TENANT_ID
  dealer_id: $DEALER_ID

Open http://localhost:5173 and sign in through Keycloak.
Sign in as $MADMIN_USERNAME to create products and assign them.
Sign in as $DEALER_USERNAME to view the assigned catalog.
EOF
