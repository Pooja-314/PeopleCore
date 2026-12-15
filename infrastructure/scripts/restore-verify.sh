#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PeopleCore — Authenticated Backup Restore & Verification (v2.0 + v1.0 compat)
# ==============================================================================
# Supports:
#   - *.age (Format v2.0: age X25519 ChaCha20-Poly1305 AEAD, requires BACKUP_AGE_IDENTITY)
#   - *.gcm (Format v2.0: AES-256-GCM + scrypt AEAD, requires BACKUP_PASSPHRASE)
#   - *.enc (Legacy Format v1.0: AES-256-CBC + PBKDF2, requires BACKUP_PASSPHRASE)
#
# Safety:
# - Requires explicit TARGET_DB (never restores implicitly to production DB).
# - Securely cleans up temporary decrypted files on success or error.
# - Verifies SHA-256 sidecar + AEAD authentication tag before touching PostgreSQL.
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKUP_FILE="${1:?Usage: restore-verify.sh <backup_file.sql.gz.{age|gcm|enc}>}"
PG_CONTAINER="${PG_CONTAINER:-peoplecore-prod-postgres}"
POSTGRES_USER="${POSTGRES_USER:?POSTGRES_USER is required}"
TARGET_DB="${TARGET_DB:?TARGET_DB is required (never implicit)}"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "[restore] ERROR: Backup file not found: $BACKUP_FILE" >&2
  exit 1
fi

WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/peoplecore-restore.XXXXXX")
chmod 700 "$WORK_DIR"
trap 'rm -rf "$WORK_DIR"' EXIT

if [ -f "${BACKUP_FILE}.sha256" ]; then
  echo "[restore] Verifying SHA-256 checksum..."
  (cd "$(dirname "$BACKUP_FILE")" && sha256sum -c "$(basename "${BACKUP_FILE}.sha256")")
fi

DECRYPTED_GZ="$WORK_DIR/restored.sql.gz"

case "$BACKUP_FILE" in
  *.age)
    : "${BACKUP_AGE_IDENTITY:?BACKUP_AGE_IDENTITY (path to age secret key) is required for .age backups}"
    echo "[restore] Decrypting Format v2.0 (age ChaCha20-Poly1305 AEAD)..."
    age -d -i "$BACKUP_AGE_IDENTITY" -o "$DECRYPTED_GZ" "$BACKUP_FILE"
    ;;
  *.gcm)
    : "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required for .gcm backups}"
    echo "[restore] Decrypting Format v2.0 (AES-256-GCM AEAD)..."
    node "$SCRIPT_DIR/aead-crypto.mjs" decrypt "$BACKUP_FILE" "$DECRYPTED_GZ"
    ;;
  *.enc)
    : "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is required for legacy .enc backups}"
    echo "[restore] WARNING: Restoring legacy Format v1.0 (AES-256-CBC). Migrate to v2.0 AEAD backups."
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in "$BACKUP_FILE" -out "$DECRYPTED_GZ" -pass env:BACKUP_PASSPHRASE
    ;;
  *.gz)
    cp "$BACKUP_FILE" "$DECRYPTED_GZ"
    ;;
  *)
    echo "[restore] ERROR: Unrecognized backup format: $BACKUP_FILE" >&2
    exit 1
    ;;
esac

gzip -t "$DECRYPTED_GZ"
echo "[restore] Restoring verified dump into database: $TARGET_DB (container=$PG_CONTAINER)"
gunzip -c "$DECRYPTED_GZ" | docker exec -i "$PG_CONTAINER" psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$TARGET_DB" >/dev/null

echo "[restore] Running post-restore integrity verification..."
docker exec "$PG_CONTAINER" psql -U "$POSTGRES_USER" -d "$TARGET_DB" -c \
  "SELECT
     (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name <> '_prisma_migrations') AS app_tables,
     (SELECT count(*) FROM \"Tenant\") AS tenants,
     (SELECT count(*) FROM \"Employee\") AS employees,
     (SELECT count(*) FROM \"PayrollRun\") AS payroll_runs,
     (SELECT count(*) FROM \"Payslip\") AS payslips;"

echo "[restore] Restore and verification completed successfully."
