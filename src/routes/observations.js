'use strict';
/** Observations (Figma "Observation(s) Dashboard", "Audit Observation Draft", Draft/Final report modals). */
const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const mailer = require('../mailer');
const reports = require('../reports');
const access = require('../access');
const { flash, requireRole, forbidden, notFound, engagement, sentEngagements } = require('../middleware');

// Everyone can view observations and download the reports; Internal Audit and Plant Heads can edit and generate.
const editors = requireRole(...access.OBSERVATION_EDITORS);
const S = lib.rich.sanitize;


function page(req, res, extra = {}) {
  const eng = engagement(req, res, sentEngagements());
  const n = eng ? db.notifications.get(eng) : null;
  const list = db.observations.all().map((o) => ({ ...o, pac: db.pacs.get(o.pac_id) || {} }))
    .filter((o) => !eng || o.pac.notification_id === eng).sort((a, b) => lib.pacOrder(a.pac, b.pac));
  const ids = new Set(list.map((o) => o.id));
  const generated = db.reports.find((r) => (r.kind === 'Draft' || r.kind === 'Final')
    && (!eng || (JSON.parse(r.params_json || '{}').observation_ids || []).some((id) => ids.has(id)))).sort((a, b) => b.id - a.id);
  // With an engagement picked, the Draft / Final report forms start with its plant and dates.
  const engForm = n ? { engagement_id: String(n.id), plant_id: String(n.plant_id) } : {};
  res.render('observations/index', {
    title: 'Result and Conclusion', list, generated, canEdit: access.canEditObservation(req.user), engagements: sentEngagements().sort((a, b) => b.id - a.id),
    form: extra.form || engForm, errors: extra.errors || {}, warning: extra.warning || null, open: extra.open || null,
    created: req.query.report ? db.reports.get(req.query.report) : null,
  });
}

router.get('/', (req, res) => page(req, res));
router.get('/reports', (req, res) => res.redirect('/observations'));

/** Generate Draft or Final report (FR-B6). */
router.post('/reports', editors, async (req, res) => {
  const kind = req.body.kind === 'Final' ? 'Final' : 'Draft';
  const modal = kind === 'Final' ? 'final-report' : 'draft-report';
  // Saving the Final report editor: regenerate exactly the observations shown in the editor.
  if (kind === 'Final' && req.body.confirm === '1' && req.body.observation_ids) {
    const chosen = lib.asArray(req.body.observation_ids).map((id) => db.observations.get(Number(id))).filter(Boolean);
    const f = { kind, engagement_id: req.body.engagement_id || '', plant_id: req.body.plant_id, from: req.body.from, to: req.body.to, latest: '' };
    if (!chosen.length) { flash(req, 'error', 'The observations in this report no longer exist.'); return res.redirect('/observations'); }
    const made = await generate(req, kind, f, chosen, textFrom(req.body));
    return res.redirect(`/observations?report=${made.id}`);
  }
  // A report covers one engagement (Engagement Reference) and its plant; the period comes from the engagement's dates.
  const n = db.notifications.get(Number(req.body.engagement_id) || 0);
  const form = { kind, engagement_id: n ? String(n.id) : '', plant_id: req.body.plant_id || '' };
  const errors = {};
  if (!n || ['Draft', 'Cancelled'].includes(n.status)) errors.engagement_id = 'Choose the Engagement Reference.';
  if (!form.plant_id) errors.plant_id = 'Choose a plant.';
  else if (n && String(n.plant_id) !== String(form.plant_id)) errors.plant_id = `${lib.engagementNo(n)} is an engagement of ${lib.unitName(n.plant_id)}. Choose that plant, or another Engagement Reference.`;
  if (Object.keys(errors).length) return page(req, res, { form, errors, open: modal });
  Object.assign(form, engagementPeriod(n));

  let obs = observationsOfEngagement(n.id).filter((o) => String(o.plant_id) === String(form.plant_id));
  if (kind === 'Final') obs = obs.filter((o) => db.responses.count((r) => r.observation_id === o.id && r.submitted_at));
  if (!obs.length) {
    const warning = kind === 'Final'
      ? `No observations with a response were found for ${lib.engagementLabel(n)} · ${lib.unitName(form.plant_id)}. No report was created.`
      : `No observations were found for ${lib.engagementLabel(n)} · ${lib.unitName(form.plant_id)}. No report was created.`;
    return page(req, res, { form, warning, open: modal });
  }
  // Final report: open the editor first so the report text can be changed before it is issued.
  if (kind === 'Final' && req.body.confirm !== '1') return editor(req, res, { form, obs });
  const rep = await generate(req, kind, form, obs, kind === 'Final' ? textFrom(req.body) : null);
  if (rep.noFinanceHead) flash(req, 'error', 'No Finance Head is set up, so the Draft report went to the Plant Head only. Give a user the Finance Head role in Assign Roles.');
  res.redirect(`/observations?report=${rep.id}`);
});

/** The report period is the engagement's own start and end dates. */
const engagementPeriod = (n) => ({ from: lib.isoDate(n.start_date), to: lib.isoDate(n.end_date), latest: '' });
const observationsOfEngagement = (nid) => db.observations.find((o) => (db.pacs.get(o.pac_id) || {}).notification_id === nid)
  .sort((a, b) => lib.pacOrder(db.pacs.get(a.pac_id) || {}, db.pacs.get(b.pac_id) || {}));

/** Generate the Draft report for one observation (from its Result and Conclusion page). */
router.post('/:id/draft', editors, async (req, res) => {
  const o = db.observations.get(req.params.id);
  if (!o) return notFound(res);
  const n = db.notifications.get((db.pacs.get(o.pac_id) || {}).notification_id || 0);
  const today = new Date().toISOString().slice(0, 10);
  const form = n ? { kind: 'Draft', engagement_id: String(n.id), plant_id: String(o.plant_id), ...engagementPeriod(n) }
    : { kind: 'Draft', engagement_id: '', plant_id: String(o.plant_id), from: String(o.created_at).slice(0, 10), to: today, latest: '' };
  const rep = await generate(req, 'Draft', form, [o], null);
  if (rep.noFinanceHead) flash(req, 'error', 'No Finance Head is set up, so the Draft report went to the Plant Head only. Give a user the Finance Head role in Assign Roles.');
  flash(req, 'success', `Draft report generated and sent to the Finance Head and Plant Head. Responses for ${o.ref_no} are now open.`);
  res.redirect(`/observations/${o.id}`);
});

const textFrom = (b) => Object.fromEntries(reports.REPORT_SECTIONS.map(([k]) => [k, String(b[`text_${k}`] ?? '').replace(/\r\n/g, '\n').trim()]));

/** The Final report editor: every text section of the report, pre-filled, editable before generating. */
function editor(req, res, { form, obs, text = null, source = null }) {
  const params = { plant_id: Number(form.plant_id), from: form.from, to: form.to, observations: obs, text };
  res.render('observations/report-edit', {
    title: 'Edit Final Report', form, obs: obs.map((o) => ({ ...o, pac: db.pacs.get(o.pac_id) || {} })),
    sections: reports.REPORT_SECTIONS, text: reports.reportText('Final', params), source,
  });
}

const engTitle = (form) => (form.engagement_id ? lib.engagementLabel(db.notifications.get(Number(form.engagement_id))) : `${form.from} to ${form.to}`);

/** Build the PDF, save it to the DMS folder, email it, and record it. */
async function generate(req, kind, form, obs, text) {
  const file = await reports.observationReport(kind, obs, { plant_id: Number(form.plant_id), from: form.from, to: form.to, latest: form.latest, text });
  const rep = db.reports.insert({
    kind, title: `${kind} report · ${engTitle(form)} · ${lib.unitName(form.plant_id)}`,
    params_json: JSON.stringify({ ...form, observation_ids: obs.map((o) => o.id), text }),
    file_path: file, file_name: path.basename(file), created_by: req.user.id, created_at: now(),
  });
  const ph = lib.plantHeadOf(form.plant_id);
  if (kind === 'Draft') {
    // The Draft report goes to the Finance Head and the Plant Head only. Generating it is what opens the responses.
    const fh = lib.financeHeadsFor(form.plant_id);
    mailer.queue({
      to: [...fh.map((u) => u.email), ph?.email].filter(Boolean), subject: `Draft Internal Audit Report: ${lib.unitName(form.plant_id)}`,
      text: `Please find attached the draft internal audit report for ${lib.unitName(form.plant_id)}, engagement ${engTitle(form)} (${obs.length} observation(s)).\n\nThe accountable persons can now give their management responses in AIMS.\n\nHead, Internal Audit`,
      attachments: [{ filename: rep.file_name, path: file }], relatedType: 'report', relatedId: rep.id, userId: req.user.id,
    });
    for (const o of obs) {
      if (o.draft_sent_at) continue;
      db.observations.update(o.id, { draft_sent_at: now(), draft_report_id: rep.id });
      const a = lib.analysisOf(o.pac_id) || {};
      const direct = lib.user(a.direct_user_id);
      if (o.status === 'Open' && o.stage === 'direct' && direct) {
        mailer.queue({
          to: direct.email, subject: `Audit observation ${o.ref_no}: your Direct Response is now open`,
          text: `Dear ${direct.name},\n\nThe draft internal audit report including observation ${o.ref_no} "${o.title}" (${lib.unitName(o.plant_id)}) has been issued. You are named as the Direct Accountability person.${lib.rich.isEmpty(a.direct_comment) ? '' : `\n\nAudit Head's note: ${lib.rich.toText(a.direct_comment)}`}\n\nPlease give your Direct Response in AIMS: ${config.appUrl}/responses/direct/${o.id}\nOnce submitted, your response cannot be edited.\n\nHead, Internal Audit`,
          relatedType: 'observation', relatedId: o.id, userId: req.user.id,
        });
      }
    }
    lib.trail(req.user.id, 'report_generated', 'report', rep.id, { kind, observations: obs.length, to: 'Finance Head, Plant Head' });
    return Object.assign(rep, { noFinanceHead: !fh.length, noPlantHead: !ph });
  }
  const to = new Set(lib.usersByRole('AUDIT_HEAD').map((h) => h.email).filter(Boolean));
  if (ph?.email) to.add(ph.email);
  for (const o of obs) {
    const a = lib.analysisOf(o.pac_id) || {};
    for (const id of [a.direct_user_id, a.supervisory_user_id, a.plant_head_user_id]) { const u = lib.user(id); if (u?.email) to.add(u.email); }
  }
  mailer.queue({
    to: [...to], subject: `${kind} Internal Audit Report: ${lib.unitName(form.plant_id)}`,
    text: `Please find attached the ${kind.toLowerCase()} internal audit report for ${lib.unitName(form.plant_id)}, engagement ${engTitle(form)} (${obs.length} observation(s)).\n\nHead, Internal Audit`,
    attachments: [{ filename: rep.file_name, path: file }], relatedType: 'report', relatedId: rep.id, userId: req.user.id,
  });
  lib.trail(req.user.id, 'report_generated', 'report', rep.id, { kind, observations: obs.length, edited: Boolean(text) });
  return rep;
}

/** Edit an issued Final report: reopens the editor with its saved text; saving makes a new version. */
router.get('/reports/:id/edit', editors, (req, res) => {
  const r = db.reports.get(req.params.id);
  if (!r || r.kind !== 'Final') return notFound(res, 'Only Final reports can be edited.');
  const pj = JSON.parse(r.params_json || '{}');
  const obs = (pj.observation_ids || []).map((id) => db.observations.get(id)).filter(Boolean);
  if (!obs.length) return notFound(res, 'The observations in this report no longer exist.');
  editor(req, res, { form: { kind: 'Final', engagement_id: pj.engagement_id || '', plant_id: pj.plant_id, from: pj.from, to: pj.to, latest: pj.latest || '' }, obs, text: pj.text || null, source: r });
});

router.get('/reports/:id/download', (req, res) => {
  const r = db.reports.get(req.params.id);
  if (!r || !['Draft', 'Final'].includes(r.kind) || !fs.existsSync(r.file_path)) return notFound(res, 'The report file is missing from the DMS folder.');
  res.download(r.file_path, r.file_name);
});

// ---- observation draft ----
function load(req, res) {
  const o = db.observations.get(req.params.id);
  if (!o) { notFound(res); return null; }
  if (!access.canViewObservation(req.user, o)) { forbidden(res); return null; }
  return o;
}

router.get('/:id', (req, res) => {
  const o = load(req, res);
  if (!o) return;
  const responses = ['direct', 'supervisory', 'plant_head', 'audit_head'].map((stage) => {
    const r = db.responses.findOne((x) => x.observation_id === o.id && x.stage === stage);
    return { stage, r, attachments: r ? files.attachmentsOf('response', r.id) : [] };
  });
  res.render('observations/show', {
    title: `Observation ${o.ref_no}`, o, p: db.pacs.get(o.pac_id) || {}, a: lib.analysisOf(o.pac_id) || {}, responses,
    editable: access.canEditObservation(req.user) && o.status === 'Open',
    canUpload: o.status === 'Open' && (access.canEditObservation(req.user) || access.accountableStage(req.user, o).length > 0), isHead: req.user.role === 'AUDIT_HEAD',
    attachments: files.attachmentsOf('observation', o.id), myStages: access.accountableStage(req.user, o),
    label: lib.pacStatusLabel(db.pacs.get(o.pac_id) || {}), errors: [], draft: lib.draftReportOf(o),
  });
});

router.post('/:id', editors, (req, res) => {
  const o = load(req, res);
  if (!o) return;
  if (o.status !== 'Open') return forbidden(res, 'Closed observations cannot be edited.');
  const b = req.body;
  const plantId = Number(b.plant_id) || null;
  const heading = String(b.title || '').trim();
  const errs = [];
  if (!plantId || lib.unit(plantId)?.type !== 'plant') errs.push('Plant is required.');
  if (!heading) errs.push('Heading is required.');
  if (errs.length) { errs.forEach((e) => flash(req, 'error', e)); return res.redirect(`/observations/${o.id}`); }
  const patch = { plant_id: plantId, title: heading, updated_at: now() };
  for (const k of ['introduction', 'scope', 'objective', 'executive_summary', 'coverage_limitation', 'conclusion']) patch[k] = S(b[k]);
  db.observations.update(o.id, patch);
  lib.trail(req.user.id, 'observation_updated', 'observation', o.id);
  flash(req, 'success', 'Observation draft saved.');
  res.redirect(`/observations/${o.id}`);
});

router.post('/:id/close', requireRole('AUDIT_HEAD'), (req, res) => {
  const o = load(req, res);
  if (!o) return;
  const remarks = String(req.body.closure_remarks || '').trim();
  if (o.status !== 'Open') { flash(req, 'error', 'This observation is already closed.'); return res.redirect(`/observations/${o.id}`); }
  if (!remarks) { flash(req, 'error', 'Enter closure remarks.'); return res.redirect(`/observations/${o.id}`); }
  db.observations.update(o.id, { status: 'Closed', closure_remarks: remarks, closed_at: now(), updated_at: now() });
  lib.trail(req.user.id, 'observation_closed', 'observation', o.id, { remarks, stage: o.stage });
  flash(req, 'success', `Observation ${o.ref_no} closed.`);
  res.redirect(`/observations/${o.id}`);
});

router.post('/:id/reopen', requireRole('AUDIT_HEAD'), (req, res) => {
  const o = load(req, res);
  if (!o) return;
  db.observations.update(o.id, { status: 'Open', closed_at: null, updated_at: now() });
  lib.trail(req.user.id, 'observation_reopened', 'observation', o.id);
  flash(req, 'success', `Observation ${o.ref_no} reopened.`);
  res.redirect(`/observations/${o.id}`);
});

module.exports = router;
