'use strict';
/**
 * End-to-end tests over HTTP, following the SRS section 8 test cases.
 * Runs against a throw-away data folder.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA = process.env.AIMS_KEEP_TEST_DATA || fs.mkdtempSync(path.join(os.tmpdir(), 'aims-test-'));
Object.assign(process.env, { DB_CLIENT: 'json', AIMS_DATA_DIR: DATA, EMAIL_MAX_ATTEMPTS: '2', EMAIL_RETRY_DELAY_SEC: '0', SMTP_HOST: '' });
const ExcelJS = require('exceljs');
const { db } = require('../src/db');
const { seed, DEMO_PASSWORD } = require('../src/seed');
const mailer = require('../src/mailer');
const lib = require('../src/lib');
const app = require('../src/app');

let server, base;
before(async () => {
  seed();
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); if (!process.env.AIMS_KEEP_TEST_DATA) fs.rmSync(DATA, { recursive: true, force: true }); else console.log('kept test data in', DATA); });

class Client {
  constructor() { this.jar = {}; this.token = null; }
  cookie() { return Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) { for (const c of res.headers.getSetCookie()) { const kv = c.split(';')[0]; const i = kv.indexOf('='); this.jar[kv.slice(0, i)] = kv.slice(i + 1); } }
  async req(method, p, body, contentType) {
    let url = base + p, res, hops = 0;
    for (;;) {
      const headers = { cookie: this.cookie() };
      if (contentType) headers['content-type'] = contentType;
      res = await fetch(url, { method, headers, body, redirect: 'manual' });
      this.store(res);
      if ([301, 302, 303].includes(res.status) && hops++ < 5) { url = new URL(res.headers.get('location'), url).href; method = 'GET'; body = undefined; contentType = undefined; continue; }
      break;
    }
    const ct = res.headers.get('content-type') || '';
    const text = ct.includes('text/html') ? await res.text() : null;
    const buf = text === null ? Buffer.from(await res.arrayBuffer()) : null;
    if (text) { const m = /name="_csrf" value="([^"]+)"/.exec(text); if (m) this.token = m[1]; }
    return { status: res.status, url, text: text || '', buf, headers: res.headers };
  }
  get(p) { return this.req('GET', p); }
  post(p, data = {}) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries({ _csrf: this.token, ...data })) for (const x of [].concat(v)) body.append(k, String(x));
    return this.req('POST', p, body.toString(), 'application/x-www-form-urlencoded');
  }
  upload(p, fields, files) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
    for (const f of files) fd.append(f.field, new Blob([f.data]), f.name);
    return this.req('POST', `${p}${p.includes('?') ? '&' : '?'}_csrf=${this.token}`, fd);
  }
  async login(empId) {
    await this.get('/login');
    const r = await this.post('/login', { emp_id: empId, password: DEMO_PASSWORD });
    assert.equal(r.status, 200, `login ${empId}`);
    assert.match(r.text, /Sign out/);
    return this;
  }
}
const as = (empId) => new Client().login(empId);
const uid = (empId) => db.users.findOne((u) => u.emp_id === empId).id;
const flushEmail = async () => { for (let i = 0; i < 4; i++) await mailer.processQueue(); };

async function xlsx(headers, rows, textCols = []) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Data');
  ws.addRow(headers);
  for (const c of textCols) ws.getColumn(headers.indexOf(c) + 1).numFmt = '@';
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const state = {};

test('auth: wrong password rejected, roles restricted, CSRF enforced', async () => {
  const c = new Client();
  await c.get('/login');
  const bad = await c.post('/login', { emp_id: '100001', password: 'nope' });
  assert.equal(bad.status, 401);
  const emp = await as('004521');
  assert.equal((await emp.get('/pacs')).status, 403);
  // Every employee can see and edit the DGPC structure; only role assignment stays with the Admin / Audit Head.
  assert.equal((await emp.get('/master/users')).status, 200);
  assert.equal((await emp.get('/master/users/new')).status, 200);
  assert.equal((await emp.get('/master/roles')).status, 403);
  const noToken = await emp.req('POST', '/clearance', 'purpose=Transfer', 'application/x-www-form-urlencoded');
  assert.equal(noToken.status, 403);
});

test('8.1 audit plan: valid upload imported, bad rows flagged, bad file rejected', async () => {
  const head = await as('100001');
  await head.get('/plans');
  const cols = ['Plan Year', 'Process No', 'Plant', 'Audit Area', 'Likelihood', 'Impact', 'Quarter', 'Planned Start', 'Planned End', 'Auditor'];
  const file = await xlsx(cols, [
    [2027, 'P-01.01', 'Chhukha Hydropower Plant', 'Spares procurement', 4, 5, 'Q1', '2027-01-10', '2027-01-25', 'Pema'],
    [2027, 'P-99.99', 'Chhukha Hydropower Plant', 'Unknown process', 3, 3, 'Q2', '', '', ''],
    [2027, 'P-02.01', 'Tala Hydropower Plant', 'Payroll', 9, 2, 'Q5', '', '', ''],
  ]);
  const r = await head.upload('/plans/upload', {}, [{ field: 'file', name: 'plan.xlsx', data: file }]);
  assert.equal(r.status, 200);
  assert.match(r.text, /1 row\(s\) imported, 2 row\(s\) rejected/);
  assert.match(r.text, /P-99.99.*not in Process No Mapping/);
  assert.match(r.text, /Likelihood &#34;9&#34;/);
  const plan = db.audit_plans.findOne((p) => p.process_no === 'P-01.01');
  assert.equal(plan.weightage, 20);
  assert.equal(plan.l1_process, 'Procurement');
  state.planId = plan.id;

  const missing = await xlsx(['Plan Year', 'Plant'], [[2027, 'X']]);
  const r2 = await head.upload('/plans/upload', {}, [{ field: 'file', name: 'bad.xlsx', data: missing }]);
  assert.match(r2.text, /Missing required column\(s\): Process No/);

  const notExcel = await head.upload('/plans/upload', {}, [{ field: 'file', name: 'plan.csv', data: Buffer.from('a,b') }]);
  assert.match(notExcel.text, /not an allowed file type/);

  const filtered = await head.get('/plans?q=Spares');
  assert.match(filtered.text, /Spares procurement/);
});

test('8.1 notification: sent path logs Sent; invalid address retries then Failed', async () => {
  const head = await as('100001');
  await head.get(`/notifications/new?plan=${state.planId}`);
  const plant = db.org_units.findOne((u) => u.name === 'Chhukha Hydropower Plant');
  const sig = fs.readFileSync(path.join(__dirname, 'fixtures', 'sig.png'));
  const ok = await head.upload('/notifications', {
    plant_id: plant.id, audit_plan_id: state.planId, addressee: 'Kinley Tshering', recipients: 'ph.chhukha@example.com',
    subject: 'Audit Engagement', audit_from: '2027-01-10', audit_to: '2027-01-25', audit_scope: 'Procurement', team_members: 'Pema', body: 'Please cooperate.', action: 'send',
  }, [{ field: 'signature', name: 'sig.png', data: sig }]);
  assert.equal(ok.status, 200);
  const n = db.notifications.findOne((x) => x.subject === 'Audit Engagement');
  assert.equal(n.status, 'Sent');
  assert.ok(fs.existsSync(n.letter_path), 'engagement letter PDF saved to DMS');
  await flushEmail();
  const sent = db.email_log.findOne((e) => e.related_type === 'notification' && e.related_id === n.id);
  assert.equal(sent.status, 'Sent');
  assert.ok(fs.existsSync(path.join(DATA, 'outbox', `email-${sent.id}.eml`)));
  const dash = await head.get('/notifications');
  assert.match(dash.text, /Sent/);

  const bad = mailer.queue({ to: 'not-an-address', subject: 'x', text: 'x' });
  await flushEmail();
  const failed = db.email_log.get(bad.id);
  assert.equal(failed.status, 'Failed');
  assert.equal(failed.attempts, 2);
  assert.match(failed.last_error, /Invalid email address/);
  const log = await head.get('/emails?status=Failed');
  assert.match(log.text, /Invalid email address/);
});

test('8.2 PAC: draft hidden from head, submit, Report → analysis → observation', async () => {
  const auditor = await as('100002');
  await auditor.get('/pacs/new');
  const plant = db.org_units.findOne((u) => u.name === 'Chhukha Hydropower Plant');
  const draft = await auditor.upload('/pacs', {
    title: 'Spares bought without competitive quotes', plant_id: plant.id, process_no: 'P-01.01', category: 'Procurement', priority: 'High',
    condition_text: 'Three POs above Nu. 500,000 had a single quote.', criteria_text: 'Procurement Manual 4.2 requires three quotes.', action: 'draft',
  }, [{ field: 'files', name: 'working-paper.pdf', data: Buffer.from('%PDF-1.4 test') }]);
  assert.equal(draft.status, 200);
  const pac = db.pacs.findOne((p) => p.title.startsWith('Spares bought'));
  assert.equal(pac.status, 'Draft');
  assert.equal(db.attachments.count((a) => a.entity_type === 'pac' && a.entity_id === pac.id), 1);

  const head = await as('100001');
  assert.doesNotMatch((await head.get('/pacs')).text, /Spares bought/, 'draft not visible to head');
  assert.equal((await head.get(`/pacs/${pac.id}`)).status, 403);

  await auditor.get(`/pacs/${pac.id}`);
  await auditor.upload(`/pacs/${pac.id}`, { title: pac.title, plant_id: plant.id, process_no: 'P-01.01', condition_text: pac.condition_text, criteria_text: pac.criteria_text, action: 'submit' }, []);
  assert.equal(db.pacs.get(pac.id).status, 'Submitted');
  assert.match((await head.get('/pacs')).text, /Spares bought/);

  const r = await head.post(`/pacs/${pac.id}/disposition`, { disposition: 'Report', head_remarks: 'Valid finding' });
  assert.equal(r.status, 200);
  assert.equal(db.pacs.get(pac.id).status, 'Analysis');
  state.pacId = pac.id;

  // Discard path
  await auditor.get('/pacs/new');
  await auditor.upload('/pacs', { title: 'Minor issue', plant_id: plant.id, condition_text: 'c', criteria_text: 'k', action: 'submit' }, []);
  const minor = db.pacs.findOne((p) => p.title === 'Minor issue');
  await head.get('/pacs');
  await head.post(`/pacs/${minor.id}/disposition`, { disposition: 'Discard' });
  const m2 = db.pacs.get(minor.id);
  assert.equal(m2.status, 'Discarded');
  assert.equal(m2.trashed, 1);

  // Bulk edit
  await head.get('/pacs');
  await head.post('/pacs/bulk', { ids: [state.pacId], action: 'edit', column: 'priority', value: 'Medium', back: '/pacs' });
  assert.equal(db.pacs.get(state.pacId).priority, 'Medium');
});

test('8.2 analysis: plant head does risk + accountability, auditor sends draft', async () => {
  const auditor = await as('100002');
  await auditor.get(`/analysis/${state.pacId}`);
  let sd = await auditor.post(`/analysis/${state.pacId}/send-draft`);
  assert.match(sd.text, /Complete these before sending the draft/);
  await auditor.post(`/analysis/${state.pacId}`, { root_cause_type: 'Process', implication: 'Risk of overpayment.' });

  const otherPH = await as('200002');
  assert.equal((await otherPH.get(`/analysis/${state.pacId}`)).status, 403, 'Tala plant head cannot see Chhukha PAC');

  const ph = await as('200001');
  await ph.get(`/analysis/${state.pacId}`);
  await ph.post(`/analysis/${state.pacId}`, { likelihood: 4, impact: 4, direct_user_id: uid('004521'), supervisory_user_id: uid('012345'), plant_head_user_id: uid('200001') });
  const a = lib.analysisOf(state.pacId);
  assert.equal(a.risk_rating, 16);
  assert.equal(a.risk_level, 'High');
  assert.equal(a.root_cause_type, 'Process', 'plant head save does not wipe auditor fields');

  await auditor.get(`/analysis/${state.pacId}`);
  sd = await auditor.post(`/analysis/${state.pacId}/send-draft`);
  assert.equal(sd.status, 200);
  const o = db.observations.findOne((x) => x.pac_id === state.pacId);
  assert.ok(o, 'observation generated');
  assert.equal(o.stage, 'direct');
  state.obsId = o.id;
});

test('8.2 report: draft report saved to DMS and emailed', async () => {
  const head = await as('100001');
  await head.get('/observations/reports');
  const plant = db.org_units.findOne((u) => u.name === 'Chhukha Hydropower Plant');
  const today = new Date().toISOString().slice(0, 10);
  const r = await head.post('/observations/reports', { kind: 'Draft', plant_id: plant.id, from: '2020-01-01', to: today, latest: today });
  assert.match(r.text, /Draft report generated \(1 observation/);
  const rep = db.reports.findOne((x) => x.kind === 'Draft');
  assert.ok(fs.existsSync(rep.file_path));
  assert.ok(rep.file_path.startsWith(path.join(DATA, 'dms')));
  const dl = await head.get(`/observations/reports/${rep.id}/download`);
  assert.equal(dl.buf.subarray(0, 4).toString(), '%PDF');
  await flushEmail();
  const mail = db.email_log.findOne((e) => e.related_type === 'report' && e.related_id === rep.id);
  assert.equal(mail.status, 'Sent');
  assert.match(mail.to_addr, /karma\.w@example\.com/);
});

test('8.2 response sequencing: supervisory blocked until direct submits', async () => {
  const sup = await as('012345');
  const blocked = await sup.get(`/responses/supervisory/${state.obsId}`);
  assert.equal(blocked.status, 403);
  assert.match(blocked.text, /opens after the Direct Accountability response/);

  const direct = await as('004521');
  await direct.get(`/responses/direct/${state.obsId}`);
  await direct.upload(`/responses/direct/${state.obsId}`, { comment: 'Agreed. Quotes will be obtained.', action_plan: 'Circular to stores', target_date: '2027-03-31', action: 'submit' },
    [{ field: 'files', name: 'circular.docx', data: Buffer.from('doc') }]);
  assert.equal(db.observations.get(state.obsId).stage, 'supervisory');
  const dresp = db.responses.findOne((r) => r.observation_id === state.obsId && r.stage === 'direct');
  const att = db.attachments.findOne((a) => a.entity_type === 'response' && a.entity_id === dresp.id);
  assert.ok(att, 'evidence attached to response');

  // Direct cannot change after submit
  const again = await direct.upload(`/responses/direct/${state.obsId}`, { comment: 'changed', action: 'submit' }, []);
  assert.equal(again.status, 403);

  await sup.get(`/responses/supervisory/${state.obsId}`);
  const supPage = await sup.get(`/responses/supervisory/${state.obsId}`);
  assert.match(supPage.text, /Agreed\. Quotes will be obtained\./, 'supervisory sees direct comment read-only');
  const dl = await sup.get(`/attachments/${att.id}`);
  assert.equal(dl.status, 200);
  await sup.upload(`/responses/supervisory/${state.obsId}`, { comment: 'Endorsed.', action: 'submit' }, []);
  assert.equal(db.observations.get(state.obsId).stage, 'plant_head');

  const outsider = await as('300001');
  assert.equal((await outsider.get(`/attachments/${att.id}`)).status, 403, 'unrelated employee cannot download evidence');
  state.attId = att.id;
});

test('8.5 clearance: open item flagged, issue needs acknowledgement, certificate generated', async () => {
  const emp = await as('004521');
  await emp.get('/clearance/new');
  await emp.post('/clearance', { purpose: 'Transfer', from_date: '2027-02-01' });
  const c = db.clearances.findOne((x) => x.user_id === uid('004521'));
  assert.equal(c.status, 'Pending');

  const head = await as('100001');
  const dash = await head.get('/notifications?tab=clearance');
  assert.match(dash.text, /004521/);
  const review = await head.get(`/clearance/admin/${c.id}`);
  assert.match(review.text, /accountable on 1 open observation/);
  assert.match(review.text, /OBS-\d{4}-\d{4}/);

  const noAck = await head.post(`/clearance/admin/${c.id}`, { decision: 'Issued' });
  assert.match(noAck.text, /Tick the acknowledgement/);
  assert.equal(db.clearances.get(c.id).status, 'Pending');

  await head.post(`/clearance/admin/${c.id}`, { decision: 'Issued', acknowledge: '1', decision_remarks: 'Open item is with supervisor' });
  const issued = db.clearances.get(c.id);
  assert.equal(issued.status, 'Issued');
  assert.match(issued.clearance_no, /^\d{4}\/00001$/);
  assert.ok(fs.existsSync(issued.certificate_path));

  const mine = await emp.get('/clearance');
  assert.match(mine.text, /Issued/);
  const pdf = await emp.get(`/clearance/${c.id}/certificate`);
  assert.equal(pdf.buf.subarray(0, 4).toString(), '%PDF');
  const other = await as('300001');
  assert.equal((await other.get(`/clearance/${c.id}/certificate`)).status, 403);
  await flushEmail();
  const mail = db.email_log.findOne((e) => e.related_type === 'clearance' && e.related_id === c.id && e.to_addr === 'karma.w@example.com');
  assert.equal(mail.status, 'Sent');

  // Withhold needs a reason
  await other.get('/clearance/new');
  await other.post('/clearance', { purpose: 'Retirement', from_date: '2027-06-30' });
  const c2 = db.clearances.findOne((x) => x.user_id === uid('300001'));
  await head.get('/clearance/admin');
  const w = await head.post(`/clearance/admin/${c2.id}`, { decision: 'WithHeld' });
  assert.match(w.text, /Enter the reason for withholding/);
  await head.post(`/clearance/admin/${c2.id}`, { decision: 'WithHeld', decision_remarks: 'Pending store reconciliation' });
  assert.equal(db.clearances.get(c2.id).status, 'WithHeld');
});

test('8.2 plant head final response, head closes observation', async () => {
  const ph = await as('200001');
  await ph.get(`/responses/plant_head/${state.obsId}`);
  await ph.upload(`/responses/plant_head/${state.obsId}`, { comment: 'Will monitor.', action: 'submit' }, []);
  assert.equal(db.observations.get(state.obsId).stage, 'responded');
  const head = await as('100001');
  await head.get(`/observations/${state.obsId}`);
  await head.post(`/observations/${state.obsId}/close`, { closure_remarks: 'Action implemented' });
  assert.equal(db.observations.get(state.obsId).status, 'Closed');
  assert.equal(lib.openAccountabilities(uid('004521')).length, 0);
});

test('8.3 external audit: entry created, follow-up report includes both, emailed', async () => {
  const auditor = await as('100002');
  await auditor.get('/external/new');
  const year = new Date().getFullYear();
  const quarter = lib.quarterOf(new Date());
  await auditor.upload('/external', { audit_agency: 'Royal Audit Authority', year, quarter, observation: 'Fixed asset register not reconciled.', status: 'Open' }, []);
  const e = db.external_audits.findOne((x) => x.audit_agency === 'Royal Audit Authority');
  assert.ok(e);
  assert.match((await auditor.get('/external')).text, /Fixed asset register/);

  await auditor.get('/external/followup');
  const r = await auditor.post('/external/followup', { year, quarter });
  assert.match(r.text, /1 external, 1 internal items/);
  const rep = db.reports.findOne((x) => x.kind === 'Follow-up');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(rep.file_path);
  assert.equal(wb.getWorksheet('External audit').rowCount, 2);
  assert.equal(wb.getWorksheet('Internal audit').rowCount, 2);
  await flushEmail();
  assert.equal(db.email_log.findOne((m) => m.related_type === 'report' && m.related_id === rep.id).status, 'Sent');

  const head = await as('100001');
  await head.get('/external');
  await head.post('/external/bulk', { ids: [e.id], action: 'trash', back: '/external' });
  assert.equal(db.external_audits.get(e.id).trashed, 1);
});

test('8.4 users upload: leading zeros kept, invalid and duplicate rows flagged individually', async () => {
  const admin = await as('900001');
  await admin.get('/master/users');
  const cols = ['Employee ID', 'Name', 'Email', 'Designation', 'Plant', 'Department', 'Role'];
  const file = await xlsx(cols, [
    ['007788', 'Leading Zero', 'lz@example.com', 'Officer', 'Chhukha Hydropower Plant', 'Finance', ''],
    ['12345', 'Five Digits', 'five@example.com', '', '', '', ''],
    ['12AB56', 'Not Numeric', 'nn@example.com', '', '', '', ''],
    ['004521', 'Duplicate Existing', 'dup@example.com', '', '', '', ''],
    ['550001', 'Good One', 'good@example.com', '', 'Tala Hydropower Plant', '', 'AUDITOR'],
    ['550001', 'Dup In File', 'dup2@example.com', '', '', '', ''],
  ], ['Employee ID']);
  const r = await admin.upload('/master/users/upload', {}, [{ field: 'file', name: 'users.xlsx', data: file }]);
  assert.match(r.text, /2 user\(s\) imported, 4 row\(s\) flagged/);
  assert.match(r.text, /has 5 digits/);
  assert.match(r.text, /digits only/);
  assert.match(r.text, /004521 already exists/);
  assert.match(r.text, /duplicated in this file/);
  const lz = db.users.findOne((u) => u.name === 'Leading Zero');
  assert.equal(lz.emp_id, '007788');
  assert.equal(typeof lz.emp_id, 'string');
  assert.equal(db.users.findOne((u) => u.emp_id === '004521').name, 'Karma Wangchuk', 'existing user not overwritten');
  assert.match((await admin.get('/master/users?q=007788')).text, /007788/);

  // Numeric cell without zero-padding format: flagged rather than silently truncated.
  const numeric = await xlsx(cols, [[4521, 'Lost Zeros', 'lost@example.com', '', '', '', '']]);
  const r2 = await admin.upload('/master/users/upload', {}, [{ field: 'file', name: 'n.xlsx', data: numeric }]);
  assert.match(r2.text, /stored as a number in Excel \(4521\)/);
  // Numeric cell formatted 000000 is padded correctly.
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('D'); ws.addRow(cols);
  const row = ws.addRow([4522, 'Padded', 'pad@example.com']); row.getCell(1).numFmt = '000000';
  const r3 = await admin.upload('/master/users/upload', {}, [{ field: 'file', name: 'p.xlsx', data: Buffer.from(await wb.xlsx.writeBuffer()) }]);
  assert.match(r3.text, /1 user\(s\) imported/);
  assert.ok(db.users.findOne((u) => u.emp_id === '004522'));

  // New users must change password at first sign-in.
  const nu = new Client();
  await nu.get('/login');
  const login = await nu.post('/login', { emp_id: '007788', password: 'Welcome@123' });
  assert.match(login.url, /\/account\/password$/);
});

test('master data: structure and process mapping add/edit with validation', async () => {
  const admin = await as('900001');
  await admin.get('/master/structure');
  await admin.post('/master/structure', { type: 'plant', name: 'Dagachhu Hydropower Plant', code: 'DHP' });
  const p = db.org_units.findOne((u) => u.name === 'Dagachhu Hydropower Plant');
  assert.ok(p);
  const bad = await admin.post('/master/structure', { type: 'division', name: 'Orphan', parent_id: p.id });
  assert.match(bad.text, /must belong to a department/);
  await admin.post(`/master/structure/${p.id}`, { name: 'Dagachhu HPP', code: 'DHP', active: '1' });
  assert.equal(db.org_units.get(p.id).name, 'Dagachhu HPP');

  await admin.get('/master/processes');
  await admin.post('/master/processes', { process_no: 'P-06.01', l1_process: 'Safety', l2_process: 'Incident reporting', business_unit: 'Generation' });
  const dup = await admin.post('/master/processes', { process_no: 'p-06.01', l1_process: 'x', l2_process: 'y', business_unit: 'z' });
  assert.match(dup.text, /already exists/);
});

test('5.4 auditability: actions are attributed and timestamped', async () => {
  const head = await as('100001');
  const t = await head.get('/trail?q=pac_disposition');
  assert.match(t.text, /pac_disposition/);
  const entry = db.audit_trail.findOne((x) => x.action === 'clearance_issued');
  assert.equal(entry.user_id, uid('100001'));
  assert.ok(!isNaN(new Date(entry.at)));
});

test('every main page renders for its role without errors', async () => {
  const pages = {
    100001: ['/', '/plans', '/notifications', '/notifications/new', '/emails', '/pacs', '/pacs?trash=1', '/pacs/new', '/analysis', '/analysis?status=Observation',
      '/observations', '/observations/reports', `/observations/${state.obsId}`, '/external', '/external/new', '/external/followup', '/master/structure',
      '/master/processes', '/master/processes?new=1', '/master/users', '/master/users/new', '/clearance', '/clearance/new', '/clearance/admin', '/trail', '/account/password'],
    200001: ['/', '/analysis', '/responses/plant_head'],
    '004521': ['/', '/responses/direct', '/clearance'],
  };
  for (const [emp, list] of Object.entries(pages)) {
    const c = await as(emp);
    for (const p of list) {
      const r = await c.get(p);
      assert.equal(r.status, 200, `${emp} ${p} -> ${r.status}`);
      assert.doesNotMatch(r.text, /Something went wrong/, `${emp} ${p}`);
    }
  }
  const tmpl = await (await as('100001')).get('/master/users/template');
  assert.equal(tmpl.buf.subarray(0, 2).toString(), 'PK');
});

test('dashboard: Figma layout with live figures, no action buttons; employees get the personal view', async () => {
  const head = await as('100001');
  const r = await head.get('/');
  assert.equal(r.status, 200);
  for (const s of ['Audits currently in process', 'Audits by status', 'PAC overview', 'Observation responses', 'External audit', 'Confidential']) assert.match(r.text, new RegExp(s));
  assert.doesNotMatch(r.text, /Generate a new PAC|Apply for audit clearance/);
  // The plan line was notified, so it counts as an audit in Fieldwork.
  assert.match(r.text, /Spares procurement/);
  assert.match(r.text, /Fieldwork/);
  const d = require('../src/dashboard').build(db.users.findOne((u) => u.emp_id === '100001'), require('../src/dashboard').fyOf(new Date()));
  assert.equal(d.pac.parts.find((p) => p.label === 'Converted to observations').count, 1);
  assert.equal(d.responses[0].done, 1);
  const other = await head.get('/?fy=1999');
  assert.equal(other.status, 200, 'unknown FY falls back to current');
  const emp = await as('300001');
  const e = await emp.get('/');
  assert.match(e.text, /Waiting on you/);
  assert.doesNotMatch(e.text, /Audits by status/);
});
