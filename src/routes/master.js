'use strict';
/** Master Entry (Figma "DGPC Structure", "Department Details", "Process No Mapping Data", "User Information Details"). */
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const excel = require('../excel');
const files = require('../files');
const { flash, requireRole, notFound } = require('../middleware');

// Every signed-in employee can view and edit the DGPC structure, plants, processes and user details.
// Only system roles stay with the System Admin and the Internal Auditor Head: otherwise any employee
// could make an account Audit Head and see every audit record.
const ROLE_EDITORS = ['ADMIN', 'AUDIT_HEAD'];
const roleEditorsOnly = requireRole(...ROLE_EDITORS);
router.use((req, res, next) => {
  res.locals.canEdit = true;
  res.locals.canAssignRoles = ROLE_EDITORS.includes(req.user?.role);
  if (req.path === '/roles') return roleEditorsOnly(req, res, next);
  return next();
});
const q = (req, res, k) => (res.locals.canEdit ? req.query[k] : undefined);

// ---------- DGPC structure (FR-D1): DGPC → Plant → Department → Division → Unit → Section ----------
const PREFIX = { dgpc: 'G', plant: 'P', department: 'D', division: 'V', unit: 'U', section: 'S' };

function structurePage(req, res, extra = {}) {
  const level = extra.level || (lib.ORG_LEVELS.includes(req.query.level) ? req.query.level : 'plant');
  const parentType = lib.ORG_PARENT[level];
  const rows = db.org_units.find((u) => u.type === level).sort((a, b) => a.id - b.id);
  const parents = parentType ? db.org_units.find((u) => u.type === parentType && u.active).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const pathOf = (u) => { const parts = []; let x = lib.unit(u.parent_id); while (x && x.type !== 'dgpc') { parts.unshift(x.name); x = lib.unit(x.parent_id); } return parts.join(' › '); };
  const edit = extra.edit !== undefined ? extra.edit : (q(req, res, 'edit') ? db.org_units.get(q(req, res, 'edit')) : null);
  res.render('master/structure', {
    title: extra.title || 'DGPC Structure', back: extra.back || '/master/structure', level, parentType, rows, parents, pathOf, PREFIX, users: lib.activeUsers(),
    edit, form: extra.form || {}, errors: extra.errors || {}, open: extra.open || (edit ? 'unit-edit' : null),
  });
}
router.get('/structure', (req, res) => structurePage(req, res));
// Plant Creation: the plant level of the structure on its own page, so it has its own sidebar entry.
const plantPage = (req, res, extra = {}) => structurePage(req, res, { level: 'plant', title: 'Plant Creation', back: '/master/plants', open: q(req, res, 'new') ? 'unit-add' : undefined, ...extra });
router.get('/plants', (req, res) => plantPage(req, res));
const backTo = (req, type) => (lib.safePath(req.body.back, '') === '/master/plants' && type === 'plant' ? '/master/plants' : `/master/structure?level=${type}`);

function unitData(b, type) {
  return {
    type, name: String(b.name || '').trim(), code: String(b.code || '').trim() || null, description: String(b.description || '').trim() || null,
    parent_id: lib.ORG_PARENT[type] ? Number(b.parent_id) || null : null, head_user_id: Number(b.head_user_id) || null,
  };
}
function validateUnit(d, id) {
  const e = {};
  const parentType = lib.ORG_PARENT[d.type];
  if (!d.name) e.name = 'Name is required.';
  if (parentType) {
    const parent = lib.unit(d.parent_id);
    if (!parent || parent.type !== parentType) e.parent_id = `Choose the ${lib.ORG_LABEL[parentType]}.`;
  }
  if (d.name && db.org_units.findOne((u) => u.id !== Number(id) && u.type === d.type && (u.parent_id || null) === (d.parent_id || null) && u.name.toLowerCase() === d.name.toLowerCase())) {
    e.name = parentType ? `This ${lib.ORG_LABEL[parentType]} already has a ${lib.ORG_LABEL[d.type].toLowerCase()} with this name.` : `A ${lib.ORG_LABEL[d.type].toLowerCase()} with this name already exists.`;
  }
  return e;
}

router.post('/structure', (req, res) => {
  const type = lib.ORG_LEVELS.includes(req.body.type) ? req.body.type : null;
  if (!type) return notFound(res);
  const d = unitData(req.body, type);
  const errors = validateUnit(d);
  if (Object.keys(errors).length) {
    const extra = { form: req.body, errors, open: 'unit-add', edit: null };
    if (backTo(req, type) === '/master/plants') return plantPage(req, res, extra);
    return structurePage(req, res, { ...extra, level: type });
  }
  const u = db.org_units.insert({ ...d, active: 1, created_at: now(), updated_at: now() });
  lib.trail(req.user.id, 'org_unit_created', 'org_unit', u.id, d);
  flash(req, 'success', `${lib.ORG_LABEL[type]} "${d.name}" added.`);
  res.redirect(backTo(req, type));
});

router.post('/structure/:id', (req, res) => {
  const u = db.org_units.get(req.params.id);
  if (!u) return notFound(res);
  const d = unitData(req.body, u.type);
  const errors = validateUnit(d, u.id);
  if (Object.keys(errors).length) {
    const extra = { form: req.body, errors, edit: u, open: 'unit-edit' };
    if (backTo(req, u.type) === '/master/plants') return plantPage(req, res, extra);
    return structurePage(req, res, { ...extra, level: u.type });
  }
  db.org_units.update(u.id, { ...d, active: req.body.active ? 1 : 0, updated_at: now() });
  lib.trail(req.user.id, 'org_unit_updated', 'org_unit', u.id, { before: u, after: d });
  flash(req, 'success', `${lib.ORG_LABEL[u.type]} "${d.name}" updated.`);
  res.redirect(backTo(req, u.type));
});

// ---------- Process No mapping (FR-D2) ----------
function processPage(req, res, extra = {}) {
  const list = db.processes.all().sort((a, b) => a.id - b.id);
  const businessUnits = [...new Set(db.org_units.find((u) => ['department', 'division', 'unit'].includes(u.type) && u.active).map((u) => u.name).concat(lib.plants().map((p) => p.name)))].sort();
  const edit = extra.edit !== undefined ? extra.edit : (q(req, res, 'edit') ? db.processes.get(q(req, res, 'edit')) : null);
  res.render('master/processes', { title: 'Process No Mapping Data', list, businessUnits, edit, form: extra.form || edit || {}, errors: extra.errors || {}, open: extra.open || (edit ? 'proc' : q(req, res, 'new') ? 'proc' : null) });
}
router.get('/processes', (req, res) => processPage(req, res));

function procData(b) {
  return { process_no: String(b.process_no || '').trim(), l1_process: String(b.l1_process || '').trim(), l2_process: String(b.l2_process || '').trim(), business_unit: String(b.business_unit || '').trim() };
}
function validateProc(d, id) {
  const e = {};
  if (!d.process_no) e.process_no = 'Process No is required.';
  else if (db.processes.findOne((p) => p.id !== Number(id) && p.process_no.toLowerCase() === d.process_no.toLowerCase())) e.process_no = `Process No "${d.process_no}" already exists. It must be unique.`;
  if (!d.l1_process) e.l1_process = 'L1 Process is required.';
  if (!d.l2_process) e.l2_process = 'L2 Process is required.';
  if (!d.business_unit) e.business_unit = 'Business Unit is required.';
  return e;
}
router.post('/processes', (req, res) => {
  const d = procData(req.body);
  const errors = validateProc(d);
  if (Object.keys(errors).length) return processPage(req, res, { form: d, errors, open: 'proc', edit: null });
  const p = db.processes.insert({ ...d, description: null, active: 1, created_at: now(), updated_at: now() });
  lib.trail(req.user.id, 'process_created', 'process', p.id, d);
  flash(req, 'success', `Process No ${d.process_no} added.`);
  res.redirect('/master/processes');
});
router.post('/processes/:id', (req, res) => {
  const p = db.processes.get(req.params.id);
  if (!p) return notFound(res);
  const d = procData(req.body);
  const errors = validateProc(d, p.id);
  if (Object.keys(errors).length) return processPage(req, res, { form: { ...p, ...d }, errors, open: 'proc', edit: p });
  db.processes.update(p.id, { ...d, updated_at: now() });
  lib.trail(req.user.id, 'process_updated', 'process', p.id, { before: p, after: d });
  flash(req, 'success', `Process No ${d.process_no} updated.`);
  res.redirect('/master/processes');
});

// ---------- User information (FR-D3..D5) ----------
function usersPage(req, res, result = null) {
  const list = db.users.all().sort((a, b) => a.emp_id.localeCompare(b.emp_id));
  res.render('master/users', { title: 'User Information Details', list, result });
}
router.get('/users', (req, res) => usersPage(req, res));

router.get('/users/template', async (req, res) => {
  const buf = await excel.template('users');
  res.attachment(excel.TEMPLATES.users.name).type('xlsx').send(Buffer.from(buf));
});

const ROLE_KEYS = Object.keys(lib.ROLES);
const plantByKey = (v) => { const k = String(v || '').trim().toLowerCase(); return lib.plants(false).find((p) => p.name.toLowerCase() === k || String(p.code || '').toLowerCase() === k) || null; };

router.post('/users/upload', files.excel, async (req, res) => {
  if (req.uploadError) { flash(req, 'error', req.uploadError); return res.redirect('/master/users'); }
  if (!req.file) { flash(req, 'error', 'Choose an Excel file (.xlsx) to upload.'); return res.redirect('/master/users'); }
  const parsed = await excel.parse(req.file.buffer, 'users');
  if (parsed.error) return usersPage(req, res, { file: req.file.originalname, imported: 0, errors: [{ row: '-', empId: '', name: '', errors: [parsed.error] }], rejected: true });

  const seen = new Map();
  const errors = [];
  let imported = 0;
  const hash = bcrypt.hashSync(config.defaultPassword, 10);
  for (const r of parsed.rows) {
    const e = [];
    const idCheck = lib.validateEmpId(r['Personnel No']);
    if (r._warn['Personnel No']) e.push(r._warn['Personnel No']);
    else if (!idCheck.ok) e.push(idCheck.error);
    const empId = idCheck.value;
    if (idCheck.ok && !r._warn['Personnel No']) {
      if (seen.has(empId)) e.push(`Personnel No ${empId} is duplicated in this file (also on row ${seen.get(empId)})`);
      else if (db.users.findOne((u) => u.emp_id === empId)) e.push(`Personnel No ${empId} already exists (not overwritten; edit that user instead)`);
      seen.set(empId, seen.get(empId) || r._row);
    }
    if (!r['First Name']) e.push('First Name is empty');
    if (!lib.isEmail(r['Email ID'])) e.push(`Email ID "${r['Email ID']}" is not a valid email address`);
    const plant = r.Plant ? plantByKey(r.Plant) : null;
    if (r.Plant && !plant) e.push(`Plant "${r.Plant}" was not found in the DGPC structure`);
    const status = (r.Status || 'Active').trim();
    if (!['Active', 'Inactive'].includes(status)) e.push(`Status "${r.Status}" must be Active or Inactive`);
    const role = (r.Role || 'EMPLOYEE').toUpperCase().replace(/\s+/g, '_');
    if (!res.locals.canAssignRoles && role !== 'EMPLOYEE') e.push(`Role "${r.Role}": only the System Admin or Internal Auditor Head can upload users with a role other than Employee`);
    if (!ROLE_KEYS.includes(role)) e.push(`Role "${r.Role}" must be one of ${ROLE_KEYS.join(', ')}`);
    // Password from the existing system: a bcrypt hash is kept as-is, plain text is hashed here.
    // Blank falls back to the default password, which must be changed at first sign-in.
    const pw = String(r.Password || '');
    const isBcrypt = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(pw);
    // Other hash formats (MD5/SHA hex, $1$, $5$, $6$, argon2…) can't be checked by AIMS: hashing them again would lock the user out.
    const otherHash = !isBcrypt && (/^\$[\w-]+\$.+\$/.test(pw) || /^([a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64}|[a-f0-9]{128})$/i.test(pw));
    if (otherHash) e.push('Password looks like a hash that AIMS cannot use (only bcrypt hashes starting $2a$, $2b$ or $2y$, or plain-text passwords, are supported)');
    if (e.length) { errors.push({ row: r._row, empId: r['Personnel No'], name: [r['First Name'], r['Last Name']].filter(Boolean).join(' '), errors: e }); continue; }
    const passwordHash = !pw ? hash : isBcrypt ? pw.replace(/^\$2y\$/, '$2a$') : bcrypt.hashSync(pw, 10);
    const u = db.users.insert({
      emp_id: empId, first_name: r['First Name'], last_name: r['Last Name'] || null, name: [r['First Name'], r['Last Name']].filter(Boolean).join(' '),
      email: r['Email ID'].trim(), designation: r.Designation || null, office: r.Office || null, plant_id: plant?.id || null, department_id: null,
      role, password_hash: passwordHash, must_change_password: pw ? 0 : 1, active: status === 'Active' ? 1 : 0, created_at: now(), updated_at: now(),
    });
    lib.trail(req.user.id, 'user_imported', 'user', u.id, { emp_id: empId });
    imported++;
  }
  lib.trail(req.user.id, 'user_upload', 'user', null, { file: req.file.originalname, imported, rejected: errors.length });
  const csv = ['Row,Personnel No,Name,Error', ...errors.flatMap((x) => x.errors.map((m) => [x.row, x.empId, x.name, m].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')))].join('\r\n');
  usersPage(req, res, { file: req.file.originalname, imported, errors, csv, valid: parsed.rows.length - errors.length });
});

function userData(b) {
  const first = String(b.first_name || '').trim(), last = String(b.last_name || '').trim();
  return { emp_id: String(b.emp_id || '').trim(), first_name: first, last_name: last || null, name: [first, last].filter(Boolean).join(' '),
    email: String(b.email || '').trim(), designation: String(b.designation || '').trim() || null, office: String(b.office || '').trim() || null,
    plant_id: Number(b.plant_id) || null, department_id: Number(b.department_id) || null, role: b.role };
}
function validateUser(d, id) {
  const e = [];
  const c = lib.validateEmpId(d.emp_id);
  if (!c.ok) e.push(c.error);
  else if (db.users.findOne((u) => u.emp_id === d.emp_id && u.id !== Number(id))) e.push(`Personnel No ${d.emp_id} is already used by another user.`);
  if (!d.first_name) e.push('First Name is required.');
  if (!lib.isEmail(d.email)) e.push('Enter a valid email address.');
  if (!ROLE_KEYS.includes(d.role)) e.push('Choose a role.');
  if (d.department_id && lib.plantOfUnit(d.department_id)?.id !== d.plant_id) e.push('The department does not belong to the selected plant.');
  return e;
}

router.get('/users/new', (req, res) => res.render('master/user-form', { title: 'Add user', u: { role: 'EMPLOYEE', active: 1 }, errors: [] }));
router.post('/users', (req, res) => {
  const d = userData(req.body);
  if (!res.locals.canAssignRoles) d.role = 'EMPLOYEE';
  const errors = validateUser(d);
  if (errors.length) return res.render('master/user-form', { title: 'Add user', u: d, errors });
  const u = db.users.insert({ ...d, password_hash: bcrypt.hashSync(config.defaultPassword, 10), must_change_password: 1, active: 1, created_at: now(), updated_at: now() });
  lib.trail(req.user.id, 'user_created', 'user', u.id, { emp_id: d.emp_id });
  flash(req, 'success', `User ${d.emp_id} added. They sign in with the default password and must change it.`);
  res.redirect('/master/users');
});
router.get('/users/:id', (req, res) => {
  const u = db.users.get(req.params.id);
  if (!u) return notFound(res);
  res.render('master/user-form', { title: `Edit ${u.name}`, u, errors: [] });
});
router.post('/users/:id', (req, res) => {
  const u = db.users.get(req.params.id);
  if (!u) return notFound(res);
  const d = userData(req.body);
  if (!res.locals.canAssignRoles) d.role = u.role;
  const errors = validateUser(d, u.id);
  if (u.id === req.user.id && d.role !== u.role) errors.push('You cannot change your own role.');
  if (errors.length) return res.render('master/user-form', { title: `Edit ${u.name}`, u: { ...u, ...d }, errors });
  const patch = { ...d, active: req.body.active || u.id === req.user.id ? 1 : 0, updated_at: now() };
  if (req.body.reset_password) Object.assign(patch, { password_hash: bcrypt.hashSync(config.defaultPassword, 10), must_change_password: 1 });
  db.users.update(u.id, patch);
  const { password_hash, ...before } = u;
  void password_hash;
  lib.trail(req.user.id, 'user_updated', 'user', u.id, { before, after: d, password_reset: Boolean(req.body.reset_password) });
  flash(req, 'success', `User ${d.emp_id} updated.${req.body.reset_password ? ' Password reset to the default.' : ''}`);
  res.redirect('/master/users');
});

// ---------- Assign roles: change the system role of many employees on one screen ----------
function rolesPage(req, res, extra = {}) {
  const list = db.users.all().sort((a, b) => a.emp_id.localeCompare(b.emp_id));
  res.render('master/roles', { title: 'Assign Roles', list, errors: extra.errors || [] });
}
router.get('/roles', (req, res) => rolesPage(req, res));
router.post('/roles', (req, res) => {
  const ids = lib.asArray(req.body.ids).map(Number);
  const bulkRole = req.body.bulk_role;
  const errors = [];
  const changes = [];
  if (req.body.action === 'bulk') {
    if (!ROLE_KEYS.includes(bulkRole)) errors.push('Choose the role to assign.');
    if (!ids.length) errors.push('Tick at least one employee.');
    for (const id of ids) changes.push([id, bulkRole]);
  } else {
    for (const u of db.users.all()) {
      const v = req.body[`role_${u.id}`];
      if (v !== undefined && v !== u.role) changes.push([u.id, v]);
    }
  }
  if (errors.length) return rolesPage(req, res, { errors });
  let done = 0;
  for (const [id, role] of changes) {
    const u = db.users.get(id);
    if (!u || u.role === role) continue;
    if (!ROLE_KEYS.includes(role)) { errors.push(`${u.name}: choose a valid role.`); continue; }
    if (u.id === req.user.id) { errors.push(`${u.name}: you cannot change your own role.`); continue; }
    db.users.update(u.id, { role, updated_at: now() });
    lib.trail(req.user.id, 'user_role_assigned', 'user', u.id, { emp_id: u.emp_id, before: u.role, after: role });
    done++;
  }
  if (errors.length) return rolesPage(req, res, { errors });
  flash(req, done ? 'success' : 'info', done ? `Role updated for ${done} employee(s).` : 'No roles were changed.');
  res.redirect('/master/roles');
});

module.exports = router;
