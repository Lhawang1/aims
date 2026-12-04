'use strict';
/**
 * Engagement Notifications (Figma "Audit Notifications"): each one is an audit engagement with an Engagement Reference, e.g. KHP-2026(01/10/2025 - 31/10/2026).
 * A notification is one audit engagement: plant, financial year, dates, auditor and the processes to audit.
 * Status: Draft → Sent → In Progress (a PAC is raised) → Completed; or Cancelled.
 */
const router = require('express').Router();
const fs = require('fs');
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const mailer = require('../mailer');
const reports = require('../reports');
const { flash, requireRole, notFound, engagement } = require('../middleware');

const staff = requireRole('AUDIT_HEAD', 'AUDITOR');
const head = requireRole('AUDIT_HEAD');

/** Status shown on the dashboard, derived from the PACs raised under the notification. */
function liveStatus(n) {
  if (['Draft', 'Cancelled', 'Completed'].includes(n.status)) return n.status;
  const pacs = db.pacs.find((p) => p.notification_id === n.id && !p.archived);
  if (!pacs.length) return 'Sent';
  const open = pacs.some((p) => ['Draft', 'Issued', 'Analysis'].includes(p.status) || (p.status === 'Observation' && lib.observationOfPac(p.id)?.status === 'Open'));
  return open ? 'In Progress' : 'Completed';
}
const STATUS_PILL = { Draft: 'b-gray', Sent: 'b-info', 'In Progress': 'b-teal', Completed: 'b-ok', Cancelled: 'b-bad' };

function list() {
  return db.notifications.all().map((n) => ({ ...n, live: liveStatus(n) })).sort((a, b) => a.id - b.id);
}

function renderPage(req, res, extra = {}) {
  const all = list();
  const eng = engagement(req, res, all.filter((n) => n.status !== 'Cancelled'));
  const rows = all.filter((n) => !eng || n.id === eng);
  const count = (s) => rows.filter((n) => n.live === s).length;
  const kpis = [
    { label: 'Total engagements', value: rows.length, dot: '#94a3b8' },
    { label: 'Sent', value: count('Sent'), dot: '#1f4e9c' },
    { label: 'In progress', value: count('In Progress'), dot: '#0d9488' },
    { label: 'Completed', value: count('Completed'), dot: '#15803d' },
    { label: 'Draft / Cancelled', value: count('Draft') + count('Cancelled'), dot: '#cbd5e1' },
  ];
  const fyNow = lib.fyOf(new Date());
  const auditors = lib.usersByRole('AUDITOR', 'AUDIT_HEAD').sort((a, b) => a.name.localeCompare(b.name));
  const planProcs = db.audit_plans.all().sort((a, b) => b.fy - a.fy || String(a.process_no || '').localeCompare(String(b.process_no || ''), undefined, { numeric: true }) || (a.seq || 0) - (b.seq || 0));
  const clearances = db.clearances.find((c) => c.status === 'Pending');
  // How many engagements each "PLANT-YEAR" key already has, so the form can show the next Engagement Reference.
  const refCounts = {};
  for (const n of db.notifications.all()) { const k = lib.engagementKey(n); refCounts[k] = (refCounts[k] || 0) + 1; }
  res.render('notifications/index', {
    title: 'Engagement Notification Dashboard', rows, kpis, STATUS_PILL, fyNow, auditors, planProcs, clearances, refCounts,
    years: [fyNow - 1, fyNow, fyNow + 1], form: extra.form || { fy: fyNow }, errors: extra.errors || [], open: extra.open || null,
    justSent: req.query.sent ? db.notifications.get(req.query.sent) : null,
  });
}

router.get('/', staff, (req, res) => renderPage(req, res));

function formData(b) {
  return {
    plant_id: Number(b.plant_id) || null,
    fy: lib.parseFy(b.fy),
    start_date: b.start_date || null,
    end_date: b.end_date || null,
    auditor_id: Number(b.auditor_id) || null,
    process_nos: lib.asArray(b.process_nos).map(String),
    remarks: lib.rich.isEmpty(b.remarks) ? null : lib.rich.sanitize(b.remarks),
  };
}
function validate(d) {
  const e = {};
  if (!d.plant_id || lib.unit(d.plant_id)?.type !== 'plant') e.plant_id = 'Select a plant.';
  if (!d.fy) e.fy = 'Select the financial year.';
  if (!d.start_date) e.start_date = 'Enter the start date.';
  if (!d.end_date) e.end_date = 'Enter the end date.';
  else if (d.start_date && d.end_date <= d.start_date) e.end_date = 'End date must be after start date';
  const a = lib.user(d.auditor_id);
  if (!a || !lib.AUDIT_STAFF.includes(a.role)) e.auditor_id = 'Select an auditor.';
  return e;
}

async function send(n, userId) {
  const letter = await reports.engagementLetter(n);
  const owners = lib.plantOwners(n.plant_id);
  const auditor = lib.user(n.auditor_id);
  const to = [...owners.map((u) => u.email), auditor?.email].filter(Boolean);
  n = db.notifications.update(n.id, { status: 'Sent', generated_at: now(), letter_path: letter, recipients: to.join(', '), updated_at: now() });
  mailer.queue({
    to, subject: `Audit Engagement Notification ${lib.engagementLabel(n)}: ${lib.unitName(n.plant_id)}`,
    text: `Dear Sir/Madam,\n\nThe Internal Audit Department will audit ${lib.unitName(n.plant_id)} from ${lib.fmtDate(n.start_date)} to ${lib.fmtDate(n.end_date)} as per the approved ${lib.fyLabel(n.fy)} audit plan.\n\nAuditor: ${auditor?.name || ''}\nProcesses: ${(n.process_nos || []).join(', ') || 'As per audit plan'}${n.remarks ? `\nRemarks: ${lib.rich.toText(n.remarks)}` : ''}\n\nPlease make the relevant records and staff available. The engagement letter is attached.\n\nHead, Internal Audit\n${config.appUrl}`,
    attachments: [{ filename: `Audit_Notification_${n.id}.pdf`, path: letter }], relatedType: 'notification', relatedId: n.id, userId,
  });
  lib.trail(userId, 'notification_sent', 'notification', n.id, { to });
  return n;
}

router.post('/', head, files.signature, async (req, res) => {
  const d = formData(req.body);
  const errors = validate(d);
  if (req.uploadError) errors.signature = req.uploadError;
  if (Object.keys(errors).length) return renderPage(req, res, { form: { ...req.body, ...d }, errors, open: 'generate' });
  let n = db.notifications.insert({ ...d, status: 'Draft', recipients: null, letter_path: null,
    signature_path: req.file ? files.storedPath(req.file.filename) : null, generated_at: null, created_by: req.user.id, created_at: now(), updated_at: now() });
  lib.trail(req.user.id, 'notification_created', 'notification', n.id, d);
  if (req.body.action === 'draft') { flash(req, 'success', `Engagement Notification ${lib.engagementLabel(n)} saved as draft.`); return res.redirect('/notifications'); }
  n = await send(n, req.user.id);
  res.redirect(`/notifications?sent=${n.id}`);
});

router.post('/:id/send', head, async (req, res) => {
  const n = db.notifications.get(req.params.id);
  if (!n) return notFound(res);
  if (n.status !== 'Draft') { flash(req, 'error', 'Only draft notifications can be sent.'); return res.redirect('/notifications'); }
  await send(n, req.user.id);
  res.redirect(`/notifications?sent=${n.id}`);
});

router.post('/:id/cancel', head, (req, res) => {
  const n = db.notifications.get(req.params.id);
  if (!n) return notFound(res);
  if (db.pacs.count((p) => p.notification_id === n.id && !p.archived)) { flash(req, 'error', 'This audit already has PACs, so it cannot be cancelled.'); return res.redirect('/notifications'); }
  db.notifications.update(n.id, { status: 'Cancelled', updated_at: now() });
  lib.trail(req.user.id, 'notification_cancelled', 'notification', n.id);
  flash(req, 'success', `Engagement Notification ${lib.engagementLabel(n)} cancelled.`);
  res.redirect('/notifications');
});

router.get('/:id/letter', staff, (req, res) => {
  const n = db.notifications.get(req.params.id);
  if (!n?.letter_path || !fs.existsSync(n.letter_path)) return notFound(res, 'The engagement letter is generated when the notification is sent.');
  res.download(n.letter_path, `Audit_Notification_${n.id}.pdf`);
});

module.exports = router;
module.exports.liveStatus = liveStatus;
