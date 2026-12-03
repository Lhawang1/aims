'use strict';
/** File uploads: evidence attachments (FR-B7), signatures, and Excel bulk uploads. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('./config');
const { db, now } = require('./db');

const EVIDENCE_EXT = ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.ppt', '.pptx', '.txt', '.jpg', '.jpeg', '.png', '.gif', '.zip', '.msg', '.eml'];
const IMAGE_EXT = ['.png', '.jpg', '.jpeg'];
const EXCEL_EXT = ['.xlsx'];

function uploader({ allowed, maxMb = config.maxUploadMb, memory = false }) {
  const storage = memory
    ? multer.memoryStorage()
    : multer.diskStorage({
      destination: (req, file, cb) => cb(null, config.uploadDir),
      filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname).toLowerCase()),
    });
  return multer({
    storage,
    limits: { fileSize: maxMb * 1024 * 1024, files: 20 },
    fileFilter: (req, file, cb) => {
      // Browsers send UTF-8 names that multer decodes as latin1.
      file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const ext = path.extname(file.originalname).toLowerCase();
      if (allowed.includes(ext)) return cb(null, true);
      const err = new Error(`"${file.originalname}" is not an allowed file type. Allowed: ${allowed.join(', ')}`);
      err.code = 'BAD_TYPE';
      cb(err);
    },
  });
}

/** Wrap a multer middleware so errors become a specific, user-readable flash (NFR 5.3). */
function handle(mw, fieldName, many) {
  const run = many ? mw.array(fieldName, 20) : mw.single(fieldName);
  return (req, res, next) => run(req, res, (err) => {
    if (!err) return next();
    let msg = err.message;
    if (err.code === 'LIMIT_FILE_SIZE') msg = `File is too large. The maximum size is ${config.maxUploadMb} MB.`;
    if (err.code === 'LIMIT_FILE_COUNT') msg = 'Too many files. Upload at most 20 at a time.';
    req.uploadError = msg;
    next();
  });
}

const evidence = handle(uploader({ allowed: EVIDENCE_EXT }), 'files', true);
const signature = handle(uploader({ allowed: IMAGE_EXT, maxMb: 2 }), 'signature', false);
const excel = handle(uploader({ allowed: EXCEL_EXT, maxMb: 10, memory: true }), 'file', false);
// Audit plan: the DGPC Word plan (Annexure I) or the Excel sheet.
const planFile = handle(uploader({ allowed: ['.docx', ...EXCEL_EXT], maxMb: 20, memory: true }), 'file', false);

function saveAttachments(entityType, entityId, files, userId) {
  return (files || []).map((f) => db.attachments.insert({
    entity_type: entityType, entity_id: Number(entityId), original_name: f.originalname, stored_name: f.filename,
    mime: f.mimetype, size: f.size, uploaded_by: userId, uploaded_at: now(),
  }));
}

const attachmentsOf = (entityType, entityId) =>
  db.attachments.find((a) => a.entity_type === entityType && a.entity_id === Number(entityId))
    .sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at));

const storedPath = (name) => path.join(config.uploadDir, path.basename(name));

function removeFile(name) {
  const p = storedPath(name);
  if (fs.existsSync(p)) fs.unlinkSync(p);
}

module.exports = { evidence, signature, excel, planFile, saveAttachments, attachmentsOf, storedPath, removeFile, EVIDENCE_EXT };
