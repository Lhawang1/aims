'use strict';
/** Audit Plan: the risk register by process (Figma "Audit Plan" / "Manage Audit Plan"). */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const router = require('express').Router();
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const excel = require('../excel');
const docx = require('../docx');
const { flash, requireRole, notFound } = require('../middleware');

const staff = requireRole('AUDIT_HEAD', 'AUDITOR');
const viewers = requireRole('AUDIT_HEAD', 'AUDITOR', 'PLANT_HEAD');
const QUARTER_ORDER = ['Q1', 'Q2', 'Q3', 'Q4'];

/** Plant -> quarter for a plan row (Word plans carry one per plant; Excel rows one plant + schedule). */
function schedulesOf(p) {
  if (p.schedules && Object.keys(p.schedules).length) return p.schedules;
  if (p.schedule) return { [p.plant_id ? lib.unitCode(p.plant_id) : 'All']: p.schedule };
  return {};
}

function page(req, res, result) {
  const years = [...new Set([lib.fyOf(new Date()), ...db.audit_plans.all().map((p) => p.fy), ...db.plan_documents.all().map((d) => d.fy)])].sort((a, b) => b - a);
  // No year picked: open on the year of the latest uploaded plan (e.g. next year's plan uploaded in December),
  // else the current year, so an uploaded plan never seems to vanish when the page is reopened.
  const latestUpload = db.plan_documents.all().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0];
  const fy = years.includes(Number(req.query.fy)) ? Number(req.query.fy) : (result?.fy || latestUpload?.fy || lib.fyOf(new Date()));
  const plans = db.audit_plans.find((p) => p.fy === fy).sort((a, b) => (a.seq || 1e6) - (b.seq || 1e6)
    || String(a.process_no || '').localeCompare(String(b.process_no || ''), undefined, { numeric: true }) || a.id - b.id);
  const docs = db.plan_documents.find((d) => d.fy === fy).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
  // No file for this year: offer the newest file of any year, so the uploaded plan can always be opened.
  const latestDoc = docs[0] || db.plan_documents.all().sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))[0] || null;
  // Plant columns in the order of the latest Word plan, then any others.
  const order = docs.find((d) => d.plants?.length)?.plants || [];
  const seen = new Set(plans.flatMap((p) => Object.keys(schedulesOf(p))));
  const plantCols = [...order.filter((c) => seen.has(c)), ...[...seen].filter((c) => !order.includes(c)).sort()];
  const uniq = (k) => [...new Set(plans.map((p) => p[k]).filter(Boolean))].sort();
  // One table line per process and plant, each with its own schedule (as in the old system).
  const lines = plans.flatMap((p) => {
    const s = schedulesOf(p);
    const codes = plantCols.filter((c) => s[c]);
    return codes.length ? codes.map((plant) => ({ p, plant, schedule: s[plant] })) : [{ p, plant: '', schedule: '' }];
  });
  res.render('plans/index', {
    title: req.user.role === 'AUDIT_HEAD' ? 'Manage Audit Plan' : 'Audit Plan',
    plans, lines, fy, years, docs, latestDoc, plantCols, schedulesOf, QUARTER_ORDER,
    l1s: uniq('l1_process'), l2s: uniq('l2_process'), owners: uniq('process_owner'), result,
  });
}

// Plant Heads may view the plan (read-only); upload and template stay with audit staff.
router.get('/', viewers, (req, res) => page(req, res, null));

/** A complete Word plan (Annexure I layout) that passes every upload check: a model to copy. */
router.get('/sample-word', staff, (req, res) => {
  res.download(path.join(__dirname, '..', '..', 'assets', 'Sample_Annual_Internal_Audit_Plan.docx'), 'Sample_Annual_Internal_Audit_Plan.docx');
});

router.get('/template', staff, async (req, res) => {
  const buf = await excel.template('auditPlan');
  res.attachment(excel.TEMPLATES.auditPlan.name).type('xlsx').send(Buffer.from(buf));
});

/** Keep the uploaded file so it can be viewed and downloaded later. */
function saveDocument(req, fy, extra) {
  const ext = path.extname(req.file.originalname).toLowerCase();
  const stored = crypto.randomBytes(16).toString('hex') + ext;
  fs.writeFileSync(files.storedPath(stored), req.file.buffer);
  return db.plan_documents.insert({ fy, kind: ext === '.docx' ? 'Word' : 'Excel', original_name: req.file.originalname, stored_name: stored,
    size: req.file.size, uploaded_by: req.user.id, uploaded_at: now(), ...extra });
}

const referenced = (planId) => db.notifications.count((n) => Number(n.audit_plan_id) === planId) > 0;

/** Word plan (Annexure I): every auditable area becomes a plan row with its schedule per plant.
 *  All or nothing: if any column or cell is missing or wrong, the file is rejected and nothing is imported. */
async function uploadDocx(req, res) {
  const parsed = await docx.read(req.file.buffer);
  const fail = (msg) => page(req, res, { file: req.file, inserted: 0, errors: [{ row: '-', errors: [msg] }], rejected: true });
  if (parsed.error) return fail(parsed.error);
  const plan = docx.parseAuditPlan(parsed.blocks);
  if (plan.error) return fail(plan.error);
  if (plan.errors.length) {
    return page(req, res, { file: req.file, inserted: 0, rejected: true, errors: plan.errors.map((m) => ({ row: '-', errors: [m] })) });
  }
  const fy = lib.parseFy(req.body.fy) || plan.fy;
  if (!fy) return fail('The financial year was not found in the document title (e.g. "Annual Internal Audit Plan 2027"). Pick the Financial Year in the upload form.');

  const existing = db.audit_plans.find((p) => p.fy === fy);
  if (existing.length && req.body.replace !== '1') {
    return fail(`FY ${lib.fyLabel(fy)} already has an audit plan (${existing.length} rows). Tick "Replace the existing plan for this year" to update it from this file.`);
  }
  const key = (p) => `${docx.norm(p.l1_process)}|${docx.norm(p.l2_process)}`;
  const byKey = new Map(existing.map((p) => [key(p), p]));
  const doc = saveDocument(req, fy, { plants: plan.plants, rows: plan.rows.length, warnings: plan.warnings });
  const batch = `PLAN-${Date.now()}`;
  let inserted = 0, updated = 0, removed = 0, kept = 0;
  const touched = new Set();
  for (const r of plan.rows) {
    const proc = r.process_no ? lib.processByNo(r.process_no)
      : db.processes.findOne((p) => docx.norm(p.l2_process) === docx.norm(r.l2_process) && docx.norm(p.l1_process) === docx.norm(r.l1_process));
    const prev = byKey.get(key(r)) || {};
    // Every field is required in the file (see docx.parseAuditPlan); only Process No and Key Risk may come from elsewhere.
    const row = { ...r, fy, process_no: proc?.process_no || r.process_no || prev.process_no || '', key_risk: r.key_risk || prev.key_risk || null,
      plant_id: null, schedule: null, source: 'Word', document_id: doc.id, upload_batch: batch };
    const old = byKey.get(key(r));
    if (old) { db.audit_plans.update(old.id, { ...row, updated_at: now() }); touched.add(old.id); updated++; }
    else { db.audit_plans.insert({ ...row, created_by: req.user.id, created_at: now() }); inserted++; }
  }
  for (const p of existing) {
    if (touched.has(p.id)) continue;
    if (referenced(p.id)) { kept++; continue; } // an Engagement Notification points at it
    db.audit_plans.remove(p.id); removed++;
  }
  lib.trail(req.user.id, 'audit_plan_uploaded', 'audit_plan', null, { batch, file: req.file.originalname, kind: 'Word', inserted, updated, removed });
  const notes = [...plan.warnings];
  if (updated || removed) notes.unshift(`${updated} existing rows updated, ${removed} rows no longer in the plan removed${kept ? `, ${kept} kept because an Engagement Notification uses them` : ''}.`);
  page(req, res, { file: req.file, inserted: inserted + updated, errors: [], notes, fy, doc });
}

router.post('/upload', requireRole('AUDIT_HEAD'), files.planFile, async (req, res) => {
  if (req.uploadError) { flash(req, 'error', req.uploadError); return res.redirect('/plans'); }
  if (!req.file) { flash(req, 'error', 'Choose the audit plan file (Word .docx or Excel .xlsx) to upload.'); return res.redirect('/plans'); }
  if (path.extname(req.file.originalname).toLowerCase() === '.docx') return uploadDocx(req, res);
  const parsed = await excel.parse(req.file.buffer, 'auditPlan');
  if (parsed.error) return page(req, res, { file: req.file, inserted: 0, errors: [{ row: '-', errors: [parsed.error] }], rejected: true });
  if (!parsed.rows.length) return page(req, res, { file: req.file, inserted: 0, errors: [{ row: '-', errors: ['The sheet has headers but no data rows.'] }], rejected: true });

  const defaultFy = lib.fyOf(new Date());
  const existing = new Set(db.audit_plans.all().map((p) => `${p.fy}|${p.process_no.toLowerCase()}`));
  const seen = new Map();
  const errors = [];
  const good = [];
  const title = (v) => v.charAt(0) + v.slice(1).toLowerCase(); // HIGH -> High
  const plantByKey = (v) => { const k = v.toLowerCase(); return lib.plants(false).find((p) => p.name.toLowerCase() === k || String(p.code || '').toLowerCase() === k) || null; };
  for (const r of parsed.rows) {
    const e = [];
    const v = (c) => String(r[c] ?? '').trim();
    // Every column is required (the numbers and lists are checked again below).
    const blank = excel.TEMPLATES.auditPlan.columns.filter((c) => !v(c) && !r._warn?.[c]);
    if (blank.length) e.push(`${blank.join(', ')} ${blank.length > 1 ? 'are' : 'is'} empty`);

    // Financial Year: a year (2026) or 2026-27; words get a number-format message.
    let fy = defaultFy;
    if (v('Financial Year')) {
      fy = lib.parseFy(v('Financial Year'));
      if (!fy) e.push(/\d/.test(v('Financial Year'))
        ? `Financial Year "${v('Financial Year')}" is not a valid year; use e.g. 2026 or 2026-27`
        : `Financial Year must be a number such as 2026 or 2026-27, but "${v('Financial Year')}" contains letters (number format)`);
    }

    // Process No: must be in Process No Mapping, or the row must give L1 / L2 Process itself.
    const no = v('Process No');
    const proc = no ? lib.processByNo(no) : null;
    if (r._warn['Process No']) e.push(r._warn['Process No']);
    else if (!no) { /* reported as empty above */ }
    else if (!proc && (!v('L1 Process') || !v('L2 Process'))) e.push(`Process No "${no}" is not in Process No Mapping, so L1 Process and L2 Process must be filled in (missing: ${['L1 Process', 'L2 Process'].filter((c) => !v(c)).join(', ')})`);
    if (no && fy) {
      const key = `${fy}|${no.toLowerCase()}`;
      if (seen.has(key)) e.push(`Process No "${no}" is duplicated for ${lib.fyLabel(fy)} (also row ${seen.get(key)})`);
      else if (existing.has(key)) e.push(`Process No "${no}" is already in the ${lib.fyLabel(fy)} audit plan`);
      if (!seen.has(key)) seen.set(key, r._row);
    }

    // L / I / W: number fields.
    const lErr = lib.numberError(v('L'), 'L (Likelihood)', { min: 1, max: 5, required: false });
    const iErr = lib.numberError(v('I'), 'I (Impact)', { min: 1, max: 5, required: false });
    const wErr = lib.numberError(v('W'), 'W (Weight)', { min: 1, max: 25, required: false });
    [lErr, iErr, wErr].filter(Boolean).forEach((m) => e.push(m.replace(/\.$/, '')));
    const L = v('L') && !lErr ? Number(v('L')) : null;
    const I = v('I') && !iErr ? Number(v('I')) : null;
    if (!lErr && !iErr && (v('L') === '') !== (v('I') === '')) e.push(`${v('L') ? 'I (Impact)' : 'L (Likelihood)'} is required when ${v('L') ? 'L (Likelihood)' : 'I (Impact)'} is given`);
    const w = L && I ? lib.weightOf(L, I) : { weight: null, risk: null };
    if (w.weight && v('W') && !wErr && Number(v('W')) !== w.weight) e.push(`W (Weight) is ${v('W')} but L x I = ${L} x ${I} = ${w.weight}`);

    // Risk Rating: HIGH / MEDIUM / LOW; needed when L and I are blank.
    let risk = w.risk;
    const rr = v('Risk Rating').toUpperCase();
    if (rr && !excel.RISK_RATINGS.includes(rr)) e.push(`Risk Rating "${v('Risk Rating')}" must be HIGH, MEDIUM or LOW`);
    else if (rr && risk && title(rr) !== risk) e.push(`Risk Rating is ${rr} but L x I = ${w.weight} gives ${risk.toUpperCase()} (Low 1-6, Medium 8-12, High 15-25)`);
    else if (rr) risk = title(rr);
    if (!risk && !v('L') && !v('I') && !rr) e.push('Enter L and I (numbers 1 to 5) or a Risk Rating (HIGH, MEDIUM or LOW)');

    const cat = excel.RISK_CATEGORIES.find((c) => c.toLowerCase() === v('Risk Category').toLowerCase()) || null;
    if (v('Risk Category') && !cat) e.push(`Risk Category "${v('Risk Category')}" must be one of ${excel.RISK_CATEGORIES.join(', ')}`);
    const plant = v('Plant') ? plantByKey(v('Plant')) : null;
    if (v('Plant') && !plant) e.push(`Plant "${v('Plant')}" was not found in DGPC Structure (use a plant code such as CO, CHP, THP)`);
    const schedule = v('Schedule').toUpperCase() || null;
    if (schedule && !excel.SCHEDULES.includes(schedule)) e.push(`Schedule "${v('Schedule')}" must be Q1, Q2, Q3 or Q4`);

    if (e.length) errors.push({ row: r._row, errors: e });
    else good.push({ r, v, proc, fy, L, I, w, risk, cat, plant, schedule });
  }
  // All or nothing: one bad row rejects the file, so a plan is never half imported.
  if (errors.length) return page(req, res, { file: req.file, inserted: 0, errors, rejected: true });
  const batch = `PLAN-${Date.now()}`;
  const doc = good.length ? saveDocument(req, good[0].fy, { rows: good.length }) : null;
  for (const { v, proc, fy, L, I, w, risk, cat, plant, schedule } of good) {
    db.audit_plans.insert({ fy, process_no: proc?.process_no || v('Process No'),
      l1_process: proc?.l1_process || v('L1 Process'), l2_process: proc?.l2_process || v('L2 Process'), business_unit: proc?.business_unit || v('Business Unit') || null,
      process_description: v('Process Description') || null, process_owner: v('Process Owner') || null,
      likelihood: L, impact: I, weight: w.weight, risk, risk_category: cat, plant_id: plant?.id || null, schedule,
      source: 'Excel', document_id: doc?.id || null, upload_batch: batch, created_by: req.user.id, created_at: now() });
  }
  lib.trail(req.user.id, 'audit_plan_uploaded', 'audit_plan', null, { batch, file: req.file.originalname, inserted: good.length, errors: errors.length });
  page(req, res, { file: req.file, inserted: good.length, errors, fy: good[0]?.fy, doc });
});

// ---------- the uploaded plan file: view in the browser, or download ----------
router.get('/documents/:id', viewers, async (req, res) => {
  const d = db.plan_documents.get(Number(req.params.id));
  if (!d || !fs.existsSync(files.storedPath(d.stored_name))) return notFound(res);
  const buf = fs.readFileSync(files.storedPath(d.stored_name));
  let html = '';
  if (d.kind === 'Word') {
    const parsed = await docx.read(buf);
    html = parsed.error ? `<p class="err-text">${parsed.error}</p>` : docx.toHtml(parsed.blocks);
  } else {
    html = await excel.toHtml(buf);
  }
  const others = db.plan_documents.find((x) => x.fy === d.fy && x.id !== d.id).sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
  const embed = req.query.embed === '1';
  // Shown inside the Audit Plan page's viewer: allow framing by this site only.
  if (embed) res.set({ 'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; frame-ancestors 'self'" });
  res.render('plans/document', { title: d.original_name, d, html, others, embed: embed });
});

router.get('/documents/:id/download', viewers, (req, res) => {
  const d = db.plan_documents.get(Number(req.params.id));
  if (!d || !fs.existsSync(files.storedPath(d.stored_name))) return notFound(res);
  res.download(files.storedPath(d.stored_name), d.original_name);
});

module.exports = router;
