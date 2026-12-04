'use strict';
/** External Audit (Figma "External Audit Dashboard", "External Audit Creation Form", Action and Report Generation modals). */
const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const mailer = require('../mailer');
const reports = require('../reports');
const access = require('../access');
const { flash, requireRole, forbidden, notFound } = require('../middleware');

const staff = requireRole('AUDIT_HEAD', 'AUDITOR');
const STATUS_PILL = { 'Para Stands': 'b-bad', Pending: 'b-warn', 'Para Dropped': 'b-ok' };
const EDIT_COLUMNS = {
  plant_id: { label: 'Plant', values: () => [{ value: 'ALL', label: lib.ALL_PLANTS_LABEL }, ...lib.plants().map((p) => ({ value: p.id, label: p.code || p.name }))] },
  auditing_org: { label: 'Auditing Organization', values: () => lib.AUDITING_ORGS.map((v) => ({ value: v, label: v })) },
  year: { label: 'Year', values: () => { const y = new Date().getFullYear(); return [y + 1, y, y - 1, y - 2, y - 3, y - 4].map((v) => ({ value: v, label: v })); } },
  status: { label: 'Status', values: () => lib.EXTERNAL_STATUSES.map((v) => ({ value: v, label: v })) },
};

function page(req, res, extra = {}) {
  const archived = req.query.archived === '1';
  const list = db.external_audits.find((e) => Boolean(e.archived) === archived).sort((a, b) => b.year - a.year || a.id - b.id);
  const fyNow = lib.fyOf(new Date());
  res.render('external/index', {
    title: archived ? 'External Audit Archive' : 'External Audit Observations Dashboard', list, archived, STATUS_PILL,
    columns: Object.fromEntries(Object.entries(EDIT_COLUMNS).map(([k, v]) => [k, { label: v.label, values: v.values() }])),
    years: [fyNow - 2, fyNow - 1, fyNow], fyNow, quarterNow: lib.quarterOfDate(new Date()),
    open: extra.open || null, fform: extra.fform || {}, ferrors: extra.ferrors || {},
    report: req.query.report ? db.reports.get(req.query.report) : null,
  });
}

router.get('/', staff, (req, res) => page(req, res));

router.post('/action', requireRole('AUDIT_HEAD', 'AUDITOR'), (req, res) => {
  const ids = lib.asArray(req.body.ids).map(Number);
  const back = req.body.archived === '1' ? '/external?archived=1' : '/external';
  if (!ids.length) { flash(req, 'error', 'Select at least one entry first.'); return res.redirect(back); }
  const { action, column } = req.body;
  let n = 0;
  if (action === 'edit') {
    const def = EDIT_COLUMNS[column];
    if (!def) { flash(req, 'error', 'Choose a column.'); return res.redirect(back); }
    const raw = req.body[`value_${column}`];
    if (!def.values().map((v) => String(v.value)).includes(String(raw))) { flash(req, 'error', `Choose a ${def.label}.`); return res.redirect(back); }
    const value = column === 'year' || (column === 'plant_id' && raw !== 'ALL') ? Number(raw) : raw;
    for (const id of ids) {
      const e = db.external_audits.get(id);
      if (!e) continue;
      const patch = column === 'plant_id' ? (value === 'ALL' ? { plant_id: null, all_plants: 1 } : { plant_id: value, all_plants: 0 }) : { [column]: value };
      db.external_audits.update(id, { ...patch, updated_at: now() });
      lib.trail(req.user.id, 'external_bulk_edit', 'external', id, { [column]: { from: column === 'plant_id' ? lib.extPlantCode(e) : e[column], to: value } });
      n++;
    }
    flash(req, 'success', `${def.label} updated on ${n} entr${n === 1 ? 'y' : 'ies'}.`);
  } else if (action === 'archive' || action === 'restore') {
    for (const id of ids) {
      if (!db.external_audits.get(id)) continue;
      db.external_audits.update(id, { archived: action === 'archive' ? 1 : 0, updated_at: now() });
      lib.trail(req.user.id, action === 'archive' ? 'external_archived' : 'external_restored', 'external', id);
      n++;
    }
    flash(req, 'success', `${n} entr${n === 1 ? 'y' : 'ies'} ${action === 'archive' ? 'moved to the archive' : 'restored'}.`);
  } else flash(req, 'error', 'Choose your action.');
  res.redirect(back);
});

// ---- follow-up report (FR-C2): fiscal quarters ----
router.post('/followup', staff, async (req, res) => {
  const fy = lib.parseFy(req.body.fy);
  const quarter = req.body.quarter;
  const ferrors = {};
  if (!fy) ferrors.fy = 'Choose the year.';
  if (!lib.QUARTERS.includes(quarter)) ferrors.quarter = 'Choose the quarter.';
  if (Object.keys(ferrors).length) return page(req, res, { open: 'followup', fform: req.body, ferrors });
  const { start, end } = lib.quarterRange(fy, quarter);
  const inQ = (d) => { const t = new Date(d); return t >= start && t < end; };
  const externals = db.external_audits.find((e) => !e.archived && (inQ(e.created_at) || (e.status !== 'Para Dropped' && new Date(e.created_at) < end)));
  const internals = db.observations.find((o) => {
    const d = new Date(o.created_at);
    if (d >= end) return false;
    return d >= start || o.status === 'Open' || (o.closed_at && new Date(o.closed_at) >= start);
  });
  const file = await reports.followupReport(fy, quarter, externals, internals);
  const rep = db.reports.insert({ kind: 'Follow-up', title: `Follow-up report ${lib.fyLabel(fy)} ${quarter}`,
    params_json: JSON.stringify({ fy, quarter, externals: externals.length, internals: internals.length }),
    file_path: file, file_name: path.basename(file), created_by: req.user.id, created_at: now() });
  const to = new Set(lib.usersByRole('AUDIT_HEAD').map((h) => h.email).filter(Boolean));
  const pids = new Set([...externals, ...internals].map((x) => x.plant_id).filter(Boolean));
  if (externals.some((e) => e.all_plants)) lib.plants().forEach((p) => pids.add(p.id)); // company-wide paras go to every Plant Head
  for (const pid of pids) { const ph = lib.plantHeadOf(pid); if (ph?.email) to.add(ph.email); }
  mailer.queue({
    to: [...to], subject: `Audit follow-up report ${lib.fyLabel(fy)} ${quarter}`,
    text: `Please find attached the audit follow-up report for ${lib.fyLabel(fy)} ${quarter} (${lib.QUARTER_MONTHS[quarter]}).\n\nExternal audit paras: ${externals.length}\nInternal audit observations: ${internals.length}\n\nHead, Internal Audit`,
    attachments: [{ filename: rep.file_name, path: file }], relatedType: 'report', relatedId: rep.id, userId: req.user.id,
  });
  lib.trail(req.user.id, 'followup_generated', 'report', rep.id, { fy, quarter });
  res.redirect(`/external?report=${rep.id}`);
});

router.get('/followup/:id/download', staff, (req, res) => {
  const r = db.reports.get(req.params.id);
  if (!r || !fs.existsSync(r.file_path)) return notFound(res);
  res.download(r.file_path, r.file_name);
});

// ---- create / edit ----
function formData(b) {
  return {
    observation: String(b.observation || '').trim(),
    para: String(b.para || '').trim(),
    plant_id: b.plant_id === 'ALL' ? null : Number(b.plant_id) || null,
    all_plants: b.plant_id === 'ALL' ? 1 : 0,
    auditing_org: lib.AUDITING_ORGS.includes(b.auditing_org) ? b.auditing_org : null,
    year: Number(b.year) || null,
    year_raw: b.year,
    start_date: b.start_date || null,
    end_date: b.end_date || null,
    auditor_comments: lib.rich.sanitize(b.auditor_comments),
    status: lib.EXTERNAL_STATUSES.includes(b.status) ? b.status : 'Para Stands',
    management_response: lib.rich.isEmpty(b.management_response) ? null : lib.rich.sanitize(b.management_response),
  };
}
function validate(d) {
  const e = {};
  if (!d.observation) e.observation = 'Observation(s) is required.';
  if (!d.para) e.para = 'Para is required.';
  if (!d.plant_id && !d.all_plants) e.plant_id = 'Plant is required.';
  if (!d.auditing_org) e.auditing_org = 'Auditing Organization is required.';
  const yearErr = lib.numberError(d.year_raw, 'Year', { min: 2000, max: 2100 });
  if (yearErr) e.year = yearErr;
  delete d.year_raw; // only used for the message; not stored
  if (d.start_date && d.end_date && d.end_date < d.start_date) e.end_date = 'End Date must be on or after Start Date.';
  return e;
}
function render(res, e, errors = {}) {
  res.render('external/form', { title: 'External Audit Creation Form', e, errors, attachments: e.id ? files.attachmentsOf('external', e.id) : [] });
}
function nextRef(year) {
  const prefix = `EA-${year}-`;
  const max = db.external_audits.find((x) => x.ref_no?.startsWith(prefix)).reduce((m, x) => Math.max(m, Number(x.ref_no.slice(prefix.length)) || 0), 0);
  return prefix + lib.pad3(max + 1);
}

router.get('/new', staff, (req, res) => render(res, { year: new Date().getFullYear(), status: 'Para Stands' }));

router.post('/', staff, files.evidence, (req, res) => {
  const d = formData(req.body);
  const errors = validate(d);
  if (req.uploadError) errors.files = req.uploadError;
  if (Object.keys(errors).length) { (req.files || []).forEach((f) => files.removeFile(f.filename)); return render(res, d, errors); }
  const e = db.external_audits.insert({ ...d, ref_no: nextRef(d.year), archived: 0, created_by: req.user.id, created_at: now(), updated_at: now() });
  files.saveAttachments('external', e.id, req.files, req.user.id);
  lib.trail(req.user.id, 'external_created', 'external', e.id);
  flash(req, 'success', `External audit entry ${e.ref_no} created.`);
  res.redirect('/external');
});

router.get('/:id', (req, res) => {
  const e = db.external_audits.get(req.params.id);
  if (!e) return notFound(res);
  if (!access.canViewExternal(req.user, e)) return forbidden(res);
  render(res, e);
});

router.post('/:id', staff, files.evidence, (req, res) => {
  const e = db.external_audits.get(req.params.id);
  if (!e) return notFound(res);
  if (e.archived) return forbidden(res, 'Restore this entry from the archive before editing it.');
  const d = formData(req.body);
  const errors = validate(d);
  if (req.uploadError) errors.files = req.uploadError;
  if (Object.keys(errors).length) { (req.files || []).forEach((f) => files.removeFile(f.filename)); return render(res, { ...e, ...d }, errors); }
  db.external_audits.update(e.id, { ...d, updated_at: now() });
  files.saveAttachments('external', e.id, req.files, req.user.id);
  lib.trail(req.user.id, 'external_updated', 'external', e.id);
  flash(req, 'success', `External audit entry ${e.ref_no} updated.`);
  res.redirect('/external');
});

module.exports = router;
