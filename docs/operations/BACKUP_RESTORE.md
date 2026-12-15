# Backup, Retention & Restore Verification Procedures

## 1. Automated Encrypted Backup (`infrastructure/scripts/backup.sh`)
- Uses `pg_dump` piped through `gzip` and AES-256-CBC (`openssl enc -aes-256-cbc -salt -pbkdf2`) with a generated `.sha256` integrity checksum.
- **Retention Policy**: Daily encrypted backups retained 30 days; monthly compliance snapshots retained 12 months; AI knowledge documents enforce `AiDocument.retentionUntil`.

## 2. Restore & Integrity Verification (`infrastructure/scripts/restore.sh`)
1. Validates SHA-256 checksum before decryption.
2. Decrypts and restores into target PostgreSQL instance.
3. Executes post-restore row-count verification on `Employee` and `PayrollRun` tables.
