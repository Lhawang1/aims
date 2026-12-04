'use strict';
/**
 * Data: the dropdown lists the System Admin can add to, rename and remove from (sidebar group "Data").
 * Each list keeps its rows in the `lookups` collection ({ list, value, label, sort }). The arrays in lib.js /
 * excel.js are refreshed IN PLACE from those rows, so every form, check and export that already uses
 * lib.ROOT_CAUSE_TYPES (and the rest) sees the new options without other changes.
 * Lists whose values drive logic (risk levels, statuses of the workflow, quarters) are not here.
 */
const { db, now } = require('./db');
const lib = require('./lib');
const excel = require('./excel');

const LISTS = {
  root_cause_types: { label: 'Root Cause Type', used: 'PAC Analysis', arr: lib.ROOT_CAUSE_TYPES },
  client_responses: { label: 'Client Response', used: 'PAC Analysis', arr: lib.CLIENT_RESPONSES },
  dispositions: { label: 'Disposition', used: 'PAC Analysis', arr: lib.DISPOSITIONS },
  finding_types: { label: 'Finding Type', used: 'PAC Analysis', arr: lib.FINDING_TYPES },
  risk_categories: { label: 'Risk Category', used: 'Audit Plan (upload and template)', arr: excel.RISK_CATEGORIES },
  clearance_purposes: { label: 'Clearance Purpose', used: 'Audit Clearance', arr: lib.CLEARANCE_PURPOSES, locked: ['Other'], last: 'Other' },
  external_statuses: { label: 'External Audit Status', used: 'External Audit Dashboard', arr: lib.EXTERNAL_STATUSES, locked: ['Para Dropped'] },
  auditing_orgs: { label: 'Auditing Organisation', used: 'External Audit Dashboard', arr: lib.AUDITING_ORGS, labels: lib.AUDITING_ORG_LABEL, coded: true },
};

const rowsOf = (key) => db.lookups.find((r) => r.list === key).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id);

/** First use: store the built-in options, so the list in the database is the one the app uses from then on. */
function seed() {
  for (const [key, L] of Object.entries(LISTS)) {
    if (db.lookups.count((r) => r.list === key)) continue;
    L.arr.forEach((v, i) => db.lookups.insert({ list: key, value: v, label: L.labels ? (L.labels[v] || v) : null, sort: (i + 1) * 10, created_at: now() }));
  }
}

/** Refresh the shared arrays (and the code → name map for auditing organisations) from the database. */
function sync() {
  seed();
  for (const [key, L] of Object.entries(LISTS)) {
    let vals = rowsOf(key).map((r) => r.value);
    if (L.last && vals.includes(L.last)) vals = [...vals.filter((v) => v !== L.last), L.last];
    L.arr.splice(0, L.arr.length, ...vals);
    if (L.labels) {
      for (const k of Object.keys(L.labels)) delete L.labels[k];
      for (const r of rowsOf(key)) L.labels[r.value] = r.label || r.value;
    }
  }
}

/** Where a value is already used, so it can be renamed safely and is not removed while records still hold it. */
const USAGE = {
  root_cause_types: (v) => db.pac_analysis.count((a) => a.root_cause_type === v),
  client_responses: (v) => db.pacs.count((p) => p.client_response === v),
  dispositions: (v) => db.pacs.count((p) => p.disposition === v),
  finding_types: (v) => db.pacs.count((p) => p.finding_type === v),
  risk_categories: (v) => db.audit_plans.count((p) => p.risk_category === v),
  clearance_purposes: (v) => db.clearances.count((c) => c.purpose === v),
  external_statuses: (v) => db.external_audits.count((e) => e.status === v),
  auditing_orgs: (v) => db.external_audits.count((e) => e.auditing_org === v),
};
const RENAME = {
  root_cause_types: [db.pac_analysis, 'root_cause_type'], client_responses: [db.pacs, 'client_response'],
  dispositions: [db.pacs, 'disposition'], finding_types: [db.pacs, 'finding_type'],
  risk_categories: [db.audit_plans, 'risk_category'], clearance_purposes: [db.clearances, 'purpose'],
  external_statuses: [db.external_audits, 'status'], auditing_orgs: [db.external_audits, 'auditing_org'],
};
const usage = (key, v) => { try { return USAGE[key](v); } catch { return 0; } };

function list(key) {
  const L = LISTS[key];
  return rowsOf(key).map((r) => ({ ...r, locked: (L.locked || []).includes(r.value), used: usage(key, r.value) }));
}

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Add an option. Returns an error message, or null. */
function add(key, value, label) {
  const L = LISTS[key];
  value = clean(value); label = clean(label);
  if (L.coded) { if (!label) label = value; value = (value || label).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, ''); }
  if (!value) return 'Enter the new option.';
  if (value.length > 80) return 'Keep the option under 80 characters.';
  if (rowsOf(key).some((r) => r.value.toLowerCase() === value.toLowerCase())) return `"${value}" is already in the list.`;
  const sort = Math.max(0, ...rowsOf(key).map((r) => r.sort || 0)) + 10;
  db.lookups.insert({ list: key, value, label: L.coded ? label : null, sort, created_at: now() });
  sync();
  return null;
}

/** Rename an option, and the records that already use it, so nothing is left pointing at the old name. */
function rename(key, id, value, label) {
  const L = LISTS[key];
  const r = db.lookups.get(id);
  if (!r || r.list !== key) return 'That option no longer exists.';
  value = clean(value); label = clean(label);
  if (L.coded) { db.lookups.update(r.id, { label: label || r.label, updated_at: now() }); sync(); return null; } // the code stays; only the name changes
  if ((L.locked || []).includes(r.value)) return `"${r.value}" is used by the system and cannot be renamed.`;
  if (!value) return 'The option cannot be empty.';
  if (value === r.value) return null;
  if (rowsOf(key).some((x) => x.id !== r.id && x.value.toLowerCase() === value.toLowerCase())) return `"${value}" is already in the list.`;
  const [coll, field] = RENAME[key];
  for (const rec of coll.find((x) => x[field] === r.value)) coll.update(rec.id, { [field]: value });
  db.lookups.update(r.id, { value, updated_at: now() });
  sync();
  return null;
}

function remove(key, id) {
  const L = LISTS[key];
  const r = db.lookups.get(id);
  if (!r || r.list !== key) return 'That option no longer exists.';
  if ((L.locked || []).includes(r.value)) return `"${r.value}" is used by the system and cannot be removed.`;
  const n = usage(key, r.value);
  if (n) return `"${r.value}" is used by ${n} record(s), so it cannot be removed. Rename it instead.`;
  if (rowsOf(key).length <= 1) return 'A list needs at least one option.';
  db.lookups.remove(r.id);
  sync();
  return null;
}

/** Move an option up (-1) or down (+1). */
function move(key, id, dir) {
  const rows = rowsOf(key);
  const i = rows.findIndex((r) => r.id === Number(id));
  const j = i + dir;
  if (i < 0 || j < 0 || j >= rows.length) return;
  [rows[i], rows[j]] = [rows[j], rows[i]];
  rows.forEach((r, k) => db.lookups.update(r.id, { sort: (k + 1) * 10 }));
  sync();
}

module.exports = { LISTS, sync, list, add, rename, remove, move };
