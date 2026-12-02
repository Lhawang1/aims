'use strict';
const router = require('express').Router();
const fs = require('fs');
const { db } = require('../db');
const lib = require('../lib');
const files = require('../files');
const access = require('../access');
const { flash, forbidden, notFound } = require('../middleware');

const TYPES = ['pac', 'observation', 'external'];

router.get('/:id', (req, res) => {
  const a = db.attachments.get(req.params.id);
  if (!a) return notFound(res);
  if (!access.canAccessEntity(req.user, a.entity_type, a.entity_id)) return forbidden(res);
  const p = files.storedPath(a.stored_name);
  if (!fs.existsSync(p)) return notFound(res, 'The file is missing from storage.');
  lib.trail(req.user.id, 'attachment_downloaded', a.entity_type, a.entity_id, { attachment: a.id });
  if (req.query.view === '1' && /^(image\/|application\/pdf|text\/plain)/.test(a.mime || '')) {
    res.type(a.mime);
    res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.original_name)}`);
    res.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
    return res.sendFile(p);
  }
  res.download(p, a.original_name);
});

/** Upload extra evidence to a PAC, Observation or External Audit record. */
router.post('/:type/:id', files.evidence, (req, res) => {
  const { type, id } = req.params;
  let back = '/';
  try { const u = new URL(req.get('referer')); back = u.pathname + u.search; } catch { /* no referer */ }
  const discard = () => (req.files || []).forEach((f) => files.removeFile(f.filename));
  if (!TYPES.includes(type) || !access.canAccessEntity(req.user, type, id)) { discard(); return forbidden(res); }
  // Everyone can view an observation; only editors and its accountable people can add files to it.
  if (type === 'observation') {
    const o = db.observations.get(id);
    if (!access.canEditObservation(req.user) && !access.accountableStage(req.user, o).length) { discard(); return forbidden(res); }
  }
  if (req.uploadError) { flash(req, 'error', req.uploadError); return res.redirect(back); }
  if (!req.files?.length) { flash(req, 'error', 'Choose at least one file to upload.'); return res.redirect(back); }
  const saved = files.saveAttachments(type, id, req.files, req.user.id);
  lib.trail(req.user.id, 'attachments_uploaded', type, Number(id), { files: saved.map((s) => s.original_name) });
  flash(req, 'success', `${saved.length} file(s) uploaded.`);
  res.redirect(back);
});

module.exports = router;
