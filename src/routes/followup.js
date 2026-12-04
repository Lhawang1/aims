'use strict';
/**
 * Follow-Up & Review › Pending Observation Dashboard.
 * Every item still pending: external audit paras not dropped, and internal audit observations still open.
 * The Follow-up report is generated per Engagement Reference (or for all of them).
 */
const router = require('express').Router();
const fs = require('fs');
const path = require('path');
const { db, now } = require('../db');
const lib = require('../lib');
const mailer = require('../mailer');
const reports = require('../reports');
const { flash, requireRole, notFound, engagement, sentEngagements } = require('../middleware');

const staff = requireRole('AUDIT_HEAD', 'AUDITOR');
const DAY = 86400000;

const pendingExternals = () => db.external_audits.find((e) => !e.archived && e.status !== 'Para Dropped');
const pendingInternals = () => db.observations.find((o) => o.status === 'Open');

/**
 * What belongs to an engagement: its own internal observations (PACs raised under it), and the
 * external paras of the same plant (or DGPC-wide ones), since external paras carry no engagement reference.
 */
function scopeOf(n) {
  if (!n) return { externals: pendingExternals(), internals: pendingInternals() };
  return {
    externals: pendingExternals().filter((e) => e.all_plants || e.plant_id === n.plant_id),
    internals: pendingInternals().filter((o) => db.pacs.get(o.pac_id)?.notification_id === n.id),
  };
}

function page(req, res, extra = {}) {
  const engs = sentEngagements();
  const eng = engagement(req, res, engs);
  const n = eng ? db.notifications.get(eng) : null;
  const { externals, internals } = scopeOf(n);
  const today = Date.now();
  const days = (d) => Math.max(0, Math.floor((today - new Date(d).getTime()) / DAY));
  const items = [
    ...internals.map((o) => {
      const pac = db.pacs.get(o.pac_id) || {};
      const a = lib.analysisOf(o.pac_id) || {};
      return { type: 'Internal', ref: o.ref_no, href: `/observations/${o.id}`, eng: lib.engagementLabel(lib.engagementOf(pac.notification_id)),
        plant: lib.unitCode(o.plant_id), title: o.title, source: 'Internal Audit', year: String(o.created_at || '').slice(0, 4),
        status: lib.STAGE_LABEL[o.stage] ? `Waiting: ${lib.STAGE_LABEL[o.stage]}` : 'Open', risk: a.risk || '', raised: o.created_at, days: days(o.created_at) };
    }),
    ...externals.map((e) => ({ type: 'External', ref: e.ref_no, href: `/external/${e.id}`, eng: '', para: e.para,
      plant: lib.extPlantCode(e), title: e.observation, source: lib.AUDITING_ORG_LABEL?.[e.auditing_org] || e.auditing_org, year: String(e.year || ''),
      status: e.status, risk: '', raised: e.created_at, days: days(e.created_at) })),
  ].sort((a, b) => b.days - a.days);
  const generated = db.reports.find((r) => r.kind === 'Follow-up').sort((a, b) => b.id - a.id).slice(0, 15);
  res.render('followup/index', {
    title: 'Pending Observation Dashboard', items, n, generated,
    counts: { external: externals.length, internal: internals.length, over90: items.filter((i) => i.days > 90).length },
    engs: [...engs].sort((a, b) => b.id - a.id), report: req.query.report ? db.reports.get(req.query.report) : null,
    open: extra.open || null, ferr: extra.ferr || null,
  });
}

router.get('/', staff, (req, res) => page(req, res));

// ---- Follow-up report by Engagement Reference ----
router.post('/report', staff, async (req, res) => {
  const picked = lib.asArray(req.body.engagement_ids).map(String).filter(Boolean);
  if (!picked.length) return page(req, res, { open: 'fu-report', ferr: 'Choose at least one Engagement Reference (or "All engagements").' });
  const all = picked.includes('all');
  const engs = all ? [null] : picked.map(Number).map((id) => db.notifications.get(id)).filter(Boolean);
  if (!engs.length) return page(req, res, { open: 'fu-report', ferr: 'The Engagement Reference was not found.' });

  // Union of each engagement's pending items (no duplicates when engagements share a plant).
  const ex = new Map(), ia = new Map();
  for (const n of engs) { const s = scopeOf(n); s.externals.forEach((e) => ex.set(e.id, e)); s.internals.forEach((o) => ia.set(o.id, o)); }
  const externals = [...ex.values()], internals = [...ia.values()];
  const label = all ? 'All engagements (pending items)' : `Engagement Reference ${engs.map((n) => lib.engagementLabel(n)).join(', ')}`;
  const tag = all ? 'All_engagements' : engs.map((n) => lib.engagementNo(n)).join('_').slice(0, 60);

  const file = await reports.followupReport({ label, tag }, externals, internals);
  const rep = db.reports.insert({ kind: 'Follow-up', title: `Follow-up report: ${all ? 'all engagements' : engs.map((n) => lib.engagementNo(n)).join(', ')}`,
    params_json: JSON.stringify({ engagement_ids: all ? 'all' : engs.map((n) => n.id), externals: externals.length, internals: internals.length }),
    file_path: file, file_name: path.basename(file), created_by: req.user.id, created_at: now() });

  // Emailed to the Audit Head(s) and the Plant Heads of the plants in the report.
  const to = new Set(lib.usersByRole('AUDIT_HEAD').map((h) => h.email).filter(Boolean));
  const pids = new Set([...externals, ...internals].map((x) => x.plant_id).filter(Boolean));
  if (!all) engs.forEach((n) => pids.add(n.plant_id));
  if (externals.some((e) => e.all_plants)) lib.plants().forEach((p) => pids.add(p.id));
  for (const pid of pids) { const ph = lib.plantHeadOf(pid); if (ph?.email) to.add(ph.email); }
  if (to.size) {
    mailer.queue({
      to: [...to], subject: `Audit follow-up report: ${label}`,
      text: `Please find attached the audit follow-up report for ${label}.\n\nPending external audit paras: ${externals.length}\nPending internal audit observations: ${internals.length}\n\nHead, Internal Audit`,
      attachments: [{ filename: rep.file_name, path: file }], relatedType: 'report', relatedId: rep.id, userId: req.user.id,
    });
  }
  lib.trail(req.user.id, 'followup_generated', 'report', rep.id, { engagements: all ? 'all' : engs.map((n) => n.id) });
  flash(req, 'success', `Follow-up report generated (${externals.length} external, ${internals.length} internal pending items)${to.size ? ' and emailed' : ''}.`);
  res.redirect(`/followup?report=${rep.id}`);
});

// ---- Follow-Up Report Dashboard: every follow-up report ever generated ----
const ORDINAL = { Q1: 'First', Q2: 'Second', Q3: 'Third', Q4: 'Fourth' };

/** Report frequency + year as the old DGPC dashboard shows them, from the report's saved parameters. */
function describeReport(r) {
  const p = (() => { try { return JSON.parse(r.params_json || '{}'); } catch { return {}; } })();
  let frequency, scope = '';
  if (p.quarter && ORDINAL[p.quarter]) {
    frequency = `${ORDINAL[p.quarter]} Quarter Follow Up Report`;
    scope = `${lib.QUARTER_MONTHS[p.quarter] || ''}`;
  } else if (p.engagement_ids === 'all') {
    frequency = 'All Engagements Follow Up Report';
    scope = 'All engagements';
  } else {
    frequency = 'Engagement Follow Up Report';
    scope = lib.asArray(p.engagement_ids).map((id) => lib.engagementLabel(db.notifications.get(Number(id)))).filter(Boolean).join(', ');
  }
  const fy = p.fy ? Number(p.fy) : lib.fyOf(r.created_at);
  return { frequency, scope, year: lib.fyLabel(fy), externals: p.externals ?? 0, internals: p.internals ?? 0,
    exists: !!(r.file_path && fs.existsSync(r.file_path)) };
}

router.get('/reports', staff, (req, res) => {
  const list = db.reports.find((r) => r.kind === 'Follow-up').sort((a, b) => b.id - a.id)
    .map((r) => ({ ...r, ...describeReport(r), by: lib.user(r.created_by)?.name || '' }));
  res.render('followup/reports', { title: 'Follow-Up Report Dashboard', list });
});

// Download the ticked reports together as one .zip.
router.post('/reports/download', staff, async (req, res) => {
  const ids = lib.asArray(req.body.ids).map(Number).filter(Boolean);
  const files = ids.map((id) => db.reports.get(id)).filter((r) => r && r.kind === 'Follow-up' && r.file_path && fs.existsSync(r.file_path));
  if (!files.length) { flash(req, 'error', 'Tick at least one report that still has its file.'); return res.redirect('/followup/reports'); }
  if (files.length === 1) return res.download(files[0].file_path, files[0].file_name);
  const JSZip = require('jszip');
  const zip = new JSZip();
  const used = new Set();
  for (const r of files) {
    let name = r.file_name || path.basename(r.file_path);
    if (used.has(name)) name = `${r.id}_${name}`;
    used.add(name);
    zip.file(name, fs.readFileSync(r.file_path));
  }
  lib.trail(req.user.id, 'followup_reports_downloaded', 'report', null, { ids: files.map((r) => r.id) });
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition', `attachment; filename="Follow-up_reports_${new Date().toISOString().slice(0, 10)}.zip"`);
  res.send(buf);
});

router.get('/reports/:id/download', staff, (req, res) => {
  const r = db.reports.get(Number(req.params.id));
  if (!r || r.kind !== 'Follow-up' || !fs.existsSync(r.file_path)) return notFound(res);
  res.download(r.file_path, r.file_name);
});

module.exports = router;
