#!/usr/bin/env node
/**
 * PeopleCore Backup AEAD Helper (Format v2.0: AES-256-GCM + scrypt)
 * Zero external dependencies — uses Node.js built-in `crypto`.
 *
 * Binary layout:
 *   [4 bytes magic "PCG2"]
 *   [16 bytes random scrypt salt]
 *   [12 bytes random GCM IV/nonce]
 *   [16 bytes GCM authentication tag]
 *   [N bytes ciphertext]
 *
 * Usage:
 *   BACKUP_PASSPHRASE=... node aead-crypto.mjs encrypt <inFile> <outFile>
 *   BACKUP_PASSPHRASE=... node aead-crypto.mjs decrypt <inFile> <outFile>
 */
import crypto from 'crypto';
import fs from 'fs';

const MAGIC = Buffer.from('PCG2', 'ascii');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;

const [mode, inPath, outPath] = process.argv.slice(2);
const passphrase = process.env.BACKUP_PASSPHRASE;

if (!mode || !inPath || !outPath || !['encrypt', 'decrypt'].includes(mode)) {
  console.error('Usage: BACKUP_PASSPHRASE=... node aead-crypto.mjs <encrypt|decrypt> <inFile> <outFile>');
  process.exit(2);
}
if (!passphrase || passphrase.length < 16) {
  console.error('ERROR: BACKUP_PASSPHRASE must be at least 16 characters');
  process.exit(2);
}

if (mode === 'encrypt') {
  const plaintext = fs.readFileSync(inPath);
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(MAGIC);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  fs.writeFileSync(outPath, Buffer.concat([MAGIC, salt, iv, tag, ciphertext]), { mode: 0o600 });
} else {
  const blob = fs.readFileSync(inPath);
  if (blob.length < HEADER_LEN || !blob.subarray(0, 4).equals(MAGIC)) {
    console.error('ERROR: Invalid PeopleCore AEAD v2 backup header');
    process.exit(1);
  }
  let offset = 4;
  const salt = blob.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = blob.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const tag = blob.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = blob.subarray(offset);

  const key = crypto.scryptSync(passphrase, salt, 32, { N: 16384, r: 8, p: 1 });
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  fs.writeFileSync(outPath, plaintext, { mode: 0o600 });
}
