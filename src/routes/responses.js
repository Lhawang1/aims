'use strict';
/**
 * Management comments: Direct → Supervisory → Plant Head (FR-B8).
 * Figma "Direct / Supervisory / Plant Head Accountability Comment Dashboard" and "(edit)".
 * "Update Data" saves the comment and files and marks the user's status as Submitted.
 */
const router = require('express').Router();
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const mailer = require('../mailer');
const access = require('../access');
const { flash, forbidden, notFound } = require('../middleware');

const STAGES = ['direct', 'supervisory', 'plant_head'];
const NEXT = { direct: 'supervisory', supervisory: 'plant_head', plant_head: 'responded' };
const PREV_LABEL = { supervisory: 'Direct Accountability', plant_head: 'Supervisory Accountability' };
const TITLE = { direct: 'Direct Accountability Comment', supervisory: 'Supervisory Accountability Comment', plant_head: 'Plant Head Comment' };
const ROLE_TEXT = { direct: 'Direct Responsible person', supervisory: 'Supervisory Responsible person', plant_head: 'Plant Head' };

const responseOf = (o, stage) => db.responses.findOne((x) => x.observation_id === o.id && x.stage === stage);
const statusOf = (o, stage) => (responseOf(o, stage)?.submitted_at ? 'Submitted' : 'Pending');

function stageParam(req, res) {
  const s = req.params.stage;
  if (!STAGES.includes(s)) { notFound(res); return null; }
  return s;
}

router.get('/:stage', (req, res) => {
  const stage = stageParam(req, res);
  if (!stage) return;
  const list = db.observations.find((o) => access.accountableStage(req.user, o).includes(stage) && access.stageReached(o, stage))
    .map((o) => {
      const r = responseOf(o, stage);
      return { ...o, pac: db.pacs.get(o.pac_id) || {}, own: statusOf(o, stage), sup: statusOf(o, 'supervisory'), ph: statusOf(o, 'plant_head'),
        docs: r ? files.attachmentsOf('response', r.id).length : 0 };
    })
    .sort((a, b) => a.id - b.id);
  res.render('responses/index', { title: `${TITLE[stage]} Dashboard`, stage, list, heading: `${TITLE[stage]} Dashboard`, roleText: ROLE_TEXT[stage] });
});

function load(req, res) {
  const stage = stageParam(req, res);
  if (!stage) return null;
  const o = db.observations.get(req.params.id);
  if (!o) { notFound(res); return null; }
  if (!access.accountableStage(req.user, o).includes(stage)) { forbidden(res, `You are not the ${ROLE_TEXT[stage]} for this observation.`); return null; }
  if (!access.stageReached(o, stage)) { forbidden(res, `This comment opens after the ${PREV_LABEL[stage]} comment has been submitted.`); return null; }
  return { stage, o, r: responseOf(o, stage) };
}

router.get('/:stage/:id', (req, res) => {
  const ctx = load(req, res);
  if (!ctx) return;
  const { stage, o, r } = ctx;
  const others = STAGES.filter((s) => s !== stage).map((s) => {
    const x = responseOf(o, s);
    return { stage: s, r: x && x.submitted_at ? x : null, attachments: x && x.submitted_at ? files.attachmentsOf('response', x.id) : [] };
  });
  const a = lib.analysisOf(o.pac_id) || {};
  const note = stage === 'direct' ? a.direct_comment : stage === 'supervisory' ? a.supervisory_comment : null;
  res.render('responses/form', {
    title: TITLE[stage], heading: TITLE[stage], stage, o, r: r || {}, others, p: db.pacs.get(o.pac_id) || {}, a, note,
    editable: o.status === 'Open' && !r?.submitted_at, attachments: r ? files.attachmentsOf('response', r.id) : [],
  });
});

router.post('/:stage/:id', files.evidence, (req, res) => {
  const ctx = load(req, res);
  const discard = () => (req.files || []).forEach((f) => files.removeFile(f.filename));
  if (!ctx) { discard(); return; }
  const { stage, o } = ctx;
  let r = ctx.r;
  const back = `/responses/${stage}/${o.id}`;
  if (o.status !== 'Open' || r?.submitted_at) { discard(); return forbidden(res, 'This comment has already been submitted and can no longer be changed.'); }
  if (req.uploadError) { flash(req, 'error', req.uploadError); return res.redirect(back); }
  const comment = lib.rich.sanitize(req.body.comment);
  if (lib.rich.isEmpty(comment)) { discard(); flash(req, 'error', 'User Comment is required.'); return res.redirect(back); }
  if (r) r = db.responses.update(r.id, { comment, updated_at: now() });
  else r = db.responses.insert({ observation_id: o.id, stage, user_id: req.user.id, comment, submitted_at: null, updated_at: now() });
  files.saveAttachments('response', r.id, req.files, req.user.id);
  db.responses.update(r.id, { submitted_at: now() });
  const next = NEXT[stage];
  db.observations.update(o.id, { stage: next, updated_at: now() });
  lib.trail(req.user.id, 'response_submitted', 'observation', o.id, { stage, files: (req.files || []).length });

  const a = lib.analysisOf(o.pac_id) || {};
  const nextUser = next === 'supervisory' ? lib.user(a.supervisory_user_id) : next === 'plant_head' ? lib.user(a.plant_head_user_id) : null;
  if (nextUser) {
    mailer.queue({
      to: nextUser.email, subject: `Audit observation ${o.ref_no}: your comment is required`,
      text: `Dear ${nextUser.name},\n\nThe ${lib.STAGE_LABEL[stage]} comment for audit observation ${o.ref_no} "${o.title}" has been submitted. Your ${lib.STAGE_LABEL[next]} comment is now required:\n${config.appUrl}/responses/${next}/${o.id}`,
      relatedType: 'observation', relatedId: o.id, userId: req.user.id,
    });
  } else {
    mailer.queue({ to: lib.usersByRole('AUDIT_HEAD').map((h) => h.email), subject: `Audit observation ${o.ref_no}: all comments received`, text: `All three management comments for ${o.ref_no} "${o.title}" have been submitted.\n${config.appUrl}/observations/${o.id}`, relatedType: 'observation', relatedId: o.id, userId: req.user.id });
  }
  flash(req, 'success', nextUser ? `Comment submitted. ${nextUser.name} has been notified for the ${lib.STAGE_LABEL[next]} comment.` : 'Comment submitted. Internal Audit has been notified that all comments are in.');
  res.redirect(`/responses/${stage}`);
});

module.exports = router;
