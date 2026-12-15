#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# PeopleCore — Nightly Authenticated Encrypted Backup (Format v2.0)
# ==============================================================================
# Encryption priority (Authenticated Encryption — AEAD):
#   1. `age` X25519 public-key ChaCha20-Poly1305 (RECOMMENDED on OCI VM:
#      set BACKUP_AGE_RECIPIENT="age1..." so the VM holds NO decryption key!)
#   2. Built-in AES-256-GCM + scrypt AEAD (`aead-crypto.mjs`, set BACKUP_PASSPHRASE)
#
# Security guarantees:
# - Zero plaintext database dumps left on disk (mktemp -d chmod 700 + EXIT trap).
# - Authenticated encryption detects both accidental corruption and tampering.
# - Versioned `.meta.json` sidecar + `.sha256` checksum recorded per artifact.
# - Refuses offsite OCI Object Storage upload unless encrypted.
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TIMESTAMP=$(date -u +"%Y%m%dT%H%M%SZ")
BACKUP_DIR="${BACKUP_DIR:-/mnt/peoplecore-data/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-7}"
PG_CONTAINER="${PG_CONTAINER:-peoplecore-prod-postgres}"
POSTGRES_USER="${POSTGRES_USER:?POSTGRES_USER is required}"
POSTGRES_DB="${POSTGRES_DB:?POSTGRES_DB is required}"
DOC_STORAGE_DIR="${DOC_STORAGE_DIR:-}"
LOG_FILE="${BACKUP_LOG_FILE:-$BACKUP_DIR/backup.log}"

mkdir -p "$BACKUP_DIR"
WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/peoplecore-backup.XXXXXX")
chmod 700 "$WORK_DIR"

log() {
  local level="$1"
  shift
  echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] [$level] $*" | tee -a "$LOG_FILE"
}

cleanup() {
  rm -rf "$WORK_DIR"
}
on_error() {
  local exit_code=$?
  log "ERROR" "Backup failed at line $1 (exit code $exit_code)"
  cleanup
  exit "$exit_code"
}
trap cleanup EXIT
trap 'on_error $LINENO' ERR

encrypt_artifact() {
  local raw_path="$1"
  local base_out="$2"
  local artifact_kind="$3"

  local final_path=""
  local cipher_name=""

  if [ -n "${BACKUP_AGE_RECIPIENT:-}" ] && command -v age >/dev/null 2>&1; then
    final_path="${base_out}.age"
    cipher_name="age-x25519-chacha20-poly1305"
    age -r "$BACKUP_AGE_RECIPIENT" -o "$final_path" "$raw_path"
  elif [ -n "${BACKUP_PASSPHRASE:-}" ] && command -v node >/dev/null 2>&1; then
    final_path="${base_out}.gcm"
    cipher_name="aes-256-gcm-scrypt"
    node "$SCRIPT_DIR/aead-crypto.mjs" encrypt "$raw_path" "$final_path"
  else
    log "ERROR" "No authenticated encryption method configured. Set BACKUP_AGE_RECIPIENT (with age) or BACKUP_PASSPHRASE (with node)."
    exit 1
  fi

  chmod 600 "$final_path"
  local sha_val
  sha_val=$(sha256sum "$final_path" | awk '{print $1}')
  echo "${sha_val}  $(basename "$final_path")" > "${final_path}.sha256"
  local size_bytes
  size_bytes=$(wc -c < "$final_path" | tr -d ' ')

  cat > "${final_path}.meta.json" <<EOF
{
  "formatVersion": "2.0",
  "artifact": "${artifact_kind}",
  "cipher": "${cipher_name}",
  "database": "${POSTGRES_DB}",
  "timestampUtc": "${TIMESTAMP}",
  "fileName": "$(basename "$final_path")",
  "sizeBytes": ${size_bytes},
  "sha256": "${sha_val}"
}
EOF
  chmod 600 "${final_path}.sha256" "${final_path}.meta.json"
  echo "$final_path"
}

DB_RAW="$WORK_DIR/peoplecore_db_${TIMESTAMP}.sql.gz"
log "INFO" "Dumping PostgreSQL database (db=$POSTGRES_DB, container=$PG_CONTAINER)"
if [ -n "${DATABASE_URL:-}" ] && command -v pg_dump >/dev/null 2>&1; then
  pg_dump "$DATABASE_URL" --no-owner --no-privileges | gzip -9 > "$DB_RAW"
else
  docker exec "$PG_CONTAINER" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges | gzip -9 > "$DB_RAW"
fi

gzip -t "$DB_RAW"
DB_FINAL=$(encrypt_artifact "$DB_RAW" "$BACKUP_DIR/peoplecore_db_${TIMESTAMP}.sql.gz" "postgres")
rm -f "$DB_RAW"
log "INFO" "Authenticated DB backup ready: $(basename "$DB_FINAL")"

DOC_FINAL=""
if [ -n "$DOC_STORAGE_DIR" ] && [ -d "$DOC_STORAGE_DIR" ]; then
  DOC_RAW="$WORK_DIR/peoplecore_docs_${TIMESTAMP}.tar.gz"
  tar -czf "$DOC_RAW" -C "$DOC_STORAGE_DIR" .
  gzip -t "$DOC_RAW"
  DOC_FINAL=$(encrypt_artifact "$DOC_RAW" "$BACKUP_DIR/peoplecore_docs_${TIMESTAMP}.tar.gz" "documents")
  rm -f "$DOC_RAW"
  log "INFO" "Authenticated documents backup ready: $(basename "$DOC_FINAL")"
fi

if [ -n "${OCI_BACKUP_BUCKET:-}" ]; then
  if ! command -v oci >/dev/null 2>&1; then
    log "ERROR" "OCI CLI not installed; cannot upload to bucket=$OCI_BACKUP_BUCKET"
    exit 1
  fi
  NS_ARG=()
  [ -n "${OCI_BACKUP_NAMESPACE:-}" ] && NS_ARG=(--namespace-name "$OCI_BACKUP_NAMESPACE")
  log "INFO" "Uploading encrypted artifacts to OCI Object Storage bucket=$OCI_BACKUP_BUCKET"
  for f in "$DB_FINAL" "${DB_FINAL}.sha256" "${DB_FINAL}.meta.json"; do
    oci os object put "${NS_ARG[@]}" --bucket-name "$OCI_BACKUP_BUCKET" --file "$f" --name "db/$(basename "$f")" --force >/dev/null
  done
  if [ -n "$DOC_FINAL" ]; then
    for f in "$DOC_FINAL" "${DOC_FINAL}.sha256" "${DOC_FINAL}.meta.json"; do
      oci os object put "${NS_ARG[@]}" --bucket-name "$OCI_BACKUP_BUCKET" --file "$f" --name "docs/$(basename "$f")" --force >/dev/null
    done
  fi
  log "INFO" "OCI Object Storage upload complete"
fi

find "$BACKUP_DIR" -type f \( -name "peoplecore_*.sql.gz*" -o -name "peoplecore_*.tar.gz*" \) -mtime +"$BACKUP_RETENTION_DAYS" -delete
log "INFO" "Retention cleanup complete (kept last ${BACKUP_RETENTION_DAYS} days)"
