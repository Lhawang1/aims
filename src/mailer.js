'use strict';
/**
 * Outbound email queue (FR-A4, NFR 5.2).
 * - queue() records the email as "Queued" and returns immediately; the user's screen never waits.
 * - A background worker sends it, retrying up to EMAIL_MAX_ATTEMPTS, then marks Sent / Failed.
 * - With SMTP_* configured it sends through DGPC's SMTP server; otherwise it writes a real .eml
 *   file to data/outbox (development mode) and says so in the log's delivery note.
 */
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const config = require('./config');
const { db, now } = require('./db');
const { isEmail, splitEmails } = require('./lib');

let transport = null;
const smtpConfigured = () => Boolean(config.mail.host);

function getTransport() {
  if (transport) return transport;
  transport = smtpConfigured()
    ? nodemailer.createTransport({
      host: config.mail.host,
      port: config.mail.port,
      secure: config.mail.secure,
      auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
    })
    : nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'windows' });
  return transport;
}

/** Queue one email (one row per recipient list). Returns the log row. */
function queue({ to, cc, subject, text, attachments, relatedType, relatedId, userId }) {
  const toList = Array.isArray(to) ? to : splitEmails(to);
  const ccList = Array.isArray(cc) ? cc : splitEmails(cc);
  const row = db.email_log.insert({
    to_addr: [...new Set(toList.filter(Boolean))].join(', '),
    cc: [...new Set(ccList.filter(Boolean))].join(', ') || null,
    subject,
    body_text: text,
    attachments_json: attachments?.length ? JSON.stringify(attachments) : null,
    status: 'Queued',
    attempts: 0,
    max_attempts: config.mail.maxAttempts,
    last_error: null,
    delivery_note: null,
    related_type: relatedType || null,
    related_id: relatedId || null,
    created_by: userId || null,
    created_at: now(),
    next_attempt_at: now(),
    sent_at: null,
  });
  setImmediate(processQueue);
  return row;
}

async function sendOne(row) {
  const to = splitEmails(row.to_addr);
  const cc = splitEmails(row.cc);
  if (!to.length) throw new Error('No recipient address. Check that the employee has an email address in Master Data.');
  const bad = [...to, ...cc].filter((a) => !isEmail(a));
  if (bad.length) throw new Error(`Invalid email address: ${bad.join(', ')}`);
  const attachments = row.attachments_json ? JSON.parse(row.attachments_json) : [];
  for (const a of attachments) if (!fs.existsSync(a.path)) throw new Error(`Attachment missing on disk: ${a.filename}`);

  const info = await getTransport().sendMail({
    from: config.mail.from, to, cc, subject: row.subject, text: row.body_text, attachments,
  });
  if (smtpConfigured()) return `SMTP accepted (${info.messageId || 'ok'})`;
  const file = path.join(config.outboxDir, `email-${row.id}.eml`);
  fs.writeFileSync(file, info.message);
  return `SMTP not configured: saved to outbox ${path.basename(file)}`;
}

let current = null;
/** Runs one pass over due emails. Concurrent callers share (and can await) the pass in flight. */
function processQueue() {
  if (!current) current = runQueue().finally(() => { current = null; });
  return current;
}

async function runQueue() {
  {
    const due = db.email_log.find((r) => r.status === 'Queued' && r.next_attempt_at <= now());
    for (const r of due) {
      db.email_log.update(r.id, { status: 'Sending' });
      const attempts = r.attempts + 1;
      try {
        const note = await sendOne(r);
        db.email_log.update(r.id, { status: 'Sent', attempts, sent_at: now(), last_error: null, delivery_note: note });
      } catch (err) {
        const failed = attempts >= r.max_attempts;
        const next = new Date(Date.now() + config.mail.retryDelaySec * 1000 * attempts).toISOString();
        db.email_log.update(r.id, {
          status: failed ? 'Failed' : 'Queued', attempts, last_error: String(err.message || err), next_attempt_at: next,
        });
      }
    }
  }
}

function retry(id) {
  db.email_log.update(id, { status: 'Queued', attempts: 0, next_attempt_at: now(), max_attempts: config.mail.maxAttempts });
  setImmediate(processQueue);
}

let timer = null;
function start() {
  // Anything stuck in "Sending" from a crash goes back to the queue.
  for (const r of db.email_log.find((x) => x.status === 'Sending')) db.email_log.update(r.id, { status: 'Queued' });
  timer = setInterval(processQueue, config.mail.pollSec * 1000);
  timer.unref();
  processQueue();
}
const stop = () => timer && clearInterval(timer);

module.exports = { queue, processQueue, retry, start, stop, smtpConfigured };
