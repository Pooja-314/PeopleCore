#!/usr/bin/env bash
set -euo pipefail

# PeopleCore Encrypted PostgreSQL Backup Script
# Usage: BACKUP_PASSPHRASE=... DATABASE_URL=... ./infrastructure/scripts/backup.sh

TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"

RAW_FILE="$BACKUP_DIR/peoplecore_${TIMESTAMP}.sql.gz"
ENC_FILE="${RAW_FILE}.enc"

echo "[backup] Dumping PostgreSQL database..."
pg_dump "$DATABASE_URL" --no-owner --no-privileges | gzip > "$RAW_FILE"

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  echo "[backup] Encrypting backup with AES-256-CBC (PBKDF2)..."
  openssl enc -aes-256-cbc -salt -pbkdf2 -in "$RAW_FILE" -out "$ENC_FILE" -pass env:BACKUP_PASSPHRASE
  rm -f "$RAW_FILE"
  sha256sum "$ENC_FILE" > "${ENC_FILE}.sha256"
  echo "[backup] Completed encrypted backup: $ENC_FILE"
else
  sha256sum "$RAW_FILE" > "${RAW_FILE}.sha256"
  echo "[backup] Completed compressed backup: $RAW_FILE"
fi
