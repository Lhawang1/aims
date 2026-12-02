'use strict';
const crypto = require('crypto');
const { db } = require('./db');
const lib = require('./lib');

// Changes on every restart so browsers fetch fresh CSS/JS after an update.
const ASSET_V = Date.now().toString(36);

function loadUser(req, res, next) {
  const s = req.session;
  if (!s.csrf) s.csrf = crypto.randomBytes(18).toString('hex');
  req.user = s.uid ? db.users.get(s.uid) : null;
  if (req.user && !req.user.active) { req.user = null; s.uid = null; }
  res.locals.user = req.user;
  res.locals.csrf = s.csrf;
  res.locals.lib = lib;
  res.locals.orgName = require('./config').orgName;
  res.locals.path = req.path;
  res.locals.query = req.query;
  res.locals.navCounts = req.user ? navCounts(req.user) : {};
  res.locals.icon = require('./icons').icon;
  res.locals.assetV = ASSET_V;
  res.locals.flash = s.flash || [];
  s.flash = [];
  next();
}

/** Sidebar badges: items waiting on this user. */
function navCounts(u) {
  const c = {};
  if (u.role === 'AUDIT_HEAD') {
    c['/notifications'] = db.clearances.count((x) => x.status === 'Pending');
    c['/clearance/admin'] = c['/notifications'];
    c['/pacs'] = db.pacs.count((p) => p.status === 'Issued' && !p.archived);
    c['/emails'] = db.email_log.count((e) => e.status === 'Failed');
  }
  for (const stage of ['direct', 'supervisory', 'plant_head']) {
    const n = db.observations.count((o) => {
      if (o.status !== 'Open' || o.stage !== stage || !lib.draftGenerated(o)) return false;
      const a = lib.analysisOf(o.pac_id);
      return a && a[{ direct: 'direct_user_id', supervisory: 'supervisory_user_id', plant_head: 'plant_head_user_id' }[stage]] === u.id;
    });
    if (n) c[`/responses/${stage}`] = n;
  }
  if (u.role === 'AUDIT_HEAD') {
    c['/analysis'] = db.pacs.count((p) => p.status === 'Analysis' && !p.archived);
    c['/responses/audit_head'] = db.observations.count((o) => o.status === 'Open' && o.stage === 'audit_head');
  }
  return c;
}

function flash(req, type, msg) {
  req.session.flash = [...(req.session.flash || []), { type, msg }];
}

/** CSRF: token in body (forms), query string (multipart forms) or header (XHR). */
function csrf(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // Multipart bodies are parsed later by multer, so those forms carry the token in the query string.
  const token = req.body?._csrf || req.query._csrf || req.get('x-csrf-token');
  if (token && token === req.session.csrf) return next();
  res.status(403).render('error', { title: 'Session expired', message: 'Your form session expired. Go back, refresh the page and try again.' });
}

function requireLogin(req, res, next) {
  if (!req.user) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  if (req.user.must_change_password && !['/account/password', '/logout'].includes(req.path)) {
    return res.redirect('/account/password');
  }
  next();
}

/**
 * Plant Heads only give the Plant Head Response and apply for their own clearance; every other page is refused.
 * (Files attached to the observations they respond to stay reachable through /attachments, which checks access itself.)
 */
const PLANT_HEAD_PATHS = ['/responses/plant_head', '/clearance', '/attachments', '/account', '/logout'];
function plantHeadGate(req, res, next) {
  if (req.user?.role !== 'PLANT_HEAD') return next();
  const p = req.path;
  const ok = PLANT_HEAD_PATHS.some((x) => p === x || p.startsWith(`${x}/`)) && !p.startsWith('/clearance/admin');
  if (ok) return next();
  forbidden(res, 'Plant Heads can only give the Plant Head Response and apply for audit clearance.');
}

const requireRole = (...roles) => (req, res, next) => {
  if (req.user && roles.includes(req.user.role)) return next();
  forbidden(res);
};

function forbidden(res, message = 'You do not have access to this page.') {
  res.status(403).render('error', { title: 'Access denied', message });
}
function notFound(res, message = 'The record you are looking for does not exist.') {
  res.status(404).render('error', { title: 'Not found', message });
}

const isStaff = (u) => u && lib.AUDIT_STAFF.includes(u.role);
const isHead = (u) => u && u.role === 'AUDIT_HEAD';

module.exports = { loadUser, flash, csrf, requireLogin, plantHeadGate, requireRole, forbidden, notFound, isStaff, isHead };
