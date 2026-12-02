'use strict';
/** Topbar search across the records the signed-in user is allowed to see. */
const router = require('express').Router();
const { db } = require('../db');
const lib = require('../lib');
const access = require('../access');

router.get('/', (req, res) => {
  const q = String(req.query.q || '').trim();
  const u = req.user;
  const groups = [];
  if (q.length >= 2) {
    const staff = access.isStaff(u);
    const add = (label, items) => items.length && groups.push({ label, items: items.slice(0, 25), more: Math.max(0, items.length - 25) });
    add('PACs', db.pacs.find((p) => !p.archived && access.canViewPac(u, p) && lib.matches(p, q, ['pac_no', 'title', (x) => lib.rich.toText(x.condition_text)]))
      .map((p) => ({ href: access.isStaff(u) ? `/pacs/${p.id}` : `/analysis/${p.id}`, ref: p.pac_no, title: p.title, meta: `${lib.unitName(p.plant_id)} · ${p.status}` })));
    add('Observations', db.observations.find((o) => access.canViewObservation(u, o) && lib.matches(o, q, ['ref_no', 'title']))
      .map((o) => ({ href: `/observations/${o.id}`, ref: o.ref_no, title: o.title, meta: `${lib.unitName(o.plant_id)} · ${o.status}` })));
    add('External audit', db.external_audits.find((e) => !e.archived && access.canViewExternal(u, e) && lib.matches(e, q, ['ref_no', 'auditing_org', 'observation', 'para']))
      .map((e) => ({ href: `/external/${e.id}`, ref: e.ref_no, title: e.observation, meta: `${e.auditing_org} · ${e.year} · ${e.para} · ${e.status}` })));
    if (staff) {
      add('Audit plan', db.audit_plans.find((p) => lib.matches(p, q, ['process_no', 'key_risk', 'l1_process', 'l2_process', 'process_owner']))
        .map((p) => ({ href: `/plans?q=${encodeURIComponent(p.process_no)}`, ref: p.process_no, title: p.key_risk, meta: `FY ${lib.fyLabel(p.fy)} · ${p.l2_process}` })));
    }
    if (['ADMIN', 'AUDIT_HEAD'].includes(u.role)) {
      add('Users', db.users.find((x) => lib.matches(x, q, ['emp_id', 'name', 'email']))
        .map((x) => ({ href: `/master/users/${x.id}`, ref: x.emp_id, title: x.name, meta: `${lib.ROLES[x.role]} · ${lib.unitName(x.plant_id)}` })));
    }
  }
  res.render('search', { title: 'Search', q, groups });
});

module.exports = router;
