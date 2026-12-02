'use strict';
/** PAC Analysis (Figma "PAC Analysis Dashboard" and "PAC Analysis Details"). */
const router = require('express').Router();
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const mailer = require('../mailer');
const access = require('../access');
const files = require('../files');
const exporter = require('../exporter');
const { flash, forbidden, notFound } = require('../middleware');

const S = lib.rich.sanitize;
const canSeeList = (u) => access.isStaff(u) || u.role === 'PLANT_HEAD';

function listFor(u) {
  return db.pacs.find((p) => ['Analysis', 'Observation'].includes(p.status) && !p.archived && (access.isStaff(u) || access.isPlantHeadFor(u, p.plant_id)))
    .map((p) => ({ ...p, a: lib.analysisOf(p.id) || {}, label: lib.pacStatusLabel(p) }))
    .sort((a, b) => String(a.pac_no).localeCompare(String(b.pac_no), undefined, { numeric: true }));
}

router.get('/', (req, res) => {
  if (!canSeeList(req.user)) return forbidden(res);
  res.render('analysis/index', { title: 'PAC Analysis Dashboard', list: listFor(req.user), plantName: req.user.role === 'PLANT_HEAD' ? lib.unitName(req.user.plant_id) : null });
});

router.get('/export', async (req, res) => {
  if (!canSeeList(req.user)) return forbidden(res);
  await exporter.send(res, req.query.format === 'pdf' ? 'pdf' : 'xlsx', 'PAC Analysis', [
    { label: 'PAC ID', value: (p) => p.pac_no }, { label: 'Observation / PAC Title', value: (p) => p.title, width: 2.5 },
    { label: 'Likelihood', value: (p) => p.a.likelihood || '' }, { label: 'Impact', value: (p) => p.a.impact || '' },
    { label: 'Risk', value: (p) => p.a.risk || '' }, { label: 'Status', value: (p) => p.label, width: 2 }, { label: 'Root Cause Type', value: (p) => p.a.root_cause_type || '' },
  ], listFor(req.user));
});

function load(req, res) {
  const p = db.pacs.get(req.params.id);
  if (!p || p.archived) { notFound(res); return null; }
  if (!['Analysis', 'Observation'].includes(p.status)) { notFound(res, 'This PAC is not in PAC Analysis.'); return null; }
  if (!access.canViewPac(req.user, p)) { forbidden(res); return null; }
  return { p, a: lib.analysisOf(p.id) };
}
function perms(u, p) {
  const open = p.status === 'Analysis';
  const ph = access.isPlantHeadFor(u, p.plant_id);
  return { causeEdit: open && (access.isStaff(u) || ph), riskEdit: open && ph, canSend: open && (access.isStaff(u) || ph) };
}
function missing(a) {
  const m = [];
  if (!a.root_cause_type) m.push('Root Cause Type');
  if (lib.rich.isEmpty(a.implication)) m.push('Implication');
  if (!a.likelihood) m.push('Likelihood');
  if (!a.impact) m.push('Impact');
  if (!a.direct_user_id) m.push('Direct Accountability');
  if (!a.supervisory_user_id) m.push('Supervisory Accountability');
  return m;
}

router.get('/:id', (req, res) => {
  const r = load(req, res);
  if (!r) return;
  const plantUsers = lib.activeUsers().filter((u) => u.plant_id === r.p.plant_id);
  res.render('analysis/form', {
    title: 'PAC Analysis Details', p: r.p, a: r.a, ...perms(req.user, r.p), missing: missing(r.a),
    plantUsers: plantUsers.length ? plantUsers : lib.activeUsers(), notification: r.p.notification_id ? db.notifications.get(r.p.notification_id) : null,
    observation: lib.observationOfPac(r.p.id), label: lib.pacStatusLabel(r.p), attachments: files.attachmentsOf('pac', r.p.id),
  });
});

function save(req, p, a) {
  const { causeEdit, riskEdit } = perms(req.user, p);
  const b = req.body;
  const patch = { updated_by: req.user.id, updated_at: now() };
  const errors = [];
  if (causeEdit) {
    if (b.root_cause_type && !lib.ROOT_CAUSE_TYPES.includes(b.root_cause_type)) errors.push('Choose a valid Root Cause Type.');
    Object.assign(patch, { root_cause_type: b.root_cause_type || null, cause: S(b.cause), implication: S(b.implication), recommendation: S(b.recommendation) });
  }
  if (riskEdit) {
    const L = lib.RISK3.includes(b.likelihood) ? b.likelihood : null;
    const I = lib.RISK3.includes(b.impact) ? b.impact : null;
    const d = Number(b.direct_user_id) || null, s = Number(b.supervisory_user_id) || null;
    for (const id of [d, s]) if (id && !lib.user(id)?.active) errors.push('A selected accountable person is not an active user.');
    if (d && d === s) errors.push('Direct and Supervisory Accountability must be different people.');
    Object.assign(patch, { likelihood: L, impact: I, risk: lib.matrixRisk(L, I), plant_head_comment: S(b.plant_head_comment),
      direct_user_id: d, direct_comment: S(b.direct_comment), supervisory_user_id: s, supervisory_comment: S(b.supervisory_comment),
      plant_head_user_id: a.plant_head_user_id || req.user.id });
  }
  return { patch, errors };
}

router.post('/:id', (req, res) => {
  const r = load(req, res);
  if (!r) return;
  const { p, a } = r;
  const pm = perms(req.user, p);
  if (!pm.causeEdit && !pm.riskEdit) return forbidden(res, 'You cannot edit this analysis.');
  const { patch, errors } = save(req, p, a);
  if (errors.length) { errors.forEach((e) => flash(req, 'error', e)); return res.redirect(`/analysis/${p.id}`); }
  const merged = db.pac_analysis.update(a.id, patch);
  lib.trail(req.user.id, 'pac_analysis_updated', 'pac', p.id);

  if (req.body.action !== 'send') { flash(req, 'success', 'Analysis updated.'); return res.redirect(`/analysis/${p.id}`); }
  // Send Draft: creates the Observation (only once) and notifies the Direct Accountability person.
  if (!pm.canSend) return forbidden(res);
  const m = missing(merged);
  if (m.length) { flash(req, 'error', `Complete these before Send Draft: ${m.join(', ')}.`); return res.redirect(`/analysis/${p.id}`); }
  if (lib.observationOfPac(p.id)) { flash(req, 'error', 'Draft already sent. A PAC can create only one Observation.'); return res.redirect(`/analysis/${p.id}`); }
  const o = db.observations.insert({
    ref_no: `OBS/${p.pac_no}`, pac_id: p.id, title: p.title, plant_id: p.plant_id,
    introduction: null, scope: null, objective: null, executive_summary: null, coverage_limitation: null,
    stage: 'direct', status: 'Open', closure_remarks: null, closed_at: null, created_by: req.user.id, created_at: now(), updated_at: now(),
  });
  db.pac_analysis.update(a.id, { sent_by: req.user.id, sent_at: now() });
  db.pacs.update(p.id, { status: 'Observation', updated_at: now() });
  lib.trail(req.user.id, 'observation_created', 'observation', o.id, { pac_id: p.id });
  const direct = lib.user(merged.direct_user_id);
  mailer.queue({
    to: direct?.email, subject: `Audit observation ${o.ref_no}: your comment is required`,
    text: `Dear ${direct?.name},\n\nYou are the Direct Responsible person for audit observation ${o.ref_no} "${o.title}" (${lib.unitName(o.plant_id)}).${lib.rich.isEmpty(merged.direct_comment) ? '' : `\n\nPlant Head's note: ${lib.rich.toText(merged.direct_comment)}`}\n\nPlease give your comment in AIMS: ${config.appUrl}/responses/direct/${o.id}`,
    relatedType: 'observation', relatedId: o.id, userId: req.user.id,
  });
  flash(req, 'success', `Observation ${o.ref_no} created and sent to ${lib.userName(merged.direct_user_id)}.`);
  res.redirect(`/analysis/${p.id}`);
});

module.exports = router;
