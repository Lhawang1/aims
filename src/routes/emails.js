'use strict';
const router = require('express').Router();
const { db } = require('../db');
const lib = require('../lib');
const mailer = require('../mailer');
const { flash, requireRole, notFound } = require('../middleware');

const allowed = requireRole('AUDIT_HEAD', 'ADMIN');

router.get('/', allowed, (req, res) => {
  const q = req.query;
  const list = db.email_log.find((e) => (!q.status || e.status === q.status) && (!q.type || e.related_type === q.type) &&
    lib.matches(e, q.q, ['to_addr', 'cc', 'subject', 'last_error']))
    .sort((a, b) => b.id - a.id).slice(0, 500);
  const counts = Object.fromEntries(['Queued', 'Sending', 'Sent', 'Failed'].map((s) => [s, db.email_log.count((e) => e.status === s)]));
  res.render('emails/index', { title: 'Email Log', list, counts, smtp: mailer.smtpConfigured() });
});

router.get('/:id', allowed, (req, res) => {
  const e = db.email_log.get(req.params.id);
  if (!e) return notFound(res);
  res.render('emails/show', { title: `Email #${e.id}`, e });
});

router.post('/:id/retry', allowed, (req, res) => {
  const e = db.email_log.get(req.params.id);
  if (!e) return notFound(res);
  mailer.retry(e.id);
  lib.trail(req.user.id, 'email_retry', 'email', e.id);
  flash(req, 'success', `Email #${e.id} queued again.`);
  res.redirect('/emails');
});

module.exports = router;
