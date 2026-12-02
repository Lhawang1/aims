'use strict';
const router = require('express').Router();
const { db } = require('../db');
const lib = require('../lib');
const { requireRole } = require('../middleware');

router.get('/', requireRole('AUDIT_HEAD', 'ADMIN'), (req, res) => {
  const q = req.query;
  const list = db.audit_trail.find((t) => (!q.entity || t.entity_type === q.entity) && (!q.user || String(t.user_id) === q.user) &&
    lib.inRange(t.at, q.from, q.to) && lib.matches(t, q.q, ['action', 'details']))
    .sort((a, b) => b.id - a.id).slice(0, 1000);
  const entities = [...new Set(db.audit_trail.all().map((t) => t.entity_type).filter(Boolean))].sort();
  res.render('trail', { title: 'Audit Trail', list, entities, users: lib.activeUsers() });
});

module.exports = router;
