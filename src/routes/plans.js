'use strict';
/** Audit Plan: the risk register by process (Figma "Audit Plan" / "Manage Audit Plan"). */
const router = require('express').Router();
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const excel = require('../excel');
const { flash, requireRole } = require('../middleware');

const staff = requireRole('AUDIT_HEAD', 'AUDITOR');

function page(req, res, result) {
  const years = [...new Set([lib.fyOf(new Date()), ...db.audit_plans.all().map((p) => p.fy)])].sort((a, b) => b - a);
  const fy = years.includes(Number(req.query.fy)) ? Number(req.query.fy) : (result?.fy || lib.fyOf(new Date()));
  const plans = db.audit_plans.find((p) => p.fy === fy).sort((a, b) => a.process_no.localeCompare(b.process_no, undefined, { numeric: true }));
  const uniq = (k) => [...new Set(plans.map((p) => p[k]).filter(Boolean))].sort();
  res.render('plans/index', {
    title: req.user.role === 'AUDIT_HEAD' ? 'Manage Audit Plan' : 'Audit Plan',
    plans, fy, years, l1s: uniq('l1_process'), l2s: uniq('l2_process'), owners: uniq('process_owner'), result,
  });
}

// Plant Heads may view the plan (read-only); upload and template stay with audit staff.
router.get('/', requireRole('AUDIT_HEAD', 'AUDITOR', 'PLANT_HEAD'), (req, res) => page(req, res, null));

router.get('/template', staff, async (req, res) => {
  const buf = await excel.template('auditPlan');
  res.attachment(excel.TEMPLATES.auditPlan.name).type('xlsx').send(Buffer.from(buf));
});

router.post('/upload', requireRole('AUDIT_HEAD'), files.excel, async (req, res) => {
  if (req.uploadError) { flash(req, 'error', req.uploadError); return res.redirect('/plans'); }
  if (!req.file) { flash(req, 'error', 'Choose an Excel file (.xlsx) to upload.'); return res.redirect('/plans'); }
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
    else if (!no) e.push('Process No is required');
    else if (!proc && (!v('L1 Process') || !v('L2 Process'))) e.push(`Process No "${no}" is not in Process No Mapping, so L1 Process and L2 Process must be filled in (missing: ${['L1 Process', 'L2 Process'].filter((c) => !v(c)).join(', ')})`);
    if (no && fy) {
      const key = `${fy}|${no.toLowerCase()}`;
      if (seen.has(key)) e.push(`Process No "${no}" is duplicated for ${lib.fyLabel(fy)} (also row ${seen.get(key)})`);
      else if (existing.has(key)) e.push(`Process No "${no}" is already in the ${lib.fyLabel(fy)} audit plan`);
      if (!seen.has(key)) seen.set(key, r._row);
    }
    if (!v('Key Risk To Process')) e.push('Key Risk To Process is required');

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
  const batch = `PLAN-${Date.now()}`;
  for (const { v, proc, fy, L, I, w, risk, cat, plant, schedule } of good) {
    db.audit_plans.insert({ fy, process_no: proc?.process_no || v('Process No'),
      l1_process: proc?.l1_process || v('L1 Process'), l2_process: proc?.l2_process || v('L2 Process'), business_unit: proc?.business_unit || v('Business Unit') || null,
      process_description: v('Process Description') || null, key_risk: v('Key Risk To Process'), process_owner: v('Process Owner') || null,
      likelihood: L, impact: I, weight: w.weight, risk, risk_category: cat, plant_id: plant?.id || null, schedule,
      upload_batch: batch, created_by: req.user.id, created_at: now() });
  }
  lib.trail(req.user.id, 'audit_plan_uploaded', 'audit_plan', null, { batch, file: req.file.originalname, inserted: good.length, errors: errors.length });
  page(req, res, { file: req.file, inserted: good.length, errors, fy: good[0]?.fy });
});

module.exports = router;
