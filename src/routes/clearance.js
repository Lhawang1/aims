'use strict';
/** Module E: Audit Clearance (FR-E1..E7). */
const router = require('express').Router();
const fs = require('fs');
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const mailer = require('../mailer');
const reports = require('../reports');
const { flash, requireRole, forbidden, notFound } = require('../middleware');

const head = requireRole('AUDIT_HEAD');

// ---- applicant side (any employee) ----
router.get('/', (req, res) => {
  const list = db.clearances.find((c) => c.user_id === req.user.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.render('clearance/mine', { title: 'My Audit Clearance', list });
});

router.get('/new', (req, res) => {
  const pending = db.clearances.findOne((c) => c.user_id === req.user.id && c.status === 'Pending');
  if (pending) { flash(req, 'error', 'You already have a pending clearance application.'); return res.redirect('/clearance'); }
  res.render('clearance/new', { title: 'Apply for Audit Clearance', c: {}, errors: [] });
});

router.post('/', (req, res) => {
  const c = {
    purpose: req.body.purpose, purpose_detail: String(req.body.purpose_detail || '').trim() || null,
    from_date: req.body.from_date || null, to_date: req.body.to_date || null, remarks: lib.rich.isEmpty(req.body.remarks) ? null : lib.rich.sanitize(req.body.remarks),
  };
  const errors = [];
  if (!lib.CLEARANCE_PURPOSES.includes(c.purpose)) errors.push('Select the purpose of the clearance.');
  if (c.purpose === 'Other' && !c.purpose_detail) errors.push('Describe the purpose.');
  if (!c.from_date) errors.push('Enter the effective date (e.g. date of transfer, deputation or retirement).');
  if (c.from_date && c.to_date && c.to_date < c.from_date) errors.push('End date is before the effective date.');
  if (db.clearances.findOne((x) => x.user_id === req.user.id && x.status === 'Pending')) errors.push('You already have a pending clearance application.');
  if (errors.length) return res.status(400).render('clearance/new', { title: 'Apply for Audit Clearance', c, errors });

  const row = db.clearances.insert({ ...c, clearance_no: null, user_id: req.user.id, status: 'Pending', decision_remarks: null, check_snapshot: null,
    certificate_path: null, decided_by: null, decided_at: null, created_at: now(), updated_at: now() });
  lib.trail(req.user.id, 'clearance_applied', 'clearance', row.id, c);
  const heads = lib.usersByRole('AUDIT_HEAD').map((h) => h.email);
  mailer.queue({ to: heads, subject: `Audit clearance application: ${req.user.name} (${req.user.emp_id})`,
    text: `${req.user.name} (${req.user.emp_id}, ${req.user.designation || ''}, ${lib.unitName(req.user.plant_id)}) has applied for audit clearance.\nPurpose: ${c.purpose}${c.purpose_detail ? ` (${c.purpose_detail})` : ''}\n\nReview: ${config.appUrl}/clearance/admin/${row.id}`,
    relatedType: 'clearance', relatedId: row.id, userId: req.user.id });
  flash(req, 'success', 'Your clearance application has been submitted to Internal Audit.');
  res.redirect('/clearance');
});

router.get('/:id/certificate', (req, res) => {
  const c = db.clearances.get(req.params.id);
  if (!c) return notFound(res);
  if (c.user_id !== req.user.id && req.user.role !== 'AUDIT_HEAD') return forbidden(res);
  if (c.status !== 'Issued' || !c.certificate_path || !fs.existsSync(c.certificate_path)) return notFound(res, 'No certificate has been issued for this application.');
  lib.trail(req.user.id, 'clearance_certificate_downloaded', 'clearance', c.id);
  res.download(c.certificate_path, `${c.clearance_no.replace(/\//g, '-')}.pdf`);
});

// ---- Audit Head side ----
router.get('/admin', head, (req, res) => {
  const q = req.query;
  const status = q.status ?? 'Pending';
  const list = db.clearances.find((c) => (!status || c.status === status))
    .map((c) => ({ ...c, u: lib.user(c.user_id) || {}, flags: c.status === 'Pending' ? lib.openAccountabilities(c.user_id).length : null }))
    .filter((c) => lib.matches(c, q.q, [(x) => x.u.emp_id, (x) => x.u.name, 'purpose', 'clearance_no']))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.render('clearance/admin', { title: 'Audit Clearance Applications', list, status });
});

router.get('/admin/:id', head, (req, res) => {
  const c = db.clearances.get(req.params.id);
  if (!c) return notFound(res);
  const u = lib.user(c.user_id) || {};
  const flags = c.status === 'Pending' ? lib.openAccountabilities(c.user_id) : JSON.parse(c.check_snapshot || '[]');
  const history = db.clearances.find((x) => x.user_id === c.user_id && x.id !== c.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  res.render('clearance/review', { title: `Clearance review: ${u.name}`, c, u, flags, history });
});

router.post('/admin/:id', head, async (req, res) => {
  const c = db.clearances.get(req.params.id);
  if (!c) return notFound(res);
  const back = `/clearance/admin/${c.id}`;
  if (c.status !== 'Pending') { flash(req, 'error', 'This application has already been decided.'); return res.redirect(back); }
  const decision = req.body.decision;
  const remarks = lib.rich.isEmpty(req.body.decision_remarks) ? '' : lib.rich.sanitize(req.body.decision_remarks);
  const flags = lib.openAccountabilities(c.user_id);
  if (!['Issued', 'WithHeld'].includes(decision)) { flash(req, 'error', 'Choose Issue or Withhold.'); return res.redirect(back); }
  if (decision === 'WithHeld' && !remarks) { flash(req, 'error', 'Enter the reason for withholding; it is sent to the applicant.'); return res.redirect(back); }
  // FR-E3/E4: the accountability check is a decision aid, not a block. Issuing with open items needs an explicit acknowledgement.
  if (decision === 'Issued' && flags.length && !req.body.acknowledge) {
    flash(req, 'error', `The applicant is accountable on ${flags.length} open observation(s). Tick the acknowledgement to issue anyway.`);
    return res.redirect(back);
  }
  const u = lib.user(c.user_id);
  const patch = { status: decision, decision_remarks: remarks || null, check_snapshot: JSON.stringify(flags), decided_by: req.user.id, decided_at: now(), updated_at: now() };
  if (decision === 'Issued') {
    const year = new Date().getFullYear();
    // DGPC format: YYYY/NNNNN, e.g. 2026/00001.
    const seq = db.clearances.count((x) => x.clearance_no && x.clearance_no.startsWith(`${year}/`)) + 1;
    patch.clearance_no = `${year}/${String(seq).padStart(5, '0')}`;
  }
  let updated = db.clearances.update(c.id, patch);
  const attachments = [];
  if (decision === 'Issued') {
    const file = await reports.clearanceCertificate(updated);
    updated = db.clearances.update(c.id, { certificate_path: file });
    attachments.push({ filename: `${updated.clearance_no.replace(/\//g, '-')}.pdf`, path: file });
  }
  lib.trail(req.user.id, decision === 'Issued' ? 'clearance_issued' : 'clearance_withheld', 'clearance', c.id, { remarks, open_items: flags.map((f) => f.ref_no) });
  mailer.queue({
    to: u?.email, subject: `Your audit clearance application: ${decision === 'Issued' ? 'Issued' : 'Withheld'}`,
    text: decision === 'Issued'
      ? `Dear ${u?.name},\n\nYour audit clearance (${updated.clearance_no}) has been issued. The certificate is attached and can also be downloaded from AIMS: ${config.appUrl}/clearance\n\nIt is valid for six months from ${lib.fmtDate(updated.decided_at)}.\n\nHead, Internal Audit`
      : `Dear ${u?.name},\n\nYour audit clearance application has been withheld.\n\nReason: ${lib.rich.toText(remarks)}\n\nPlease contact the Internal Audit Department for details.\n\nHead, Internal Audit`,
    attachments, relatedType: 'clearance', relatedId: c.id, userId: req.user.id,
  });
  flash(req, 'success', decision === 'Issued' ? `Clearance ${updated.clearance_no} issued and emailed to ${u?.name}.` : `Clearance withheld. ${u?.name} has been notified.`);
  res.redirect('/clearance/admin');
});

module.exports = router;
