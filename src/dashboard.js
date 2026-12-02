'use strict';
/**
 * Figures for the Figma "Audit Management Dashboard", computed from live data.
 * An "audit" is an Audit Notification (plant, financial year, dates, auditor, processes).
 * Financial year runs July–June.
 */
const { db } = require('./db');
const lib = require('./lib');
const access = require('./access');

const fyOf = lib.fyOf;
const fyLabel = (y) => `FY ${lib.fyLabel(y)}`;
const externalFy = (e) => fyOf(e.start_date || e.created_at);

const STAGES = ['Issued', 'Fieldwork', 'In analysis', 'Awaiting response', 'Draft'];
const STAGE_COLOR = { Issued: '#15803d', Fieldwork: '#1f4e9c', 'In analysis': '#0d9488', 'Awaiting response': '#d97706', Draft: '#94a3b8' };
const STAGE_PILL = { Issued: 'b-ok', Fieldwork: 'b-info', 'In analysis': 'b-teal', 'Awaiting response': 'b-warn', Draft: 'b-gray' };
const IN_PROCESS = ['Fieldwork', 'In analysis', 'Awaiting response'];
const DAY = 86400000;

function availableYears() {
  const ys = new Set([fyOf(new Date())]);
  db.notifications.all().forEach((n) => ys.add(n.fy));
  db.pacs.all().forEach((p) => ys.add(p.fy || fyOf(p.created_at)));
  db.external_audits.all().forEach((e) => ys.add(externalFy(e)));
  return [...ys].filter((y) => y > 2000).sort((a, b) => b - a);
}

function build(user, fy) {
  // Plant Heads see their own plant; audit staff see everything.
  const plantId = user.role === 'PLANT_HEAD' ? user.plant_id : null;
  const plantOk = (pid) => !plantId || pid === plantId;
  const today = new Date().toISOString().slice(0, 10);

  const finalReports = db.reports.find((r) => r.kind === 'Final');
  const finalObsIds = new Set(finalReports.flatMap((r) => JSON.parse(r.params_json || '{}').observation_ids || []));
  const latestDue = {};
  for (const r of db.reports.find((x) => x.kind === 'Draft' || x.kind === 'Final')) {
    const p = JSON.parse(r.params_json || '{}');
    if (p.latest) for (const id of p.observation_ids || []) if (!latestDue[id] || p.latest > latestDue[id]) latestDue[id] = p.latest;
  }
  const allPacs = db.pacs.find((p) => !p.archived && plantOk(p.plant_id));

  // ---- audits (notifications) and their stage ----
  const audits = db.notifications.find((n) => n.fy === fy && n.status !== 'Cancelled' && plantOk(n.plant_id)).map((n) => {
    const pacs = allPacs.filter((p) => p.notification_id === n.id && p.status !== 'Draft');
    const obs = pacs.map((p) => lib.observationOfPac(p.id)).filter(Boolean);
    let stage = 'Draft', progress = 0;
    if (n.status === 'Draft') { stage = 'Draft'; progress = 0; } else if (n.status === 'Completed' || (obs.length && obs.every((o) => o.status === 'Closed' || finalObsIds.has(o.id)) && !pacs.some((p) => ['Issued', 'Analysis'].includes(p.status)))) { stage = 'Issued'; progress = 100; } else if (obs.some((o) => o.status === 'Open')) {
      stage = 'Awaiting response';
      const steps = { direct: 0, supervisory: 1, plant_head: 2, audit_head: 3, responded: 4 };
      const open = obs.filter((o) => o.status === 'Open');
      progress = 70 + Math.round((open.reduce((s, o) => s + (steps[o.stage] ?? 0), 0) / (open.length * 4)) * 25);
    } else if (pacs.some((p) => p.status === 'Analysis')) { stage = 'In analysis'; progress = 55; } else { stage = 'Fieldwork'; progress = pacs.length ? 40 : 20; }
    const procs = (n.process_nos || []).map((no) => lib.processByNo(no)?.l2_process || no);
    return { ...n, ref: `AUD-${n.fy}-${lib.pad3(n.id)}`, plant: lib.unitName(n.plant_id), title: procs.length ? `${procs.slice(0, 2).join(', ')}${procs.length > 2 ? ` +${procs.length - 2}` : ''}` : `${lib.unitName(n.plant_id)} audit`,
      stage, progress, pill: STAGE_PILL[stage] };
  });
  const inProcess = audits.filter((a) => IN_PROCESS.includes(a.stage)).sort((a, b) => String(a.end_date || '9999').localeCompare(String(b.end_date || '9999')));
  const byStage = STAGES.map((s) => ({ stage: s, color: STAGE_COLOR[s], count: audits.filter((a) => a.stage === s).length }));

  // ---- PAC ----
  const pacs = allPacs.filter((p) => (p.fy || fyOf(p.created_at)) === fy && p.status !== 'Draft');
  const pac = {
    total: pacs.length,
    parts: [
      { label: 'Awaiting Head review', count: pacs.filter((p) => p.status === 'Issued').length, color: '#1f4e9c' },
      { label: 'Under analysis', count: pacs.filter((p) => p.status === 'Analysis').length, color: '#d97706' },
      { label: 'Converted to observations', count: pacs.filter((p) => p.status === 'Observation').length, color: '#15803d' },
    ],
    closed: pacs.filter((p) => p.status === 'Closed').length,
  };

  // ---- observations & responses ----
  const pacFy = new Map(db.pacs.all().map((p) => [p.id, p.fy || fyOf(p.created_at)]));
  const obs = db.observations.find((o) => (pacFy.get(o.pac_id) ?? fyOf(o.created_at)) === fy && plantOk(o.plant_id));
  const openObs = obs.filter((o) => o.status === 'Open');
  const submitted = (o, stage) => db.responses.findOne((r) => r.observation_id === o.id && r.stage === stage && r.submitted_at);
  const responses = ['direct', 'supervisory', 'plant_head'].map((stage) => {
    const reached = obs.filter((o) => access.stageReached(o, stage));
    return { stage, label: { direct: 'Direct response', supervisory: 'Supervisory response', plant_head: 'Plant response' }[stage],
      done: reached.filter((o) => submitted(o, stage)).length, required: reached.length };
  });
  const dueOf = (o) => latestDue[o.id] || new Date(new Date(o.created_at).getTime() + 30 * DAY).toISOString().slice(0, 10);
  const overdue = openObs.filter((o) => o.stage !== 'responded' && dueOf(o) < today).length;

  // ---- external audit ----
  const ext = db.external_audits.find((e) => !e.archived && (e.all_plants || plantOk(e.plant_id)) && externalFy(e) === fy);
  const resolved = ext.filter((e) => e.status === 'Para Dropped').length;
  const next = ext.filter((e) => e.status !== 'Para Dropped' && e.end_date).sort((a, b) => a.end_date.localeCompare(b.end_date))[0] || null;
  const external = {
    audits: new Set(ext.map((e) => `${e.auditing_org}|${e.year}`)).size,
    points: ext.length, resolved,
    pct: ext.length ? Math.round((resolved / ext.length) * 100) : 0,
    next: next && { label: `${lib.AUDITING_ORG_LABEL[next.auditing_org] || next.auditing_org} ${next.year} · ${next.ref_no}`, date: next.end_date, overdue: next.end_date < today, id: next.id },
  };

  // ---- KPI row ----
  const issued = audits.filter((a) => a.stage === 'Issued').length;
  const finalInFy = finalReports.filter((r) => fyOf(r.created_at) === fy && plantOk(Number(JSON.parse(r.params_json || '{}').plant_id) || null)).length;
  const myAnalysis = user.role === 'PLANT_HEAD' ? allPacs.filter((p) => p.status === 'Analysis' && !lib.analysisOf(p.id)?.likelihood).length : null;
  const kpis = [
    { label: 'Total audits', value: audits.length, sub: `${lib.fyLabel(fy)} audit plan`, href: access.isStaff(user) ? '/notifications' : null },
    { label: 'Audits in process', value: inProcess.length, sub: 'Planning to reporting' },
    { label: 'Total PAC', value: pac.total, sub: 'Created this cycle', href: access.isStaff(user) ? '/pacs' : null },
    { label: 'PAC under analysis', value: pac.parts[1].count, sub: myAnalysis !== null ? `${myAnalysis} ready for your analysis` : 'Ready for analysis', href: '/analysis' },
    { label: 'Open observations', value: openObs.length, sub: `Of ${obs.length} raised`, href: access.isStaff(user) ? '/observations' : null },
    { label: 'Reports issued', value: finalInFy, sub: audits.length ? `${Math.round((issued / audits.length) * 100)}% of annual plan` : 'Final reports this year', href: access.isStaff(user) ? '/observations' : null },
  ];

  return { fy, fyLabel: fyLabel(fy), years: availableYears().map((y) => ({ y, label: fyLabel(y) })), plantName: plantId ? lib.unitName(plantId) : null,
    kpis, inProcess, totalPlans: audits.length, byStage, pac, responses, overdue, external };
}

/** Pick the FY from a query value; unknown years fall back to the current one. */
function pickFy(q) {
  const years = availableYears();
  return years.includes(Number(q)) ? Number(q) : fyOf(new Date());
}

/**
 * Data for the React dashboard (server render, embedded JSON and GET /api/dashboard all use this).
 * Only the fields the screen shows; dates are formatted here so server and browser render the same text.
 */
function view(user, fy) {
  const d = build(user, fy);
  return {
    fy: d.fy, fyLabel: d.fyLabel, years: d.years, plantName: d.plantName,
    viewer: { isHead: user.role === 'AUDIT_HEAD', isPlantHead: user.role === 'PLANT_HEAD' },
    kpis: d.kpis,
    inProcess: d.inProcess.slice(0, 6).map((a) => ({ id: a.id, title: a.title, ref: a.ref, plant: a.plant, stage: a.stage, pill: a.pill, progress: a.progress,
      due: a.end_date ? lib.fmtDate(a.end_date) : '—' })),
    inProcessCount: d.inProcess.length,
    byStage: d.byStage, pac: d.pac, responses: d.responses, overdue: d.overdue,
    external: { ...d.external, next: d.external.next && { label: d.external.next.label, overdue: d.external.next.overdue, date: lib.fmtDate(d.external.next.date) } },
  };
}

module.exports = { build, view, pickFy, fyOf, fyLabel, availableYears };
