'use strict';
/**
 * Management responses: Direct → Supervisory → Plant Head → Audit Head Further Comment.
 * - Each person submits once; after that their own response is locked for them.
 * - Supervisory can also edit the Direct response; the Plant Head can edit Direct and Supervisory.
 *   After the Plant Head submits, every response is locked.
 * - The Audit Head then views all three and adds a further comment, without editing theirs.
 * - Every submit and every edit is written to response_history (Response History, Audit Head only).
 */
const router = require('express').Router();
const config = require('../config');
const { db, now } = require('../db');
const lib = require('../lib');
const files = require('../files');
const mailer = require('../mailer');
const access = require('../access');
const { flash, forbidden, notFound, requireRole, engagement, sentEngagements } = require('../middleware');

const STAGES = ['direct', 'supervisory', 'plant_head', 'audit_head'];
const RESPONSE_STAGES = ['direct', 'supervisory', 'plant_head'];
const NEXT = { direct: 'supervisory', supervisory: 'plant_head', plant_head: 'audit_head', audit_head: 'responded' };
/** Earlier responses each stage may edit before submitting its own. */
const CAN_EDIT = { direct: [], supervisory: ['direct'], plant_head: ['direct', 'supervisory'], audit_head: [] };
const PREV_LABEL = { supervisory: 'Direct Response', plant_head: 'Supervisory Response', audit_head: 'Plant Head Response' };
const TITLE = { direct: 'Direct Response', supervisory: 'Supervisory Response', plant_head: 'Plant Head Response', audit_head: 'Audit Head Further Comment' };
const ROLE_TEXT = { direct: 'Direct Accountability person', supervisory: 'Supervisory Accountability person', plant_head: 'Plant Head', audit_head: 'Audit Head' };
const SHORT = { direct: 'Direct', supervisory: 'Supervisory', plant_head: 'Plant Head', audit_head: 'Audit Head' };

const responseOf = (o, stage) => db.responses.findOne((x) => x.observation_id === o.id && x.stage === stage);
const statusOf = (o, stage) => (responseOf(o, stage)?.submitted_at ? 'Submitted' : 'Pending');
const pacOf = (o) => db.pacs.get(o.pac_id) || {};

function history(o, r, action, by, byStage, oldComment, newComment) {
  db.response_history.insert({
    observation_id: o.id, response_id: r.id, response_stage: r.stage, action, by_user_id: by.id, by_stage: byStage,
    old_comment: oldComment ?? null, new_comment: newComment ?? null, at: now(),
  });
}

// ---- Response History: every submit and edit, Audit Head only ----
router.get('/history', requireRole('AUDIT_HEAD'), (req, res) => {
  const obsId = Number(req.query.observation) || null;
  const eng = engagement(req, res, sentEngagements());
  const list = db.response_history.find((h) => !obsId || h.observation_id === obsId)
    .sort((a, b) => b.id - a.id)
    .map((h) => { const o = db.observations.get(h.observation_id) || {}; return { ...h, o, pac: pacOf(o) }; })
    .filter((h) => obsId || !eng || h.pac.notification_id === eng);
  res.render('responses/history', { title: 'Response History', list, observation: obsId ? db.observations.get(obsId) : null, SHORT });
});

function stageParam(req, res) {
  const s = req.params.stage;
  if (!STAGES.includes(s)) { notFound(res); return null; }
  if (s === 'audit_head' && req.user.role !== 'AUDIT_HEAD') { forbidden(res, 'Only the Audit Head gives the further comment.'); return null; }
  return s;
}

router.get('/:stage', (req, res) => {
  const stage = stageParam(req, res);
  if (!stage) return;
  const list = db.observations.find((o) => access.accountableStage(req.user, o).includes(stage) && access.stageReached(o, stage) && lib.draftGenerated(o))
    .map((o) => {
      const r = responseOf(o, stage);
      const st = Object.fromEntries(STAGES.map((s) => [s, statusOf(o, s)]));
      return { ...o, pac: pacOf(o), own: st[stage], st, docs: r ? files.attachmentsOf('response', r.id).length : 0 };
    })
    .sort((a, b) => lib.pacOrder(a.pac, b.pac));
  // Engagements offered here: only the ones this person has something in.
  const mine = [...new Set(list.map((o) => o.pac.notification_id).filter(Boolean))].map((id) => db.notifications.get(id)).filter(Boolean);
  const eng = engagement(req, res, mine);
  const shown = list.filter((o) => !eng || o.pac.notification_id === eng);
  res.render('responses/index', { title: TITLE[stage], stage, list: shown, heading: TITLE[stage], roleText: ROLE_TEXT[stage], SHORT, STAGES });
});

function load(req, res) {
  const stage = stageParam(req, res);
  if (!stage) return null;
  const o = db.observations.get(req.params.id);
  if (!o) { notFound(res); return null; }
  if (!access.accountableStage(req.user, o).includes(stage)) { forbidden(res, `You are not the ${ROLE_TEXT[stage]} for this observation.`); return null; }
  if (!lib.draftGenerated(o)) { forbidden(res, 'The Draft report for this observation has not been generated yet. Responses open once Internal Audit generates it and sends it to the Finance Head and Plant Head.'); return null; }
  if (!access.stageReached(o, stage)) { forbidden(res, `This opens after the ${PREV_LABEL[stage]} has been submitted.`); return null; }
  return { stage, o, r: responseOf(o, stage) };
}

router.get('/:stage/:id', (req, res) => {
  const ctx = load(req, res);
  if (!ctx) return;
  const { stage, o, r } = ctx;
  const editable = o.status === 'Open' && !r?.submitted_at;
  const others = STAGES.filter((s) => s !== stage && (s !== 'audit_head' || stage === 'audit_head')).map((s) => {
    const x = responseOf(o, s);
    const submitted = Boolean(x && x.submitted_at);
    return { stage: s, label: TITLE[s], r: submitted ? x : null, by: submitted ? lib.userName(x.user_id) : null, attachments: submitted ? files.attachmentsOf('response', x.id) : [],
      canEdit: editable && submitted && CAN_EDIT[stage].includes(s) };
  });
  const a = lib.analysisOf(o.pac_id) || {};
  const note = stage === 'direct' ? a.direct_comment : stage === 'supervisory' ? a.supervisory_comment : null;
  const draft = lib.draftReportOf(o);
  res.render('responses/form', {
    title: TITLE[stage], heading: TITLE[stage], stage, o, r: r || {}, others, p: pacOf(o), a, note, draft,
    editable, attachments: r ? files.attachmentsOf('response', r.id) : [], canEditList: CAN_EDIT[stage].map((s) => TITLE[s]),
  });
});

/** The draft report that was emailed for this observation, for the people responding to it. */
router.get('/:stage/:id/draft', (req, res) => {
  const ctx = load(req, res);
  if (!ctx) return;
  const rep = lib.draftReportOf(ctx.o);
  if (!rep || !require('fs').existsSync(rep.file_path)) return notFound(res, 'The draft report file is missing.');
  res.download(rep.file_path, rep.file_name);
});

router.post('/:stage/:id', files.evidence, (req, res) => {
  const ctx = load(req, res);
  const discard = () => (req.files || []).forEach((f) => files.removeFile(f.filename));
  if (!ctx) { discard(); return; }
  const { stage, o } = ctx;
  let r = ctx.r;
  const back = `/responses/${stage}/${o.id}`;
  if (o.status !== 'Open' || r?.submitted_at) { discard(); return forbidden(res, 'You have already submitted this. It can no longer be changed.'); }
  if (o.stage !== stage) { discard(); return forbidden(res, 'This step is already complete; responses are locked.'); }
  if (req.uploadError) { flash(req, 'error', req.uploadError); return res.redirect(back); }
  const comment = lib.rich.sanitize(req.body.comment);
  const ownLabel = stage === 'audit_head' ? 'Further Comment' : 'Your response';
  if (lib.rich.isEmpty(comment)) { discard(); flash(req, 'error', `${ownLabel} is required.`); return res.redirect(back); }

  // Edits to earlier responses (Supervisory → Direct; Plant Head → Direct and Supervisory).
  const edits = [];
  for (const s of CAN_EDIT[stage]) {
    const key = `edit_${s}`;
    if (!(key in req.body)) continue;
    const prev = responseOf(o, s);
    if (!prev?.submitted_at) continue;
    const text = lib.rich.sanitize(req.body[key]);
    if (lib.rich.isEmpty(text)) { discard(); flash(req, 'error', `${TITLE[s]} cannot be left empty. Undo your change or enter text.`); return res.redirect(back); }
    if (text !== prev.comment) edits.push({ prev, s, text });
  }
  for (const { prev, s, text } of edits) {
    db.responses.update(prev.id, { comment: text, edited_by: req.user.id, edited_at: now(), updated_at: now() });
    history(o, prev, 'Edited', req.user, stage, prev.comment, text);
    lib.trail(req.user.id, 'response_edited', 'observation', o.id, { stage: s, by_stage: stage });
  }

  if (r) r = db.responses.update(r.id, { comment, updated_at: now() });
  else r = db.responses.insert({ observation_id: o.id, stage, user_id: req.user.id, comment, submitted_at: null, updated_at: now() });
  files.saveAttachments('response', r.id, req.files, req.user.id);
  r = db.responses.update(r.id, { submitted_at: now() });
  history(o, r, 'Submitted', req.user, stage, null, comment);
  const next = NEXT[stage];
  db.observations.update(o.id, { stage: next, updated_at: now() });
  lib.trail(req.user.id, 'response_submitted', 'observation', o.id, { stage, files: (req.files || []).length, edited: edits.map((e) => e.s) });

  const a = lib.analysisOf(o.pac_id) || {};
  const link = (s) => `${config.appUrl}/responses/${s}/${o.id}`;
  if (next === 'supervisory' || next === 'plant_head') {
    const nextUser = next === 'supervisory' ? lib.user(a.supervisory_user_id) : lib.user(a.plant_head_user_id);
    const may = CAN_EDIT[next].map((s) => TITLE[s]).join(' and ');
    mailer.queue({
      to: nextUser?.email, subject: `Audit observation ${o.ref_no}: your ${TITLE[next]} is required`,
      text: `Dear ${nextUser?.name},\n\nThe ${TITLE[stage]} for audit observation ${o.ref_no} "${o.title}" has been submitted. Your ${TITLE[next]} is now required. You may also edit the ${may} before you submit.\n${link(next)}`,
      relatedType: 'observation', relatedId: o.id, userId: req.user.id,
    });
    flash(req, 'success', `Submitted. ${nextUser?.name || 'The next person'} has been notified for the ${TITLE[next]}.`);
  } else if (next === 'audit_head') {
    mailer.queue({
      to: lib.usersByRole('AUDIT_HEAD').map((h) => h.email).filter(Boolean), subject: `Audit observation ${o.ref_no}: ready for your further comment`,
      text: `All three responses (Direct, Supervisory and Plant Head) for ${o.ref_no} "${o.title}" have been submitted and are now locked.\nPlease give the Audit Head Further Comment: ${link('audit_head')}`,
      relatedType: 'observation', relatedId: o.id, userId: req.user.id,
    });
    flash(req, 'success', 'Submitted. All responses are now locked and sent to the Audit Head for further comment.');
  } else {
    flash(req, 'success', `Further comment saved. ${o.ref_no} is complete and listed in Result and Conclusion.`);
  }
  res.redirect(`/responses/${stage}`);
});

module.exports = router;
