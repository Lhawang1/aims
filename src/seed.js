'use strict';
/**
 * Demo data: DGPC structure, process mapping, an audit plan (risk register) and one user per role.
 *   npm run seed            (only if the store is empty)
 *   npm run seed -- --reset (wipes data/store first)
 */
const bcrypt = require('bcryptjs');
const { db, now, COLLECTIONS } = require('./db');
const lib = require('./lib');

const DEMO_PASSWORD = 'Aims@2026';

function seed() {
  const t = now();
  const unit = (type, name, code, parent, description = null) => db.org_units.insert({
    type, name, code, description, parent_id: parent?.id || null, head_user_id: null, active: 1, created_at: t, updated_at: t,
  });

  const dgpc = unit('dgpc', 'Druk Green Power Corporation Limited', 'DGPC', null, 'Corporate entity');
  const plants = {};
  const depts = {};
  for (const [name, code] of [['Tala Hydropower', 'TALA'], ['Chhukha Hydropower', 'CHP'], ['Mangdechhu Hydro', 'MHP'], ['Basochhu Hydro', 'BHP'],
    ['Kurichhu Hydro', 'KHP'], ['Dagachhu Hydro', 'DHP'], ['Corporate Office', 'CO']]) {
    const p = unit('plant', name, code, dgpc, `${name} plant`);
    plants[code] = p;
    for (const [dn, desc] of [['Finance & Accounts', 'Budget, payments and accounts'], ['HR & Administration', 'Recruitment, payroll and staff welfare'],
      ['Operation & Maintenance', 'Plant operation and upkeep'], ['Stores & Procurement', 'Purchasing and inventory']]) {
      const d = unit('department', dn, null, p, desc);
      depts[`${code}|${dn}`] = d;
      if (dn === 'Stores & Procurement') {
        const div = unit('division', 'Stores Division', null, d, 'Receipt, custody and issue of stores');
        const u = unit('unit', 'Central Stores', null, div, 'Main store');
        unit('section', 'Spares Section', null, u, 'Spare parts');
      }
      if (dn === 'Operation & Maintenance') {
        const div = unit('division', 'Maintenance', null, d, 'Electrical and mechanical maintenance');
        unit('unit', 'Electrical Maintenance', null, div, null);
        unit('unit', 'Mechanical Maintenance', null, div, null);
      }
      if (dn === 'Finance & Accounts') {
        const div = unit('division', 'Accounts', null, d, null);
        unit('unit', 'Payables', null, div, null);
      }
    }
  }

  for (const [no, l1, l2, bu] of [
    ['HR-01', 'Human Resources', 'Recruitment, Selection & Appointment', 'HR & Administration'],
    ['HR-02', 'Human Resources', 'Probation', 'HR & Administration'],
    ['HR-03', 'Human Resources', 'Payroll & Benefits', 'HR & Administration'],
    ['HR-04', 'Human Resources', 'Training', 'HR & Administration'],
    ['FIN-01', 'Finance', 'Budgeting & Budget Control', 'Finance & Accounts'],
    ['FIN-02', 'Finance', 'Vendor Payments', 'Finance & Accounts'],
    ['PRC-01', 'Procurement', 'Purchase Requisition & Tendering', 'Stores & Procurement'],
    ['PRC-02', 'Procurement', 'Inventory Issue & Control', 'Stores & Procurement'],
    ['OM-01', 'Operations', 'Preventive Maintenance', 'Operation & Maintenance'],
    ['IT-01', 'Information Technology', 'User Access Management', 'Corporate Office'],
  ]) db.processes.insert({ process_no: no, l1_process: l1, l2_process: l2, business_unit: bu, description: null, active: 1, created_at: t, updated_at: t });

  const hash = bcrypt.hashSync(DEMO_PASSWORD, 10);
  const user = (emp_id, first, last, role, designation, office, plantCode, deptName, email) => db.users.insert({
    emp_id, first_name: first, last_name: last, name: [first, last].filter(Boolean).join(' '), email, designation, office,
    plant_id: plants[plantCode].id, department_id: deptName ? depts[`${plantCode}|${deptName}`]?.id || null : null,
    role, password_hash: hash, must_change_password: 0, active: 1, created_at: t, updated_at: t,
  });
  const head = user('100001', 'Sonam', 'Dorji', 'AUDIT_HEAD', 'Internal Auditor Head', 'Internal Audit', 'CO', null, 'audit.head@example.com');
  const aud1 = user('100002', 'Pema', 'Choden', 'AUDITOR', 'Auditor', 'Internal Audit', 'CO', null, 'auditor1@example.com');
  user('100003', 'Tashi', 'Wangmo', 'AUDITOR', 'Auditor', 'Internal Audit', 'CO', null, 'auditor2@example.com');
  const ph1 = user('200001', 'Kinley', 'Tshering', 'PLANT_HEAD', 'Plant Head', 'Plant Office', 'CHP', null, 'ph.chhukha@example.com');
  const ph2 = user('200002', 'Ugyen', 'Namgyel', 'PLANT_HEAD', 'Plant Head', 'Plant Office', 'TALA', null, 'ph.tala@example.com');
  user('900001', 'Dechen', 'Wangdi', 'ADMIN', 'System Admin', 'HR', 'CO', null, 'hr.admin@example.com');
  user('004521', 'Karma', 'Wangchuk', 'EMPLOYEE', 'Stores In-charge', 'Stores', 'CHP', 'Stores & Procurement', 'karma.w@example.com');
  user('012345', 'Yeshi', 'Lhamo', 'EMPLOYEE', 'Dy. Manager', 'Stores', 'CHP', 'Stores & Procurement', 'yeshi.l@example.com');
  user('300001', 'Ngawang', 'Phuntsho', 'EMPLOYEE', 'Stores Officer', 'Stores', 'TALA', 'Stores & Procurement', 'ngawang.p@example.com');
  db.org_units.update(plants.CHP.id, { head_user_id: ph1.id });
  db.org_units.update(plants.TALA.id, { head_user_id: ph2.id });

  // Audit plan for the current financial year (risk register by process).
  const fy = lib.fyOf(new Date());
  for (const [no, risk, owner, l, i] of [
    ['HR-01', 'Unfair or non-transparent recruitment', 'HR Manager', 4, 4],
    ['HR-02', 'Probation reviews not completed on time', 'HR Officer', 3, 3],
    ['HR-03', 'Payroll errors or ghost employees', 'Finance & HR', 3, 5],
    ['FIN-02', 'Payments released before goods receipt', 'Finance Manager', 3, 4],
    ['PRC-01', 'Purchases split to avoid tendering', 'Procurement Head', 4, 3],
    ['PRC-02', 'Stores issued without approved requisition', 'Stores In-charge', 4, 4],
    ['OM-01', 'Maintenance schedules not followed', 'O&M Manager', 2, 5],
    ['IT-01', 'User access not reviewed', 'IT Manager', 3, 3],
  ]) {
    const p = lib.processByNo(no);
    const w = lib.weightOf(l, i);
    db.audit_plans.insert({ fy, process_no: no, l1_process: p.l1_process, l2_process: p.l2_process, business_unit: p.business_unit,
      key_risk: risk, process_owner: owner, likelihood: l, impact: i, weight: w.weight, risk: w.risk, upload_batch: 'seed', created_by: head.id, created_at: t });
  }
  void aud1;
  return { password: DEMO_PASSWORD };
}

if (require.main === module) {
  const store = require('./db');
  (async () => {
    await store.ready(); // connects to MySQL when DB_CLIENT=mysql
    if (process.argv.includes('--reset')) for (const c of COLLECTIONS) db[c].clear();
    if (db.users.count() > 0) {
      console.log('The data store already has users. Use "npm run seed -- --reset" to wipe it and load demo data.');
      await store.close();
      process.exit(1);
    }
    seed();
    await store.close(); // wait for every write to reach the database
    console.log(`Demo data loaded. Sign in with any demo Employee ID and password ${DEMO_PASSWORD}.`);
  })().catch((err) => { console.error(err.message); process.exit(1); });
}

/**
 * The System Admin account 000000 (edits the Data lists). Created once if missing, never changed afterwards.
 * First sign-in: password Aims@2026, which must be changed straight away.
 */
function ensureSystemAdmin() {
  if (db.users.findOne((u) => u.emp_id === '000000')) return;
  const co = db.org_units.findOne((u) => u.code === 'CO');
  const t = now();
  db.users.insert({ emp_id: '000000', first_name: 'System', last_name: 'Administrator', name: 'System Administrator', email: 'system.admin@example.com',
    designation: 'System Admin', office: 'Corporate Office', plant_id: co?.id || null, department_id: null, role: 'ADMIN',
    password_hash: bcrypt.hashSync('Aims@2026', 10), must_change_password: 1, active: 1, created_at: t, updated_at: t });
  console.log('Created the System Admin account 000000 (first password Aims@2026, must be changed at sign-in).');
}

module.exports = { seed, DEMO_PASSWORD, ensureSystemAdmin };
