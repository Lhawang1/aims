'use strict';
/** Record-level access rules (NFR 5.1: each user class sees only its records). */
const { db } = require('./db');
const lib = require('./lib');

const isStaff = (u) => lib.AUDIT_STAFF.includes(u?.role);

function isPlantHeadFor(u, plantId) {
  if (!u || u.role !== 'PLANT_HEAD') return false;
  const ph = lib.plantHeadOf(plantId);
  return (ph && ph.id === u.id) || u.plant_id === Number(plantId);
}

function canViewPac(u, pac) {
  if (!u || !pac || pac.archived) return false;
  if (pac.status === 'Draft') return pac.created_by === u.id;
  if (isStaff(u)) return true;
  if (pac.recipient_user_id === u.id) return true;
  if (['Analysis', 'Observation'].includes(pac.status)) {
    if (isPlantHeadFor(u, pac.plant_id)) return true;
    const a = lib.analysisOf(pac.id);
    if (a && [a.direct_user_id, a.supervisory_user_id, a.plant_head_user_id].includes(u.id)) return true;
  }
  return false;
}

function accountableStage(u, obs) {
  const a = lib.analysisOf(obs.pac_id);
  if (!a || !u) return [];
  const s = [];
  if (a.direct_user_id === u.id) s.push('direct');
  if (a.supervisory_user_id === u.id) s.push('supervisory');
  if (a.plant_head_user_id === u.id) s.push('plant_head');
  if (u.role === 'AUDIT_HEAD') s.push('audit_head');
  return s;
}

/** Response tabs (direct / supervisory) a user is named the accountable person for on any PAC analysis. */
function namedResponseStages(u) {
  if (!u) return [];
  const all = db.pac_analysis.find(() => true);
  const s = [];
  if (all.some((a) => a.direct_user_id === u.id)) s.push('direct');
  if (all.some((a) => a.supervisory_user_id === u.id)) s.push('supervisory');
  return s;
}

/** Observations and the Draft / Final reports are open to every signed-in user, read only. */
function canViewObservation(u, obs) {
  return Boolean(u && obs);
}

/** Who may edit Result and Conclusion and generate / edit Draft and Final reports: Internal Audit. */
const OBSERVATION_EDITORS = ['AUDIT_HEAD', 'AUDITOR'];
const canEditObservation = (u) => OBSERVATION_EDITORS.includes(u?.role);

function canViewExternal(u, e) {
  if (!u || !e) return false;
  return isStaff(u) || e.responsible_user_id === u.id || (e.all_plants ? u.role === 'PLANT_HEAD' : isPlantHeadFor(u, e.plant_id));
}

/** For attachments: can the user see (and add files to) this record? */
function canAccessEntity(u, type, id) {
  if (type === 'pac') return canViewPac(u, db.pacs.get(id));
  if (type === 'observation') return canViewObservation(u, db.observations.get(id));
  if (type === 'response') {
    const r = db.responses.get(id);
    return Boolean(r) && canViewObservation(u, db.observations.get(r.observation_id));
  }
  if (type === 'external') return canViewExternal(u, db.external_audits.get(id));
  return false;
}

/** Which stage order is reached. */
const STAGES = ['direct', 'supervisory', 'plant_head', 'audit_head', 'responded'];
const stageReached = (obs, stage) => STAGES.indexOf(obs.stage) >= STAGES.indexOf(stage);

module.exports = { isStaff, isPlantHeadFor, canViewPac, canViewObservation, canEditObservation, OBSERVATION_EDITORS, canViewExternal, canAccessEntity, accountableStage, namedResponseStages, STAGES, stageReached };
