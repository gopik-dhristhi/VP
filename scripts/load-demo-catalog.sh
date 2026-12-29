#!/usr/bin/env bash
# Load dummy catalog products, or add one product.
# Run after: ./scripts/bootstrap-local-logins.sh
#
#   ./scripts/load-demo-catalog.sh
#   ./scripts/load-demo-catalog.sh --sku PMP-200 --name "Valve kit" --price 2500.00
#   ./scripts/load-demo-catalog.sh --assign

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/api/.env"

TENANT_ID="${BOOTSTRAP_TENANT_ID:-manufacturer-demo}"
DEALER_CODE="${DEALER_CODE:-DLR-001}"
CURRENCY="${CURRENCY:-INR}"
ASSIGN=0

SKU=""
NAME=""
DESCRIPTION=""
PRICE=""

if [[ -f "$ENV_FILE" ]]; then
  # shellcheck disable=SC1090
  set -a
  source "$ENV_FILE"
  set +a
fi

TENANT_ID="${BOOTSTRAP_TENANT_ID:-$TENANT_ID}"

usage() {
  cat <<'EOF'
Usage:
  ./scripts/load-demo-catalog.sh
  ./scripts/load-demo-catalog.sh --sku SKU --name NAME --price PRICE [--description TEXT] [--currency INR] [--assign]

No arguments loads the default dummy products without assigning them to a dealer.
Pass --assign to give DLR-001 access to the loaded products.
EOF
}

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing required command: $1" >&2
    exit 1
  }
}

need docker
need python3

while [[ $# -gt 0 ]]; do
  case "$1" in
    --sku) SKU="${2:-}"; shift 2 ;;
    --name) NAME="${2:-}"; shift 2 ;;
    --price) PRICE="${2:-}"; shift 2 ;;
    --description) DESCRIPTION="${2:-}"; shift 2 ;;
    --currency) CURRENCY="${2:-}"; shift 2 ;;
    --dealer-code) DEALER_CODE="${2:-}"; shift 2 ;;
    --assign) ASSIGN=1; shift ;;
    --no-assign) ASSIGN=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 1 ;;
  esac
done

psql_catalog() {
  if [[ $# -gt 0 ]]; then
    docker exec vp-postgres-1 psql -U catalog -d dealer_catalog -v ON_ERROR_STOP=1 "$@"
  else
    docker exec -i vp-postgres-1 psql -U catalog -d dealer_catalog -v ON_ERROR_STOP=1
  fi
}

sql_literal() {
  python3 -c 'import sys; print(sys.argv[1].replace("'\''", "'\'''\''"))' "$1"
}

require_tenant() {
  local found
  found="$(psql_catalog -tAc "SELECT id FROM \"Tenant\" WHERE id = '$(sql_literal "$TENANT_ID")' LIMIT 1;")"
  found="$(echo "$found" | tr -d '[:space:]')"
  if [[ -z "$found" ]]; then
    echo "Tenant $TENANT_ID was not found. Run ./scripts/bootstrap-local-logins.sh first." >&2
    exit 1
  fi
}

dealer_id_for_code() {
  local dealer_id
  dealer_id="$(psql_catalog -tAc "SELECT id FROM \"Dealer\" WHERE \"tenantId\" = '$(sql_literal "$TENANT_ID")' AND code = '$(sql_literal "$DEALER_CODE")' AND active = TRUE LIMIT 1;")"
  echo "$dealer_id" | tr -d '[:space:]'
}

upsert_product() {
  local sku="$1" name="$2" description="$3" price="$4" currency="$5"
  local product_id sku_sql name_sql description_sql price_sql currency_sql tenant_sql

  if [[ ! "$price" =~ ^[0-9]{1,10}(\.[0-9]{1,2})?$ ]]; then
    echo "Invalid price '$price'. Use up to 2 decimal places." >&2
    exit 1
  fi
  if [[ ! "$currency" =~ ^[A-Za-z]{3}$ ]]; then
    echo "Invalid currency '$currency'." >&2
    exit 1
  fi
  if [[ -z "$sku" || -z "$name" ]]; then
    echo "Product SKU and name are required." >&2
    exit 1
  fi

  tenant_sql="$(sql_literal "$TENANT_ID")"
  sku_sql="$(sql_literal "$sku")"
  name_sql="$(sql_literal "$name")"
  description_sql="$(sql_literal "$description")"
  price_sql="$(sql_literal "$price")"
  currency_sql="$(sql_literal "$(echo "$currency" | tr '[:lower:]' '[:upper:]')")"

  product_id="$(psql_catalog -tAc "SELECT id FROM \"Product\" WHERE \"tenantId\" = '$tenant_sql' AND sku = '$sku_sql' LIMIT 1;")"
  product_id="$(echo "$product_id" | tr -d '[:space:]')"

  if [[ -z "$product_id" ]]; then
    product_id="prod-$(printf '%s' "$sku" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9' '-')"
    psql_catalog >/dev/null <<SQL
INSERT INTO "Product" (id, "tenantId", sku, name, description, price, currency, active, "createdAt", "updatedAt")
VALUES ('$(sql_literal "$product_id")', '$tenant_sql', '$sku_sql', '$name_sql', '$description_sql', '$price_sql', '$currency_sql', TRUE, NOW(), NOW());
SQL
    echo "Created product $sku ($product_id)" >&2
  else
    psql_catalog >/dev/null <<SQL
UPDATE "Product"
SET name = '$name_sql',
    description = '$description_sql',
    price = '$price_sql',
    currency = '$currency_sql',
    active = TRUE,
    "updatedAt" = NOW()
WHERE "tenantId" = '$tenant_sql' AND id = '$(sql_literal "$product_id")';
SQL
    echo "Updated product $sku ($product_id)" >&2
  fi

  printf '%s' "$product_id"
}

assign_product() {
  local dealer_id="$1" product_id="$2"
  psql_catalog >/dev/null <<SQL
INSERT INTO "ProductAssignment" ("tenantId", "dealerId", "productId", "assignedAt")
VALUES ('$(sql_literal "$TENANT_ID")', '$(sql_literal "$dealer_id")', '$(sql_literal "$product_id")', NOW())
ON CONFLICT ("tenantId", "dealerId", "productId") DO NOTHING;
SQL
}

require_tenant

DEALER_ID=""
if [[ "$ASSIGN" -eq 1 ]]; then
  DEALER_ID="$(dealer_id_for_code)"
  if [[ -z "$DEALER_ID" ]]; then
    echo "Dealer $DEALER_CODE was not found. Run ./scripts/bootstrap-local-logins.sh first, or omit --assign." >&2
    exit 1
  fi
fi

if [[ -n "$SKU" || -n "$NAME" || -n "$PRICE" ]]; then
  if [[ -z "$SKU" || -z "$NAME" || -z "$PRICE" ]]; then
    echo "Adding one product requires --sku, --name, and --price." >&2
    usage
    exit 1
  fi
  PRODUCT_ID="$(upsert_product "$SKU" "$NAME" "$DESCRIPTION" "$PRICE" "$CURRENCY")"
  if [[ "$ASSIGN" -eq 1 ]]; then
    assign_product "$DEALER_ID" "$PRODUCT_ID"
    echo "Assigned $SKU to $DEALER_CODE" >&2
  fi
  exit 0
fi

echo "Loading default dummy products for tenant $TENANT_ID..." >&2

while IFS='|' read -r sku name description price <&3; do
  [[ -z "$sku" ]] && continue
  product_id="$(upsert_product "$sku" "$name" "$description" "$price" "$CURRENCY")"
  if [[ "$ASSIGN" -eq 1 ]]; then
    assign_product "$DEALER_ID" "$product_id"
  fi
done 3<<'EOF'
PMP-100|Industrial pump|Cast-iron pump for plant water transfer.|12500.00
PMP-110|Motor Pump|Compact motor pump for dealer demo installs.|12000.00
VLV-200|Gate valve|2 inch gate valve with flanged ends.|3400.00
PIP-010|GI pipe|Galvanized iron pipe, 6 meter length.|1800.00
MTR-050|Electric motor|5 HP three-phase motor.|9800.00
EOF

echo >&2
echo "Dummy catalog data is ready." >&2
if [[ "$ASSIGN" -eq 1 ]]; then
  echo "Assigned products to dealer $DEALER_CODE ($DEALER_ID)." >&2
  echo "Sign in as dealer-user to view them." >&2
else
  echo "Products were created without dealer assignments." >&2
  echo "Sign in as m-admin to assign them." >&2
fi
echo "Sign in as m-admin to review or change the catalog." >&2
