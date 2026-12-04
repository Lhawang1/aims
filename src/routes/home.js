'use strict';
const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { db, now } = require('../db');
const lib = require('../lib');
const access = require('../access');
const dashboard = require('../dashboard');
const { flash, requireLogin } = require('../middleware');

// React dashboard: server copy of client/Dashboard.jsx (built by npm run build:client).
const React = require('react');
const { renderToString } = require('react-dom/server');
const { App: DashboardApp } = require('../ssr/Dashboard');

/** JSON that is safe inside <script type=application/json>: no </script>, <!--, or line separators can break out. */
const scriptJson = (v) => JSON.stringify(v).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const canSeeDashboard = (u) => access.isStaff(u);

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('login', { title: 'Sign in', next: req.query.next || '/', error: null, empId: '' });
});

router.post('/login', (req, res) => {
  const empId = String(req.body.emp_id || '').trim();
  const u = db.users.findOne((x) => x.emp_id === empId);
  const next = String(req.body.next || '/');
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/';
  if (!u || !u.active || !bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    lib.trail(u?.id, 'login_failed', 'user', u?.id, { emp_id: empId });
    return res.status(401).render('login', { title: 'Sign in', next: safeNext, error: 'Employee ID or password is incorrect.', empId });
  }
  req.session.uid = u.id;
  lib.trail(u.id, 'login', 'user', u.id);
  res.redirect(safeNext);
});

router.post('/logout', (req, res) => {
  if (req.user) lib.trail(req.user.id, 'logout', 'user', req.user.id);
  req.session = null;
  res.redirect('/login');
});

// ---- My Profile: every user edits their own name, email, designation and office.
// Personnel No, role and plant stay with DGPC Structure / Assign Roles because they decide what a user can see.
router.get('/account/profile', requireLogin, (req, res) => res.render('profile', { title: 'My Profile', u: req.user, errors: [] }));
router.post('/account/profile', requireLogin, (req, res) => {
  const b = req.body, first = String(b.first_name || '').trim(), last = String(b.last_name || '').trim();
  const d = { first_name: first, last_name: last || null, name: [first, last].filter(Boolean).join(' '), email: String(b.email || '').trim(),
    designation: String(b.designation || '').trim() || null, office: String(b.office || '').trim() || null };
  const errors = [];
  if (!first) errors.push('First Name is required.');
  if (!lib.isEmail(d.email)) errors.push('Enter a valid email address.');
  if (errors.length) return res.render('profile', { title: 'My Profile', u: { ...req.user, ...d }, errors });
  const before = Object.fromEntries(Object.keys(d).map((k) => [k, req.user[k] ?? null]));
  db.users.update(req.user.id, { ...d, updated_at: now() });
  lib.trail(req.user.id, 'profile_updated', 'user', req.user.id, { before, after: d });
  flash(req, 'success', 'Profile updated.');
  res.redirect('/account/profile');
});

router.get('/account/password', requireLogin, (req, res) => res.render('password', { title: 'Change password' }));

router.post('/account/password', requireLogin, (req, res) => {
  const { current, password, confirm } = req.body;
  if (!bcrypt.compareSync(String(current || ''), req.user.password_hash)) flash(req, 'error', 'Current password is incorrect.');
  else if (String(password || '').length < 8) flash(req, 'error', 'New password must be at least 8 characters.');
  else if (password !== confirm) flash(req, 'error', 'New password and confirmation do not match.');
  else if (password === current) flash(req, 'error', 'New password must be different from the current one.');
  else {
    db.users.update(req.user.id, { password_hash: bcrypt.hashSync(password, 10), must_change_password: 0, updated_at: now() });
    lib.trail(req.user.id, 'password_changed', 'user', req.user.id);
    flash(req, 'success', 'Password changed.');
    return res.redirect('/');
  }
  res.redirect('/account/password');
});

router.get('/', requireLogin, (req, res) => {
  const u = req.user;
  // Plant Heads only give the Plant Head Response (and apply for clearance), so that is their home page.
  if (u.role === 'PLANT_HEAD') return res.redirect('/responses/plant_head');
  // Employees: their Direct (or Supervisory) Response if they are named on a PAC, otherwise My Clearance.
  if (u.role === 'EMPLOYEE') { const s = access.namedResponseStages(u)[0]; return res.redirect(s ? `/responses/${s}` : '/clearance'); }
  const tasks = [];
  const add = (count, label, href) => count && tasks.push({ count, label, href });

  if (u.role === 'AUDIT_HEAD') {
    add(db.pacs.count((p) => p.status === 'Issued' && !p.archived), 'PACs awaiting your review', '/pacs');
    add(db.clearances.count((c) => c.status === 'Pending'), 'Audit clearance applications to review', '/clearance/admin');
    add(db.email_log.count((e) => e.status === 'Failed'), 'Emails that failed to send', '/emails?status=Failed');
    add(db.pacs.count((p) => p.status === 'Analysis' && !p.archived), 'PACs waiting for your analysis', '/analysis');
    add(db.observations.count((o) => o.status === 'Open' && !lib.draftGenerated(o)), 'Observations waiting for a Draft report', '/observations');
    add(db.observations.count((o) => o.status === 'Open' && o.stage === 'audit_head'), 'Responses waiting for your further comment', '/responses/audit_head');
    add(db.observations.count((o) => o.status === 'Open' && o.stage === 'responded'), 'Completed observations in Result and Conclusion', '/observations');
  }
  if (access.isStaff(u)) {
    add(db.pacs.count((p) => p.created_by === u.id && p.status === 'Draft' && !p.archived), 'Your draft PACs', '/pacs');
    if (u.role === 'AUDITOR') add(db.pacs.count((p) => p.status === 'Analysis' && !p.archived), 'PACs in analysis (Audit Head)', '/analysis');
  }
  for (const stage of ['direct', 'supervisory', 'plant_head']) {
    const n = db.observations.count((o) => o.status === 'Open' && o.stage === stage && lib.draftGenerated(o) && access.accountableStage(u, o).includes(stage));
    add(n, `Management responses due from you (${lib.STAGE_LABEL[stage]})`, `/responses/${stage}`);
  }
  const myClearances = db.clearances.find((c) => c.user_id === u.id).sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 3);

  // Audit staff and Plant Heads get the full audit dashboard (Figma "Audit Management Dashboard").
  if (canSeeDashboard(u)) {
    const data = dashboard.view(u, dashboard.pickFy(req.query.fy));
    const html = renderToString(React.createElement(DashboardApp, { initial: data }));
    return res.render('dashboard', { title: 'Dashboard', html, json: scriptJson(data) });
  }
  const admin = u.role === 'ADMIN' ? {
    users: db.users.count((x) => x.active), plants: db.org_units.count((x) => x.type === 'plant' && x.active),
    processes: db.processes.count((x) => x.active), failed: db.email_log.count((e) => e.status === 'Failed'),
  } : null;
  res.render('home', { title: 'Dashboard', tasks, myClearances, admin });
});

// JSON for the React dashboard's year switch. Same roles as the page: audit staff and Plant Heads.
router.get('/api/dashboard', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.user) return res.status(401).json({ error: 'Not signed in.' });
  if (req.user.must_change_password) return res.status(403).json({ error: 'Change your password first.' });
  if (!canSeeDashboard(req.user)) return res.status(403).json({ error: 'You do not have access to the audit dashboard.' });
  res.json(dashboard.view(req.user, dashboard.pickFy(req.query.fy)));
});

module.exports = router;
