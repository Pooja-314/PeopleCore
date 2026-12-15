#!/usr/bin/env bash
set -euo pipefail

# PeopleCore PostgreSQL Restore & Verification Script
# Usage: BACKUP_PASSPHRASE=... DATABASE_URL=... ./infrastructure/scripts/restore.sh <backup_file>

BACKUP_FILE="${1:?Backup file path required}"

if [ -f "${BACKUP_FILE}.sha256" ]; then
  echo "[restore] Verifying SHA-256 checksum..."
  sha256sum -c "${BACKUP_FILE}.sha256"
fi

if [[ "$BACKUP_FILE" == *.enc ]]; then
  echo "[restore] Decrypting and restoring database..."
  openssl enc -d -aes-256-cbc -pbkdf2 -in "$BACKUP_FILE" -pass env:BACKUP_PASSPHRASE | gunzip | psql "$DATABASE_URL"
else
  echo "[restore] Restoring database..."
  gunzip -c "$BACKUP_FILE" | psql "$DATABASE_URL"
fi

echo "[restore] Verifying core tables..."
psql "$DATABASE_URL" -c "SELECT count(*) AS employees FROM \"Employee\"; SELECT count(*) AS payroll_runs FROM \"PayrollRun\";"
echo "[restore] Verification complete."
