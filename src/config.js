'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const env = process.env;
const DATA_DIR = path.resolve(env.AIMS_DATA_DIR || path.join(ROOT, 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });

function sessionSecret() {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  const f = path.join(DATA_DIR, '.session-secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'));
  return fs.readFileSync(f, 'utf8').trim();
}

const int = (v, d) => (v === undefined || v === '' || isNaN(Number(v)) ? d : Number(v));

const config = {
  root: ROOT,
  port: int(env.PORT, 3000),
  appUrl: env.APP_URL || `http://localhost:${int(env.PORT, 3000)}`,
  dataDir: DATA_DIR,
  storeDir: path.join(DATA_DIR, 'store'),
  uploadDir: path.resolve(env.UPLOAD_DIR || path.join(DATA_DIR, 'uploads')),
  dmsDir: path.resolve(env.DMS_PATH || path.join(DATA_DIR, 'dms')),
  outboxDir: path.join(DATA_DIR, 'outbox'),
  maxUploadMb: int(env.MAX_UPLOAD_MB, 20),
  defaultPassword: env.DEFAULT_PASSWORD || 'Welcome@123',
  sessionSecret: sessionSecret(),
  empIdLength: int(env.EMP_ID_LENGTH, 6),
  orgName: env.ORG_NAME || 'Druk Green Power Corporation Limited (DGPC)',
  mail: {
    host: env.SMTP_HOST || '',
    port: int(env.SMTP_PORT, 587),
    secure: env.SMTP_SECURE === 'true',
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.MAIL_FROM || 'AIMS <aims@localhost>',
    maxAttempts: int(env.EMAIL_MAX_ATTEMPTS, 3),
    retryDelaySec: int(env.EMAIL_RETRY_DELAY_SEC, 60),
    pollSec: int(env.EMAIL_POLL_SEC, 10),
  },
};

for (const d of [config.uploadDir, config.dmsDir, config.outboxDir]) fs.mkdirSync(d, { recursive: true });

module.exports = config;
