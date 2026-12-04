'use strict';
const config = require('./config');
const { db, now } = require('./db');
const rich = require('./richtext');

const ROLES = {
  AUDIT_HEAD: 'Internal Auditor Head',
  AUDITOR: 'Auditor',
  PLANT_HEAD: 'Plant Head',
  FINANCE_HEAD: 'Finance Head',
  ADMIN: 'System Admin',
  EMPLOYEE: 'Employee',
};
const AUDIT_STAFF = ['AUDIT_HEAD', 'AUDITOR'];

// ---- vocabularies (from the Figma screens) ----
const ROOT_CAUSE_TYPES = ['People', 'Process', 'System', 'Policy', 'External'];
const RISK3 = ['Low', 'Medium', 'High'];
const CLIENT_RESPONSES = ['Client Agrees', 'Client Disagrees'];
const DISPOSITIONS = ['Report', 'Verbal', 'Waived'];
const FINDING_TYPES = ['Non-Compliance', 'Internal Control', 'Other Report Category'];
const AUDITING_ORGS = ['ROYAL', 'STATUTORY'];
const AUDITING_ORG_LABEL = { ROYAL: 'Royal Audit Authority', STATUTORY: 'Statutory Auditor' };
const EXTERNAL_STATUSES = ['Para Stands', 'Pending', 'Para Dropped'];
const NOTIFICATION_STATUSES = ['Draft', 'Sent', 'In Progress', 'Completed', 'Cancelled'];
const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];
const QUARTER_MONTHS = { Q1: 'Jul – Sep', Q2: 'Oct – Dec', Q3: 'Jan – Mar', Q4: 'Apr – Jun' };
const CLEARANCE_PURPOSES = ['Promotion', 'Deputation', 'Transfer', 'Retirement', 'Resignation', 'Study Leave', 'Other'];
const STAGE_LABEL = { direct: 'Direct Accountability', supervisory: 'Supervisory Accountability', plant_head: 'Plant Head', audit_head: 'Audit Head Further Comment', responded: 'All responses received' };
const ORG_LEVELS = ['dgpc', 'plant', 'department', 'division', 'unit', 'section'];
const ORG_LABEL = { dgpc: 'DGPC', plant: 'Plant', department: 'Department', division: 'Division', unit: 'Unit', section: 'Section' };
const ORG_PARENT = { plant: 'dgpc', department: 'plant', division: 'department', unit: 'division', section: 'unit' };

/** Employee / Personnel ID: exactly N digits, kept as text so leading zeros survive (FR-D3/D5). */
function validateEmpId(value) {
  const n = config.empIdLength;
  if (value === null || value === undefined || String(value).trim() === '') return { ok: false, error: 'Personnel No is empty' };
  const s = String(value).trim();
  if (!/^\d+$/.test(s)) return { ok: false, error: `Personnel No must be a number, but "${s}" contains letters or symbols (number format). Enter ${n} digits, e.g. 004521` };
  if (s.length !== n) return { ok: false, error: `Personnel No "${s}" has ${s.length} digits; it must be exactly ${n} digits (keep leading zeros, e.g. 004521)` };
  return { ok: true, value: s };
}

/**
 * Number field check with a specific message. Returns null when OK, else the error text:
 * "<label> must be a number" when letters/symbols were typed, then whole-number and range checks.
 */
function numberError(value, label, { min, max, integer = true, required = true } = {}) {
  const s = String(value ?? '').trim();
  if (s === '') return required ? `${label} is required.` : null;
  const range = min !== undefined && max !== undefined ? ` from ${min} to ${max}` : '';
  if (!/^-?\d+(\.\d+)?$/.test(s)) return `${label} must be a number${range}, but "${s}" contains letters or symbols (number format).`;
  const n = Number(s);
  if (integer && !Number.isInteger(n)) return `${label} must be a whole number${range}, not "${s}".`;
  if ((min !== undefined && n < min) || (max !== undefined && n > max)) return `${label} must be${range || ' in range'}; "${s}" is out of range.`;
  return null;
}

/** PAC order everywhere: by audit, then the priority set in Generate PAC Sequence (1 = highest), then PAC ID. */
const pacOrder = (a, b) => (a.notification_id || 0) - (b.notification_id || 0)
  || (a.sequence ?? 1e9) - (b.sequence ?? 1e9)
  || String(a.pac_no || '').localeCompare(String(b.pac_no || ''), undefined, { numeric: true }) || a.id - b.id;

const isEmail = (s) => typeof s === 'string' && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(s.trim());
const splitEmails = (s) => String(s || '').split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/** Audit plan weight: likelihood × impact on 1–5 scales. Low 1–6, Medium 8–12, High 15–25. */
function weightOf(likelihood, impact) {
  const l = Number(likelihood), i = Number(impact);
  if (!(l >= 1 && l <= 5 && i >= 1 && i <= 5)) return { weight: null, risk: null };
  const weight = l * i;
  return { weight, risk: weight >= 15 ? 'High' : weight >= 8 ? 'Medium' : 'Low' };
}
/** PAC Analysis risk matrix: Low / Medium / High likelihood × impact. */
function matrixRisk(likelihood, impact) {
  const l = RISK3.indexOf(likelihood) + 1, i = RISK3.indexOf(impact) + 1;
  if (!l || !i) return null;
  const s = l * i;
  return s >= 6 ? 'High' : s >= 3 ? 'Medium' : 'Low';
}
const riskPill = (r) => ({ High: 'b-bad', Medium: 'b-warn', Low: 'b-ok' }[r] || '');

// ---- financial year (July–June) ----
const fyOf = (date) => { const d = new Date(date); return d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; };
const fyLabel = (y) => `${y}-${String(Number(y) + 1).slice(2)}`;
const fyShort = (y) => `${String(y).slice(2)}-${String(Number(y) + 1).slice(2)}`;
function parseFy(v) {
  const m = /^(\d{4})(?:\s*[-–]\s*\d{2,4})?$/.exec(String(v || '').trim());
  return m ? Number(m[1]) : null;
}
/** Fiscal quarter range: Q1 = Jul–Sep … Q4 = Apr–Jun. */
function quarterRange(fy, q) {
  const idx = QUARTERS.indexOf(q);
  const startMonth = (6 + idx * 3) % 12;
  const year = idx >= 2 ? fy + 1 : fy;
  const start = new Date(Date.UTC(year, startMonth, 1));
  const end = new Date(Date.UTC(year, startMonth + 3, 1));
  return { start, end };
}
const quarterOfDate = (d) => QUARTERS[Math.floor(((new Date(d).getMonth() + 6) % 12) / 3)];

function trail(userId, action, entityType, entityId, details) {
  db.audit_trail.insert({
    user_id: userId || null, action, entity_type: entityType || null, entity_id: entityId || null,
    details: details ? (typeof details === 'string' ? details : JSON.stringify(details)) : null, at: now(),
  });
}

// ---- lookups ----
const user = (id) => (id ? db.users.get(id) : null);
const unit = (id) => (id ? db.org_units.get(id) : null);
const unitName = (id) => unit(id)?.name || '';
const unitCode = (id) => unit(id)?.code || unitName(id);
/** External audit paras can cover every plant (all_plants = 1, plant_id = null). */
const ALL_PLANTS_LABEL = 'All plants (DGPC-wide)';
const extPlantName = (e) => (e?.all_plants ? ALL_PLANTS_LABEL : unitName(e?.plant_id));
const extPlantCode = (e) => (e?.all_plants ? 'ALL' : unitCode(e?.plant_id));
const fullName = (u) => (u ? u.name : '');
const userName = (id) => { const u = user(id); return u ? `${u.name} - ${u.emp_id}` : ''; };
const byName = (a, b) => String(a.name).localeCompare(String(b.name));
const plants = (activeOnly = true) => db.org_units.find((u) => u.type === 'plant' && (!activeOnly || u.active)).sort(byName);
const units = (type, parentId) => db.org_units.find((u) => u.type === type && (!parentId || u.parent_id === Number(parentId)) && u.active).sort(byName);
const activeUsers = () => db.users.find((u) => u.active).sort(byName);
const usersByRole = (...roles) => db.users.find((u) => u.active && roles.includes(u.role));
const plantHeadOf = (plantId) => {
  const p = unit(plantId);
  if (p?.head_user_id) return user(p.head_user_id);
  return db.users.findOne((u) => u.active && u.role === 'PLANT_HEAD' && u.plant_id === Number(plantId)) || null;
};
/** Plant "owners": the plant head plus heads recorded on its departments/divisions/units. */
function plantOwners(plantId) {
  const ids = new Set();
  const ph = plantHeadOf(plantId);
  if (ph) ids.add(ph.id);
  const walk = (pid) => db.org_units.find((u) => u.parent_id === pid).forEach((c) => { if (c.head_user_id) ids.add(c.head_user_id); walk(c.id); });
  walk(Number(plantId));
  return [...ids].map(user).filter((u) => u && u.active);
}
/** The plant an org unit belongs to. */
function plantOfUnit(id) {
  let u = unit(id);
  while (u && u.type !== 'plant') u = unit(u.parent_id);
  return u || null;
}
const processByNo = (no) => db.processes.findOne((p) => p.process_no.toLowerCase() === String(no || '').trim().toLowerCase());
const analysisOf = (pacId) => db.pac_analysis.findOne((a) => a.pac_id === Number(pacId)) || null;
// ---- Engagement reference: one engagement notification = one audit, e.g. "KHP-2026(01/10/2025 - 31/10/2026)" ----
const dmy = (d) => { const s = String(d || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split('-').reverse().join('/') : ''; };
/** Plant code + year of the end date ("KHP-2026"); a second engagement for the same plant and year gets "-2", and so on. */
const engagementKey = (x) => `${unitCode(x.plant_id) || 'DGPC'}-${String(x.end_date || x.start_date || '').slice(0, 4) || x.fy}`;
function engagementNo(n) {
  if (!n) return '';
  const k = engagementKey(n);
  const before = db.notifications.count((x) => x.id < n.id && engagementKey(x) === k);
  return before ? `${k}-${before + 1}` : k;
}
const engagementLabel = (n) => (n ? `${engagementNo(n)}(${dmy(n.start_date)} - ${dmy(n.end_date)})` : '');
const engagementOf = (notificationId) => (notificationId ? db.notifications.get(notificationId) : null);

/** The Draft report that opened responses for an observation (newest first), or null if none has been generated yet. */
function draftReportOf(o) {
  if (!o) return null;
  const list = db.reports.find((r) => r.kind === 'Draft' && (JSON.parse(r.params_json || '{}').observation_ids || []).includes(o.id));
  return list.sort((a, b) => b.id - a.id)[0] || null;
}
/** The newest Final report that includes the observation, or null. */
function finalReportOf(o) {
  if (!o) return null;
  const list = db.reports.find((r) => r.kind === 'Final' && (JSON.parse(r.params_json || '{}').observation_ids || []).includes(o.id));
  return list.sort((a, b) => b.id - a.id)[0] || null;
}
/** Responses can be given only after a Draft report including the observation has been generated. */
const draftGenerated = (o) => Boolean(o && (o.draft_sent_at || draftReportOf(o)));
/** Finance Head(s) who receive the Draft report: the plant's own Finance Head, else every Finance Head. */
function financeHeadsFor(plantId) {
  const all = db.users.find((u) => u.active && u.role === 'FINANCE_HEAD');
  const own = all.filter((u) => u.plant_id === Number(plantId));
  return own.length ? own : all;
}
const observationOfPac = (pacId) => db.observations.findOne((o) => o.pac_id === Number(pacId)) || null;

/** Open observations where the user is named in any accountability (FR-E3). */
function openAccountabilities(userId) {
  const uid = Number(userId);
  const out = [];
  for (const o of db.observations.find((x) => x.status === 'Open')) {
    const a = analysisOf(o.pac_id);
    if (!a) continue;
    const roles = [];
    if (a.direct_user_id === uid) roles.push('Direct Accountability');
    if (a.supervisory_user_id === uid) roles.push('Supervisory Accountability');
    if (a.plant_head_user_id === uid) roles.push('Plant Head Accountability');
    if (roles.length) out.push({ id: o.id, ref_no: o.ref_no, title: o.title, plant: unitName(o.plant_id), stage: STAGE_LABEL[o.stage], roles });
  }
  return out;
}

/** Human status for a PAC as shown on the PAC Analysis screens. */
function pacStatusLabel(p) {
  if (p.status === 'Analysis') return 'Pending Audit Head Analysis';
  if (p.status === 'Observation') {
    const o = observationOfPac(p.id);
    if (!o) return 'Observation';
    if (o.status === 'Closed') return 'Closed';
    if (o.stage === 'direct' && !draftGenerated(o)) return 'Awaiting Draft Report';
    return { direct: 'Pending Response Of Direct Accountability', supervisory: 'Pending Response Of Supervisory Accountability', plant_head: 'Pending Response Of Plant Head', audit_head: 'Pending Audit Head Further Comment', responded: 'Completed' }[o.stage];
  }
  return p.status;
}

// ---- formatting ----
function fmtDate(v) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtDateTime(v) {
  if (!v) return '';
  const d = new Date(v);
  if (isNaN(d)) return String(v);
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
const isoDate = (v) => (v ? String(v).slice(0, 10) : '');
const fmtSize = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const toInputDate = isoDate;
const pad3 = (n) => String(n).padStart(3, '0');

function matches(row, q, fields) {
  if (!q) return true;
  const needle = String(q).toLowerCase();
  return fields.some((f) => String(typeof f === 'function' ? f(row) : row[f] ?? '').toLowerCase().includes(needle));
}
const inRange = (v, from, to) => {
  const d = String(v || '').slice(0, 10);
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
};
const asArray = (v) => (v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v]);
const safePath = (p, fallback = '/') => (typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') && !p.includes('\\') ? p : fallback);
const initials = (name) => String(name || '').split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();

module.exports = {
  ROLES, AUDIT_STAFF, ROOT_CAUSE_TYPES, RISK3, CLIENT_RESPONSES, DISPOSITIONS, FINDING_TYPES, AUDITING_ORGS, AUDITING_ORG_LABEL,
  EXTERNAL_STATUSES, NOTIFICATION_STATUSES, QUARTERS, QUARTER_MONTHS, CLEARANCE_PURPOSES, STAGE_LABEL, ORG_LEVELS, ORG_LABEL, ORG_PARENT,
  validateEmpId, numberError, pacOrder, isEmail, splitEmails, weightOf, matrixRisk, riskPill,
  fyOf, fyLabel, fyShort, parseFy, quarterRange, quarterOfDate, trail,
  user, unit, unitName, unitCode, ALL_PLANTS_LABEL, extPlantName, extPlantCode, fullName, userName, plants, units, activeUsers, usersByRole, plantHeadOf, plantOwners, plantOfUnit,
  dmy, engagementKey, engagementNo, engagementLabel, engagementOf,
  processByNo, analysisOf, observationOfPac, draftReportOf, finalReportOf, draftGenerated, financeHeadsFor, openAccountabilities, pacStatusLabel,
  fmtDate, fmtDateTime, isoDate, fmtSize, toInputDate, pad3, matches, inRange, asArray, safePath, initials,
  rich,
};
