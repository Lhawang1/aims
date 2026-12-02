'use strict';
/**
 * Sample data to try the PAC flow end to end, one PAC at every step.
 *   npm run sample            add the sample data (only once; stop the app first, then start it again)
 *   npm run sample -- --remove  delete everything this script added
 * Every record it adds has  sample: 1  and the titles start with "[Sample]", so it is easy to spot and remove.
 * No emails are sent. A JSON copy of every table is saved to data/backups/ before anything changes.
 */
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const store = require('../src/db');
const { db, now, COLLECTIONS } = store;

const REMOVE = process.argv.includes('--remove');
const DEMO_PASSWORD = 'Aims@2026';
const iso = (d) => new Date(d).toISOString();
const day = (n) => iso(Date.now() - n * 86400000);

function backup() {
  const dir = path.join(config.dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `before-sample-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(Object.fromEntries(COLLECTIONS.map((c) => [c, db[c].all()])), null, 1));
  return file;
}

function removeSample() {
  let n = 0;
  for (const c of COLLECTIONS) for (const r of db[c].find((x) => x.sample === 1)) { db[c].remove(r.id); n++; }
  return n;
}

async function addSample() {
  const lib = require('../src/lib');
  const reports = require('../src/reports');
  const user = (emp) => db.users.findOne((u) => u.emp_id === emp);
  const head = user('100001'), auditor = user('100002'), direct = user('004521'), sup = user('012345'), ph = user('200001');
  const missing = [['100001', head], ['100002', auditor], ['004521', direct], ['012345', sup], ['200001', ph]].filter(([, u]) => !u).map(([e]) => e);
  if (missing.length) throw new Error(`These demo users are missing, so the sample cannot be built: ${missing.join(', ')}`);
  const plantId = ph.plant_id;
  if (!plantId) throw new Error('Plant Head 200001 has no plant.');

  // Finance Head (new role): receives the Draft report together with the Plant Head.
  let fh = db.users.findOne((u) => u.emp_id === '500001');
  if (!fh) {
    fh = db.users.insert({ sample: 1, emp_id: '500001', first_name: 'Pema', last_name: 'Wangmo (Sample)', name: 'Pema Wangmo (Sample)', email: 'finance.head.sample@example.com',
      designation: 'Finance Head', office: 'Finance & Accounts', plant_id: plantId, department_id: null, role: 'FINANCE_HEAD',
      password_hash: bcrypt.hashSync(DEMO_PASSWORD, 10), must_change_password: 0, active: 1, created_at: now(), updated_at: now() });
  }

  const fy = lib.fyOf(new Date());
  const n = db.notifications.insert({ sample: 1, fy, plant_id: plantId, subject: '[Sample] Audit of stores, payments and HR', addressee: ph.name,
    start_date: day(30).slice(0, 10), end_date: day(10).slice(0, 10), process_nos: [], auditor_id: auditor.id, remarks: 'Sample audit for trying the PAC flow',
    status: 'Sent', recipients: ph.email, letter_path: null, signature_path: null, generated_at: day(30), created_by: head.id, created_at: day(31), updated_at: day(30) });

  const steps = [
    ['Stock register not reconciled with physical stock', 'Analysis, not started: try the PAC Analysis (Audit Head)', 'new'],
    ['Advances to staff not adjusted within 30 days', 'Analysis filled in: press Send Draft (Audit Head)', 'filled'],
    ['Overtime paid without prior approval', 'Observation created, no Draft report yet: responses are blocked', 'obs'],
    ['Fuel issued without vehicle log entries', 'Draft issued: waiting for the Direct Response (log in as 004521)', 'direct'],
    ['Quotations not obtained for purchases above Nu. 50,000', 'Direct submitted: waiting for the Supervisory Response (012345)', 'supervisory'],
    ['Leave records not updated in the HR system', 'Direct + Supervisory submitted: waiting for the Plant Head Response (200001)', 'plant_head'],
    ['Scrap sold without a valuation committee', 'All three submitted and locked: waiting for the Audit Head Further Comment', 'audit_head'],
    ['Petty cash not counted surprise-wise', 'Completed: Audit Head commented; included in a Final report', 'responded'],
  ];
  const P = (t) => `<p>${t}</p>`;
  const obsForDraft = [];
  const made = [];
  steps.forEach(([title, note, step], i) => {
    const no = `SMP-${String(i + 1).padStart(3, '0')}`;
    const p = db.pacs.insert({ sample: 1, pac_no: no, title: `[Sample] ${title}`, plant_id: plantId, notification_id: n.id, sequence: i + 1, sequenced_by: head.id, sequenced_at: day(20),
      status: step === 'new' || step === 'filled' ? 'Analysis' : 'Observation', disposition: 'Report', disposition_by: head.id, disposition_at: day(22),
      condition_text: P(`${title}. ${note}.`), criteria_text: P('DGPC Financial Manual and Procurement Rules require this control.'), effect_text: P('Risk of loss and misstatement.'),
      cause_text: P('Control not followed by the section.'), recommendation: P('Follow the prescribed procedure and record approvals.'),
      risk_rating: ['High', 'Medium', 'Low'][i % 3], finding_type: 'Report Finding', recipient_user_id: direct.id,
      created_by: auditor.id, created_at: day(25), updated_at: day(20), archived: 0 });
    const filled = step !== 'new';
    db.pac_analysis.insert({ sample: 1, pac_id: p.id, root_cause_type: filled ? lib.ROOT_CAUSE_TYPES[i % lib.ROOT_CAUSE_TYPES.length] : null,
      cause: filled ? P('Section staff were not aware of the requirement.') : null, implication: filled ? P('Possible financial loss and weak control.') : null,
      recommendation: filled ? P('Issue an office order and monitor monthly.') : null,
      likelihood: filled ? ['High', 'Medium', 'Low'][i % 3] : null, impact: filled ? ['High', 'Medium', 'Medium'][i % 3] : null,
      risk: filled ? lib.matrixRisk(['High', 'Medium', 'Low'][i % 3], ['High', 'Medium', 'Medium'][i % 3]) : null, plant_head_comment: null,
      direct_user_id: filled ? direct.id : null, direct_comment: filled ? P('Please explain the reasons and the corrective action.') : null,
      supervisory_user_id: filled ? sup.id : null, supervisory_comment: null, plant_head_user_id: ph.id,
      updated_by: filled ? head.id : null, updated_at: day(18), sent_by: ['new', 'filled'].includes(step) ? null : head.id, sent_at: ['new', 'filled'].includes(step) ? null : day(15) });
    if (['new', 'filled'].includes(step)) return;

    const order = ['direct', 'supervisory', 'plant_head', 'audit_head', 'responded'];
    const at = step === 'obs' ? 0 : order.indexOf(step);
    const o = db.observations.insert({ sample: 1, ref_no: `OBS/${no}`, pac_id: p.id, title: p.title, plant_id: plantId,
      introduction: null, scope: null, objective: null, executive_summary: null, coverage_limitation: null, conclusion: null,
      stage: step === 'obs' ? 'direct' : step, status: 'Open', closure_remarks: null, closed_at: null, created_by: head.id, created_at: day(15), updated_at: day(5) });
    made.push(o);
    if (step === 'obs') return;
    obsForDraft.push(o);

    const resp = (stage, by, text, d) => {
      const r = db.responses.insert({ sample: 1, observation_id: o.id, stage, user_id: by.id, comment: P(text), submitted_at: d, updated_at: d });
      db.response_history.insert({ sample: 1, observation_id: o.id, response_id: r.id, response_stage: stage, action: 'Submitted', by_user_id: by.id, by_stage: stage, old_comment: null, new_comment: r.comment, at: d });
      return r;
    };
    const edit = (r, by, byStage, text, d) => {
      db.response_history.insert({ sample: 1, observation_id: o.id, response_id: r.id, response_stage: r.stage, action: 'Edited', by_user_id: by.id, by_stage: byStage, old_comment: r.comment, new_comment: P(text), at: d });
      db.responses.update(r.id, { comment: P(text), edited_by: by.id, edited_at: d, updated_at: d });
      return db.responses.get(r.id);
    };
    let rd, rs;
    if (at >= 1) rd = resp('direct', direct, 'Agreed. The section will follow the procedure from next month.', day(9));
    if (at >= 2) {
      rd = edit(rd, sup, 'supervisory', 'Agreed. The section will follow the procedure from next month, and records will be checked weekly.', day(7));
      rs = resp('supervisory', sup, 'Endorsed. Weekly checks will be done by the section head.', day(7));
    }
    if (at >= 3) {
      edit(rs, ph, 'plant_head', 'Endorsed. Weekly checks by the section head, reviewed monthly by the Plant Head.', day(5));
      resp('plant_head', ph, 'Accepted. An office order has been issued and compliance will be reported by next quarter.', day(5));
    }
    if (at >= 4) resp('audit_head', head, 'Management responses are acceptable. Internal Audit will verify implementation in the follow-up audit.', day(2));
  });

  // Draft report for the observations past "obs": goes to Finance Head + Plant Head (not emailed here), opens responses.
  const from = n.start_date, to = n.end_date;
  const draftFile = await reports.observationReport('Draft', obsForDraft, { plant_id: plantId, from, to });
  const draft = db.reports.insert({ sample: 1, kind: 'Draft', title: `[Sample] Draft report · ${lib.engagementLabel(n)} · ${lib.unitName(plantId)}`,
    params_json: JSON.stringify({ kind: 'Draft', engagement_id: String(n.id), plant_id: String(plantId), from, to, observation_ids: obsForDraft.map((o) => o.id) }),
    file_path: draftFile, file_name: path.basename(draftFile), created_by: head.id, created_at: day(14) });
  for (const o of obsForDraft) db.observations.update(o.id, { draft_sent_at: day(14), draft_report_id: draft.id });

  // A Final report you can open with Edit in Result and Conclusion.
  const done = obsForDraft.filter((o) => ['supervisory', 'plant_head', 'audit_head', 'responded'].includes(o.stage)).map((o) => db.observations.get(o.id));
  const text = { conclusion: '[Sample] Management has accepted all observations. Internal Audit will verify the corrective actions in the follow-up audit.' };
  const finalFile = await reports.observationReport('Final', done, { plant_id: plantId, from, to, text });
  db.reports.insert({ sample: 1, kind: 'Final', title: `[Sample] Final report · ${lib.engagementLabel(n)} · ${lib.unitName(plantId)}`,
    params_json: JSON.stringify({ kind: 'Final', engagement_id: String(n.id), plant_id: String(plantId), from, to, latest: '', observation_ids: done.map((o) => o.id), text }),
    file_path: finalFile, file_name: path.basename(finalFile), created_by: head.id, created_at: day(1) });

  return { plant: lib.unitName(plantId), pacs: steps.length, observations: made.length, fh };
}

(async () => {
  await store.ready();
  const already = db.pacs.count((p) => p.sample === 1);
  if (!REMOVE && already) { console.log(`Sample data is already there (${already} sample PACs). Run with --remove first to rebuild it.`); await store.close(); return; }
  const file = backup();
  console.log(`Backup of every table: ${file}`);
  if (REMOVE) {
    console.log(`Removed ${removeSample()} sample record(s).`);
  } else {
    const r = await addSample();
    console.log(`Added sample data for ${r.plant}: ${r.pacs} PACs (SMP-001…SMP-008), ${r.observations} observations, a Draft and a Final report.`);
    console.log(`Finance Head: ${r.fh.emp_id} ${r.fh.name} (password ${DEMO_PASSWORD})`);
  }
  await store.flush();
  await store.close();
})().catch(async (e) => { console.error(`Failed: ${e.message}`); try { await store.close(); } catch { /* ignore */ } process.exit(1); });
