'use strict';
/** PAC Creation (Figma "PAC Dashboard", "Create PAC", "Review PAC"). */
const router = require('express').Router();
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const mailer = require('../mailer');
const access = require('../access');
const exporter = require('../exporter');
const reports = require('../reports');
const fs = require('fs');
const path = require('path');
const { flash, requireRole, forbidden, notFound, engagement, sentEngagements } = require('../middleware');

const staff = requireRole('AUDIT_HEAD', 'AUDITOR');
const S = lib.rich.sanitize;

const visible = (u, p) => !p.archived && (p.status !== 'Draft' || p.created_by === u.id);
const notificationOf = (p) => (p.notification_id ? db.notifications.get(p.notification_id) : null);

function rows(u, archived = false) {
  const ok = archived ? (p) => p.archived && (p.status !== 'Draft' || p.created_by === u.id) : (p) => visible(u, p);
  return db.pacs.find(ok).sort((a, b) => b.id - a.id);
}

function dashboard(req, res, extra = {}) {
  const eng = engagement(req, res, sentEngagements());
  const archived = req.query.archived === '1';
  res.render('pacs/index', {
    title: archived ? 'PAC Archive' : 'PAC Dashboard', archived, archivedCount: rows(req.user, true).length,
    list: rows(req.user, archived).filter((p) => !eng || p.notification_id === eng), notificationOf, attachmentsOf: (id) => files.attachmentsOf('pac', id),
    generated: db.reports.find((r) => r.kind === 'PAC Draft').sort((a, b) => b.id - a.id).slice(0, 8),
    created: req.query.report ? db.reports.get(req.query.report) : null,
    form: extra.form || {}, errors: extra.errors || {}, warning: extra.warning || null, open: extra.open || null,
  });
}
router.get('/', staff, (req, res) => dashboard(req, res));

// ---- Generate PAC Sequence: arrange an audit's PACs by priority (waterfall, 1 = highest) ----
function sequenceAudits() {
  const ids = new Set(db.pacs.find((p) => !p.archived && p.status !== 'Draft' && p.notification_id).map((p) => p.notification_id));
  return db.notifications.find((n) => ids.has(n.id)).sort((a, b) => b.id - a.id);
}
const sequencePacs = (nid) => db.pacs.find((p) => !p.archived && p.status !== 'Draft' && p.notification_id === nid).sort(lib.pacOrder);

router.get('/sequence', staff, (req, res) => {
  const audits = sequenceAudits();
  const nid = engagement(req, res, audits, { required: true });
  const n = audits.find((x) => x.id === nid) || null;
  res.render('pacs/sequence', {
    title: 'Generate PAC Sequence', audits, n, list: n ? sequencePacs(n.id).map((p) => ({ ...p, a: lib.analysisOf(p.id) || {}, label: lib.pacStatusLabel(p) })) : [],
    auditLabel: (x) => `${lib.engagementLabel(x)} · ${lib.unitName(x.plant_id)}`,
  });
});

router.post('/sequence', staff, (req, res) => {
  const nid = Number(req.body.n);
  const pacs = sequencePacs(nid);
  const order = lib.asArray(req.body.order).map(Number);
  const known = new Set(pacs.map((p) => p.id));
  if (!pacs.length || order.length !== pacs.length || new Set(order).size !== order.length || order.some((id) => !known.has(id))) {
    flash(req, 'error', 'The PAC list changed while you were arranging it. Reload the page and try again.');
    return res.redirect(`/pacs/sequence?eng=${nid}`);
  }
  order.forEach((id, i) => db.pacs.update(id, { sequence: i + 1, sequenced_by: req.user.id, sequenced_at: now() }));
  lib.trail(req.user.id, 'pac_sequence_saved', 'notification', nid, { order: order.map((id) => db.pacs.get(id)?.pac_no) });
  flash(req, 'success', `PAC sequence saved: ${order.length} PAC(s) in priority order.`);
  res.redirect(`/pacs/sequence?eng=${nid}`);
});

// ---- Draft PAC report: the PACs of one plant raised in a date range, as one PDF saved to the DMS ----
// Draft PAC reports are no longer generated here: the draft report is emailed from PAC Analysis (Send Draft),
// and Draft / Final reports are made in Result and Conclusion. Old files stay downloadable.
router.get('/reports/:id/download', staff, (req, res) => {
  const r = db.reports.get(req.params.id);
  if (!r || r.kind !== 'PAC Draft' || !fs.existsSync(r.file_path)) return notFound(res, 'The report file is missing from the DMS folder.');
  res.download(r.file_path, r.file_name);
});

// ---- export (all visible rows via GET, selected rows via POST) ----
const EXPORT_COLS = [
  { label: 'PAC ID', value: (p) => p.pac_no || `Draft #${p.id}` },
  { label: 'Observation Title', value: (p) => p.title, width: 2.5 },
  { label: 'Plant', value: (p) => lib.unitName(p.plant_id), width: 1.4 },
  { label: 'Start Date', value: (p) => lib.isoDate(notificationOf(p)?.start_date) },
  { label: 'End Date', value: (p) => lib.isoDate(notificationOf(p)?.end_date) },
  { label: 'Status', value: (p) => p.status },
  { label: 'Disposition', value: (p) => p.disposition || '' },
  { label: 'Type of Findings', value: (p) => p.finding_type || '', width: 1.3 },
  { label: 'Risk', value: (p) => p.risk_rating || '' },
  { label: 'Condition', value: (p) => lib.rich.toText(p.condition_text), width: 3 },
];
async function doExport(req, res, ids) {
  const format = req.query.format === 'pdf' || req.body?.format === 'pdf' ? 'pdf' : 'xlsx';
  let list = rows(req.user);
  if (ids) list = list.filter((p) => ids.includes(p.id));
  lib.trail(req.user.id, 'pac_export', 'pac', null, { format, count: list.length });
  await exporter.send(res, format, 'PAC Dashboard', EXPORT_COLS, list);
}
router.get('/export', staff, (req, res) => doExport(req, res, null));

// ---- selection bar actions ----
router.post('/bulk', staff, async (req, res) => {
  const ids = lib.asArray(req.body.ids).map(Number);
  const back0 = req.body.archived === '1' ? '/pacs?archived=1' : '/pacs';
  if (!ids.length) { flash(req, 'error', 'Select at least one PAC first (tick the boxes in the table), then choose the action.'); return res.redirect(back0); }
  // A selection-bar button sends "action"; the Action dialog sends "action_pick".
  const action = String(req.body.action || req.body.action_pick || '');
  if (!action) { flash(req, 'error', 'Choose an action.'); return res.redirect(back0); }
  if (action === 'export-xlsx' || action === 'export-pdf') { req.body.format = action === 'export-pdf' ? 'pdf' : 'xlsx'; return doExport(req, res, ids); }
  const back = req.body.archived === '1' ? '/pacs?archived=1' : '/pacs';
  if (action === 'edit') {
    if (ids.length !== 1) { flash(req, 'error', 'Select exactly one PAC to edit its data.'); return res.redirect(back); }
    const p = db.pacs.get(ids[0]);
    if (p?.archived) { flash(req, 'error', `${p.pac_no} is in the archive. Bring it back from the archive before editing.`); return res.redirect(back); }
    return res.redirect(`/pacs/${ids[0]}`);
  }
  if (action === 'archive' || action === 'restore') {
    let n = 0, skip = 0;
    for (const id of ids) {
      const p = db.pacs.get(id);
      if (!p || Boolean(p.archived) === (action === 'archive')) continue;
      // The Audit Head may archive any PAC; an auditor only the PACs they raised.
      if (req.user.role !== 'AUDIT_HEAD' && p.created_by !== req.user.id) { skip++; continue; }
      db.pacs.update(id, { archived: action === 'archive' ? 1 : 0, updated_at: now() });
      lib.trail(req.user.id, action === 'archive' ? 'pac_archived' : 'pac_restored', 'pac', id, { pac_no: p.pac_no });
      n++;
    }
    flash(req, n ? 'success' : 'error', `${n} PAC(s) ${action === 'archive' ? 'moved to the archive' : 'brought back from the archive'}.${skip ? ` ${skip} skipped: auditors can only archive PACs they raised.` : ''}`);
    return res.redirect(back);
  }
  let done = 0, skipped = 0;
  for (const id of ids) {
    const p = db.pacs.get(id);
    if (!p || !visible(req.user, p)) continue;
    const mineDraft = p.status === 'Draft' && p.created_by === req.user.id;
    if (action === 'issue') {
      const errs = mineDraft ? validate(p, true) : ['not a draft'];
      if (errs.length) { skipped++; continue; }
      issue(p, req.user); done++;
    } else if (action === 'delete') {
      if (!mineDraft) { skipped++; continue; }
      for (const a of files.attachmentsOf('pac', p.id)) { files.removeFile(a.stored_name); db.attachments.remove(a.id); }
      db.pacs.remove(p.id);
      lib.trail(req.user.id, 'pac_draft_deleted', 'pac', p.id, { pac_no: p.pac_no, title: p.title });
      done++;
    }
  }
  const verb = action === 'issue' ? 'issued to recipients' : 'deleted';
  flash(req, done ? 'success' : 'error', `${done} PAC(s) ${verb}.${skipped ? ` ${skipped} skipped: only your own drafts${action === 'issue' ? ' with every required field filled' : ''} can be ${verb.split(' ')[0]}.` : ''}`);
  res.redirect('/pacs');
});

// ---- form ----
function formData(b) {
  return {
    notification_id: Number(b.notification_id) || null,
    plant_id: Number(b.plant_id) || null,
    division_id: Number(b.division_id) || null,
    unit_id: Number(b.unit_id) || null,
    title: String(b.title || '').trim().slice(0, 200),
    recipient_user_id: Number(b.recipient_user_id) || null,
    risk_rating: lib.RISK3.includes(b.risk_rating) ? b.risk_rating : null,
    condition_text: S(b.condition_text),
    criteria_text: S(b.criteria_text),
    cause_text: S(b.cause_text),
    effect_text: S(b.effect_text),
    recommendation: S(b.recommendation),
  };
}
function headData(b) {
  return {
    discussed_with: String(b.discussed_with || '').trim() || null,
    discussed_date: b.discussed_date || null,
    client_response: lib.CLIENT_RESPONSES.includes(b.client_response) ? b.client_response : null,
    disposition: lib.DISPOSITIONS.includes(b.disposition) ? b.disposition : null,
    finding_type: lib.FINDING_TYPES.includes(b.finding_type) ? b.finding_type : null,
    final_report_finding: String(b.final_report_finding || '').trim() || null,
    disposition_comment: String(b.disposition_comment || '').trim() || null,
    other_category_comment: String(b.other_category_comment || '').trim() || null,
  };
}

/** Save as Draft needs Observation Head and Plant; Issue checks every required field. */
function validate(d, issuing) {
  const e = [];
  if (!d.title) e.push('Observation Head is required.');
  if (!d.plant_id) e.push('Plant is required.');
  if (d.notification_id) {
    const n = db.notifications.get(d.notification_id);
    if (!n || ['Draft', 'Cancelled'].includes(n.status)) e.push('Choose a sent engagement (Engagement Reference).');
    else if (d.plant_id && n.plant_id !== d.plant_id) e.push('Plant must match the plant of the audit notification.');
  }
  if (d.division_id && lib.plantOfUnit(d.division_id)?.id !== d.plant_id) e.push('The division does not belong to the selected plant.');
  if (d.unit_id && lib.unit(d.unit_id)?.parent_id !== d.division_id) e.push('The unit does not belong to the selected division.');
  if (issuing) {
    if (!d.notification_id) e.push('Engagement Reference is required.');
    if (!d.division_id) e.push('Division is required.');
    if (!d.unit_id) e.push('Unit is required.');
    if (!d.recipient_user_id) e.push('PAC Recipient is required.');
    if (lib.rich.isEmpty(d.condition_text)) e.push('Condition is required.');
  }
  return e;
}
function validateHead(h) {
  const e = [];
  if (!h.discussed_with) e.push('Discussed with Clients is required.');
  if (!h.discussed_date) e.push('Date is required.');
  if (!h.client_response) e.push('Client Response is required.');
  if (!h.disposition) e.push('Disposition is required.');
  if (!h.finding_type) e.push('Type of Finding is required.');
  if (h.finding_type === 'Other Report Category' && !h.other_category_comment) e.push('Other Report Category Comment is required when Other Report Category is selected.');
  return e;
}

function nextPacNo(plantId, fy) {
  const prefix = `${lib.unitCode(plantId)}/${lib.fyShort(fy)}/`;
  const max = db.pacs.find((p) => p.pac_no && p.pac_no.startsWith(prefix)).reduce((m, p) => Math.max(m, Number(p.pac_no.slice(prefix.length)) || 0), 0);
  return prefix + lib.pad3(max + 1);
}

function issue(p, user) {
  const updated = db.pacs.update(p.id, { status: 'Issued', issued_at: now(), updated_at: now() });
  lib.trail(user.id, 'pac_issued', 'pac', p.id);
  const recipient = lib.user(p.recipient_user_id);
  const to = [recipient?.email, ...lib.usersByRole('AUDIT_HEAD').map((h) => h.email)].filter(Boolean);
  mailer.queue({
    to, subject: `PAC ${p.pac_no}: ${p.title}`,
    text: `A Potential Audit Comment has been issued.\n\nPAC: ${p.pac_no}\nPlant: ${lib.unitName(p.plant_id)}\nObservation: ${p.title}\nRisk rating: ${p.risk_rating || '-'}\n\nCondition:\n${lib.rich.toText(p.condition_text)}\n\n${config.appUrl}/pacs/${p.id}`,
    relatedType: 'pac', relatedId: p.id, userId: user.id,
  });
  return updated;
}

function options() {
  const notifications = db.notifications.find((n) => !['Draft', 'Cancelled'].includes(n.status)).sort((a, b) => b.id - a.id);
  const divisions = db.org_units.find((u) => u.type === 'division' && u.active).map((d) => ({ ...d, plant: lib.plantOfUnit(d.id) })).sort((a, b) => a.name.localeCompare(b.name));
  const unitsList = db.org_units.find((u) => u.type === 'unit' && u.active).sort((a, b) => a.name.localeCompare(b.name));
  const users = lib.activeUsers();
  return { notifications, divisions, unitsList, users };
}

function render(res, req, p, errors = [], headErrors = []) {
  const u = req.user;
  const isHead = u.role === 'AUDIT_HEAD';
  const detailsEditable = !p.id || (p.status === 'Draft' && p.created_by === u.id);
  const headEditable = isHead && p.status === 'Issued';
  res.render('pacs/form', {
    title: !p.id ? 'Create PAC' : headEditable ? 'Review PAC' : `PAC ${p.pac_no || ''}`,
    p, errors, headErrors, detailsEditable, headEditable, isHead,
    notification: notificationOf(p), attachments: p.id ? files.attachmentsOf('pac', p.id) : [],
    creator: lib.user(p.created_by || u.id), observation: p.id ? lib.observationOfPac(p.id) : null,
    ...options(),
  });
}

router.get('/new', staff, (req, res) => {
  // New PACs start in the engagement picked in the Engagement Reference selector, if any.
  const n = db.notifications.get(req.query.notification || req.session.eng || 0) || null;
  render(res, req, { status: 'Draft', notification_id: n?.id || null, plant_id: n?.plant_id || null });
});

async function saveDetails(req, res, existing) {
  const d = formData(req.body);
  const issuing = req.body.action === 'issue';
  const errors = validate(d, issuing);
  if (req.uploadError) errors.push(req.uploadError);
  if (errors.length) {
    (req.files || []).forEach((f) => files.removeFile(f.filename));
    if (req.files?.length) errors.push('Attached files were not saved because of the errors above. Please attach them again.');
    return render(res, req, { ...(existing || { status: 'Draft' }), ...d }, errors);
  }
  const n = d.notification_id ? db.notifications.get(d.notification_id) : null;
  const fy = n ? n.fy : lib.fyOf(new Date());
  let p;
  if (existing) {
    const patch = { ...d, updated_at: now() };
    if (!existing.pac_no || existing.plant_id !== d.plant_id || existing.fy !== fy) Object.assign(patch, { pac_no: nextPacNo(d.plant_id, fy), fy });
    p = db.pacs.update(existing.id, patch);
    lib.trail(req.user.id, 'pac_updated', 'pac', p.id);
  } else {
    p = db.pacs.insert({ ...d, fy, pac_no: nextPacNo(d.plant_id, fy), status: 'Draft', archived: 0,
      discussed_with: null, discussed_date: null, client_response: null, disposition: null, finding_type: null,
      final_report_finding: null, disposition_comment: null, other_category_comment: null, disposition_by: null, disposition_at: null,
      created_by: req.user.id, created_at: now(), updated_at: now(), issued_at: null });
    lib.trail(req.user.id, 'pac_created', 'pac', p.id, { pac_no: p.pac_no });
  }
  files.saveAttachments('pac', p.id, req.files, req.user.id);
  if (issuing) {
    issue(p, req.user);
    // The notification moves to In Progress automatically once it has PACs.
    flash(req, 'success', `PAC ${p.pac_no} issued to ${lib.user(p.recipient_user_id)?.name} and the Internal Auditor Head.`);
    return res.redirect('/pacs');
  }
  flash(req, 'success', `PAC ${p.pac_no} saved as draft. Only you can see it until it is issued.`);
  res.redirect(`/pacs/${p.id}`);
}

router.post('/', staff, files.evidence, (req, res) => saveDetails(req, res, null));

router.get('/:id', (req, res) => {
  const p = db.pacs.get(req.params.id);
  if (!p || p.archived) return notFound(res);
  if (!access.canViewPac(req.user, p)) return forbidden(res);
  if (!access.isStaff(req.user) && ['Analysis', 'Observation'].includes(p.status) && access.isPlantHeadFor(req.user, p.plant_id)) return res.redirect(`/analysis/${p.id}`);
  render(res, req, p);
});

router.post('/:id', staff, files.evidence, (req, res) => {
  const p = db.pacs.get(req.params.id);
  if (!p || p.archived) return notFound(res);
  if (!(p.status === 'Draft' && p.created_by === req.user.id)) { (req.files || []).forEach((f) => files.removeFile(f.filename)); return forbidden(res, 'Only the author can edit a PAC, and only while it is a draft.'); }
  saveDetails(req, res, p);
});

/** Auditor Head section: Save As Draft keeps the review open; Submit applies the disposition. */
router.post('/:id/review', requireRole('AUDIT_HEAD'), (req, res) => {
  const p = db.pacs.get(req.params.id);
  if (!p || p.archived) return notFound(res);
  if (p.status !== 'Issued') { flash(req, 'error', 'Only issued PACs can be reviewed.'); return res.redirect(`/pacs/${p.id}`); }
  const h = headData(req.body);
  if (req.body.action !== 'submit') {
    db.pacs.update(p.id, { ...h, updated_at: now() });
    lib.trail(req.user.id, 'pac_review_saved', 'pac', p.id, h);
    flash(req, 'success', 'Review saved. Submit it when the disposition is final.');
    return res.redirect(`/pacs/${p.id}`);
  }
  const errs = validateHead(h);
  if (errs.length) return render(res, req, { ...p, ...h }, [], errs);
  const patch = { ...h, disposition_by: req.user.id, disposition_at: now(), updated_at: now() };
  if (h.disposition === 'Report') {
    patch.status = 'Analysis';
    if (!lib.analysisOf(p.id)) {
      db.pac_analysis.insert({ pac_id: p.id, root_cause_type: null, cause: p.cause_text, implication: null, recommendation: p.recommendation,
        likelihood: null, impact: null, risk: null, plant_head_comment: null, direct_user_id: null, direct_comment: null,
        supervisory_user_id: null, supervisory_comment: null, plant_head_user_id: lib.plantHeadOf(p.plant_id)?.id || null,
        updated_by: null, updated_at: now(), sent_by: null, sent_at: null });
    }
  } else patch.status = 'Closed';
  db.pacs.update(p.id, patch);
  lib.trail(req.user.id, 'pac_disposition', 'pac', p.id, h);
  if (h.disposition === 'Report') {
    const ph = lib.plantHeadOf(p.plant_id);
    if (ph) mailer.queue({ to: ph.email, subject: `PAC ${p.pac_no}: analysis needed`, text: `PAC ${p.pac_no} "${p.title}" was marked Report by the Internal Auditor Head and is waiting for your risk analysis and accountability.\n\n${config.appUrl}/analysis/${p.id}`, relatedType: 'pac', relatedId: p.id, userId: req.user.id });
    flash(req, 'success', `PAC ${p.pac_no} sent to PAC Analysis.`);
    return res.redirect(`/analysis/${p.id}`);
  }
  flash(req, 'success', `PAC ${p.pac_no} closed as ${h.disposition}.`);
  res.redirect('/pacs');
});

module.exports = router;
