'use strict';
/** Dropdown Data (under DGPC Structure): the System Admin and Audit Head add, renames, reorders and removes the options of the dropdown lists. */
const express = require('express');
const lookups = require('../lookups');
const lib = require('../lib');
const { flash, requireRole, notFound } = require('../middleware');

const router = express.Router();
router.use(requireRole('ADMIN', 'AUDIT_HEAD'));

const keyOf = (req, res) => { const k = req.params.list; if (!lookups.LISTS[k]) { notFound(res, 'There is no such list.'); return null; } return k; };
const done = (req, res, key, err, ok) => { flash(req, err ? 'error' : 'success', err || ok); res.redirect(req.body.back === 'index' ? '/data' : `/data/${key}`); };

router.get('/', (req, res) => {
  const all = Object.fromEntries(Object.keys(lookups.LISTS).map((k) => [k, lookups.list(k)]));
  res.render('data/index', { title: 'Dropdown Data', lists: lookups.LISTS, all });
});

router.get('/:list', (req, res) => {
  const key = keyOf(req, res); if (!key) return;
  res.render('data/list', { title: lookups.LISTS[key].label, key, L: lookups.LISTS[key], lists: lookups.LISTS, rows: lookups.list(key), edit: Number(req.query.edit) || null });
});

router.post('/:list', (req, res) => {
  const key = keyOf(req, res); if (!key) return;
  const err = lookups.add(key, req.body.value, req.body.label);
  if (!err) lib.trail(req.user.id, 'lookup_added', 'lookup', null, { list: key, value: req.body.value, label: req.body.label });
  done(req, res, key, err, `Added to ${lookups.LISTS[key].label}.`);
});

router.post('/:list/:id', (req, res) => {
  const key = keyOf(req, res); if (!key) return;
  const err = lookups.rename(key, Number(req.params.id), req.body.value, req.body.label);
  if (!err) lib.trail(req.user.id, 'lookup_renamed', 'lookup', Number(req.params.id), { list: key, value: req.body.value, label: req.body.label });
  done(req, res, key, err, 'Option updated. Records that used the old name now show the new one.');
});

router.post('/:list/:id/delete', (req, res) => {
  const key = keyOf(req, res); if (!key) return;
  const err = lookups.remove(key, Number(req.params.id));
  if (!err) lib.trail(req.user.id, 'lookup_removed', 'lookup', Number(req.params.id), { list: key });
  done(req, res, key, err, 'Option removed.');
});

router.post('/:list/:id/move', (req, res) => {
  const key = keyOf(req, res); if (!key) return;
  lookups.move(key, Number(req.params.id), req.body.dir === 'up' ? -1 : 1);
  res.redirect(`/data/${key}`);
});

module.exports = router;
