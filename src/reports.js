'use strict';
/** Generated documents, saved to the DMS folder (DMS_PATH). */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');
const config = require('./config');
const { db, now } = require('./db');
const lib = require('./lib');

const INK = '#1b2a3a';
const MUTED = '#5b6b7b';
const ACCENT = '#0f5c4d';

function dmsFile(folder, name) {
  const dir = path.join(config.dmsDir, folder, String(new Date().getFullYear()));
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name.replace(/[^\w.\- ]+/g, '_'));
}

function pdfTo(file, build, opts = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', ...(opts.layout ? { layout: opts.layout } : {}), ...(opts.margins ? { margins: opts.margins } : { margin: 56 }), bufferPages: true, info: { Producer: 'AIMS', Creator: 'AIMS' } });
    const out = fs.createWriteStream(file);
    out.on('finish', () => resolve(file));
    out.on('error', reject);
    doc.pipe(out);
    build(doc);
    const range = doc.bufferedPageRange();
    if (opts.footer !== false) for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.fontSize(8).fillColor(MUTED).text(`AIMS · ${config.orgName} · Page ${i + 1} of ${range.count}`,
        56, doc.page.height - 40, { width: doc.page.width - 112, align: 'center', lineBreak: false });
    }
    doc.end();
  });
}

function letterhead(doc, title, subtitle) {
  doc.fillColor(ACCENT).fontSize(10).font('Helvetica-Bold').text(config.orgName.toUpperCase());
  doc.fillColor(MUTED).font('Helvetica').fontSize(9).text('Internal Audit Department');
  doc.moveDown(0.4);
  doc.strokeColor(ACCENT).lineWidth(1.5).moveTo(56, doc.y).lineTo(doc.page.width - 56, doc.y).stroke();
  doc.moveDown(1.2);
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(16).text(title);
  if (subtitle) doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(subtitle);
  doc.moveDown(1);
}

function field(doc, label, value) {
  if (!value) return;
  doc.font('Helvetica-Bold').fontSize(9).fillColor(MUTED).text(label.toUpperCase());
  doc.font('Helvetica').fontSize(10.5).fillColor(INK).text(String(value), { paragraphGap: 8 });
}

function kv(doc, rows) {
  const x = 56, w = doc.page.width - 112;
  for (const [k, v] of rows) {
    const y = doc.y;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(MUTED).text(k, x, y, { width: 150 });
    doc.font('Helvetica').fillColor(INK).text(String(v ?? ''), x + 160, y, { width: w - 160 });
    doc.moveDown(0.35);
  }
  doc.x = x;
}

// ---------- Module A: engagement letter ----------
function engagementLetter(n) {
  const file = dmsFile('engagement-letters', `Audit_Notification_${n.id}.pdf`);
  const auditor = lib.user(n.auditor_id);
  return pdfTo(file, (doc) => {
    letterhead(doc, 'Audit Engagement Letter', `Engagement Reference ${lib.engagementLabel(n)} · ${lib.fmtDate(new Date())}`);
    doc.font('Helvetica').fontSize(10.5).fillColor(INK);
    const owners = lib.plantOwners(n.plant_id).map((u) => [u.name, u.designation].filter(Boolean).join(', '));
    doc.text(`To: ${owners.length ? owners.join('; ') : 'The Plant Head'}`);
    doc.text(lib.unitName(n.plant_id));
    doc.moveDown();
    doc.font('Helvetica-Bold').text(`Subject: Audit engagement for financial year ${lib.fyLabel(n.fy)}`);
    doc.moveDown();
    kv(doc, [
      ['Audit period', `${lib.fmtDate(n.start_date)} to ${lib.fmtDate(n.end_date)}`],
      ['Auditor', auditor ? `${auditor.name}, ${auditor.designation || 'Auditor'}` : ''],
      ['Processes', (n.process_nos || []).map((no) => { const p = lib.processByNo(no); return p ? `${no} ${p.l2_process}` : no; }).join(', ') || 'As per the approved audit plan'],
      ...(n.remarks ? [['Remarks', n.remarks]] : []),
    ]);
    doc.moveDown();
    doc.font('Helvetica').fontSize(10.5).text(`The Internal Audit Department will audit ${lib.unitName(n.plant_id)} during the period above as per the approved audit plan for ${lib.fyLabel(n.fy)}. You are requested to extend the necessary cooperation and make the relevant records and personnel available to the auditor.`, { paragraphGap: 6 });
    doc.moveDown(2);
    if (n.signature_path && fs.existsSync(n.signature_path)) {
      try { doc.image(n.signature_path, { fit: [140, 60] }); } catch { /* unreadable image: skip */ }
    }
    doc.text(lib.user(n.created_by)?.name || '');
    doc.fillColor(MUTED).text('Head, Internal Audit');
  });
}

// Module B (Draft / Final report) is at the end of this file: it uses the font helpers of Module E.
const T = (html) => lib.rich.toText(html);

// ---------- Module C: follow-up report (external + internal) ----------
/**
 * Follow-up report (Excel): external audit paras + internal audit observations.
 * scope: { label: 'FY 2026-27 Q2 (Oct – Dec)' or 'Engagement CHP-2026(...)', tag: file-name part }.
 * The older call form followupReport(fy, quarter, externals, internals) still works.
 */
async function followupReport(fy, quarter, externals, internals) {
  let scope;
  if (typeof fy === 'object' && fy) { scope = fy; internals = externals; externals = quarter; }
  else scope = { label: `${lib.fyLabel(fy)} ${quarter} (${lib.QUARTER_MONTHS[quarter]})`, tag: `${lib.fyLabel(fy)}_${quarter}` };
  const file = dmsFile('follow-up-reports', `Follow-up_${String(scope.tag).replace(/[^\w\-]+/g, '_')}_${Date.now()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'AIMS';
  const header = (ws) => {
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF014421' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.eachRow((r) => { r.alignment = { vertical: 'top', wrapText: true }; });
  };
  const ex = wb.addWorksheet('External audit');
  ex.columns = [
    { header: 'Observation No', key: 'ref', width: 16 }, { header: 'Observation(s)', key: 'obs', width: 50 }, { header: 'Para', key: 'para', width: 12 },
    { header: 'Auditing Org.', key: 'org', width: 16 }, { header: 'Year', key: 'year', width: 8 }, { header: 'Plant', key: 'plant', width: 20 },
    { header: "Auditor's Comments", key: 'comments', width: 50 }, { header: 'Management Response', key: 'resp', width: 50 }, { header: 'Status', key: 'status', width: 14 },
  ];
  for (const e of externals) {
    ex.addRow({ ref: e.ref_no, obs: e.observation, para: e.para, org: e.auditing_org, year: e.year, plant: lib.extPlantName(e),
      comments: T(e.auditor_comments), resp: T(e.management_response), status: e.status });
  }
  header(ex);
  const ia = wb.addWorksheet('Internal audit');
  ia.columns = [
    { header: 'ID', key: 'ref', width: 22 }, { header: 'Engagement Reference', key: 'eng', width: 30 }, { header: 'Plant', key: 'plant', width: 20 }, { header: 'Heading', key: 'title', width: 44 },
    { header: 'Risk', key: 'risk', width: 10 }, { header: 'Direct response', key: 'd', width: 40 }, { header: 'Supervisory response', key: 's', width: 40 },
    { header: 'Plant Head response', key: 'p', width: 40 }, { header: 'Stage', key: 'stage', width: 24 }, { header: 'Status', key: 'status', width: 10 },
  ];
  for (const o of internals) {
    const a = lib.analysisOf(o.pac_id) || {};
    const r = (stage) => db.responses.findOne((x) => x.observation_id === o.id && x.stage === stage && x.submitted_at);
    const pac = db.pacs.get(o.pac_id) || {};
    ia.addRow({ ref: o.ref_no, eng: lib.engagementLabel(lib.engagementOf(pac.notification_id)), plant: lib.unitName(o.plant_id), title: o.title, risk: a.risk || '',
      d: T(r('direct')?.comment), s: T(r('supervisory')?.comment), p: T(r('plant_head')?.comment), stage: lib.STAGE_LABEL[o.stage], status: o.status });
  }
  header(ia);
  const sum = wb.addWorksheet('Summary');
  sum.addRows([
    ['Follow-up report', scope.label], ['Generated', lib.fmtDateTime(now())], [],
    ['External paras', externals.length], ['External paras still standing', externals.filter((e) => e.status !== 'Para Dropped').length],
    ['Internal observations', internals.length], ['Internal observations open', internals.filter((o) => o.status === 'Open').length],
  ]);
  sum.getColumn(1).width = 30; sum.getColumn(1).font = { bold: true }; sum.getColumn(2).width = 30;
  await wb.xlsx.writeFile(file);
  return file;
}

// ---------- Module E: clearance certificate (DGPC "Internal Audit Clearance" letter format) ----------
const LETTERHEAD = path.join(config.root, 'assets', 'dgpc-letterhead.png');
// The DGPC format uses Consolas. It ships with Windows; elsewhere fall back to the built-in Courier.
const WIN_FONTS = path.join(process.env.WINDIR || 'C:\Windows', 'Fonts');
const CONSOLAS = { regular: 'consola.ttf', bold: 'consolab.ttf', italic: 'consolai.ttf', boldItalic: 'consolaz.ttf' };
const COURIER = { regular: 'Courier', bold: 'Courier-Bold', italic: 'Courier-Oblique', boldItalic: 'Courier-BoldOblique' };
function clearanceFonts(doc) {
  const ok = Object.values(CONSOLAS).every((f) => fs.existsSync(path.join(WIN_FONTS, f)));
  for (const [k, f] of Object.entries(CONSOLAS)) doc.registerFont(`clr-${k}`, ok ? path.join(WIN_FONTS, f) : COURIER[k]);
}
const longDate = (d) => { const x = new Date(d); return `${String(x.getDate()).padStart(2, '0')}-${x.toLocaleString('en-GB', { month: 'long' })}-${x.getFullYear()}`; };

/**
 * Justified paragraph built from runs: [text, style]. style 1 = bold + underlined, a font name = that font, none = regular.
 * pdfkit cannot justify text that changes font mid-line, so words are measured and placed by hand.
 */
function justified(doc, runs, x, y, width, size, lineHeight) {
  const fontOf = (st) => (st === 1 ? 'clr-bold' : st || 'clr-regular');
  // Split into words; a word may span runs (e.g. "1836,Senior"), spaces separate words.
  const words = []; let cur = [];
  runs.forEach(([text, st], id) => {
    for (const piece of String(text).split(/( )/)) {
      if (piece === ' ') { if (cur.length) words.push(cur); cur = []; } else if (piece) cur.push({ t: piece, st, id });
    }
  });
  if (cur.length) words.push(cur);
  doc.fontSize(size);
  const w = (word) => word.reduce((n, r) => n + doc.font(fontOf(r.st)).widthOfString(r.t), 0);
  const space = doc.font('clr-regular').widthOfString(' ');
  const lines = []; let line = [], lw = 0;
  for (const word of words) {
    const ww = w(word);
    if (line.length && lw + space + ww > width) { lines.push({ line, lw }); line = []; lw = 0; }
    lw += (line.length ? space : 0) + ww; line.push({ word, ww });
  }
  if (line.length) lines.push({ line, lw, last: true });
  lines.forEach(({ line: ln, lw: total, last }, i) => {
    const gap = !last && ln.length > 1 ? space + (width - total) / (ln.length - 1) : space;
    let cx = x;
    const under = []; // [runId, x0, x1]: one continuous underline per bold run on this line, spaces included
    for (const { word, ww } of ln) {
      let rx = cx;
      for (const r of word) {
        doc.font(fontOf(r.st)).fontSize(size).text(r.t, rx, y + i * lineHeight, { lineBreak: false });
        const rw = doc.widthOfString(r.t);
        if (r.st === 1) {
          const prev = under[under.length - 1];
          if (prev && prev[0] === r.id) prev[2] = rx + rw; else under.push([r.id, rx, rx + rw]);
        }
        rx += rw;
      }
      cx += ww + gap;
    }
    const uy = y + i * lineHeight + size * 1.02;
    for (const [, x0, x1] of under) doc.save().lineWidth(size / 14).strokeColor('#000').moveTo(x0, uy).lineTo(x1, uy).stroke().restore();
  });
  return y + lines.length * lineHeight;
}

function clearanceCertificate(c) {
  const u = lib.user(c.user_id) || {};
  const file = dmsFile('clearance-certificates', `${c.clearance_no}.pdf`);
  const issued = longDate(c.decided_at);
  const purpose = c.purpose === 'Other' && c.purpose_detail ? c.purpose_detail : c.purpose;
  const dept = u.department_id ? lib.unitName(u.department_id) : '_';
  const office = (u.plant_id ? lib.unitName(u.plant_id) : u.office) || '_';
  const X = 72, W = 595.28 - 144, SIZE = 12, LINE = 20.5;
  return pdfTo(file, (doc) => {
    clearanceFonts(doc);
    if (fs.existsSync(LETTERHEAD)) doc.image(LETTERHEAD, 114, 28.5, { width: 450 });
    doc.fillColor('#000');
    doc.font('clr-bold').fontSize(SIZE).text(`Audit Clearance No:${c.clearance_no}`, X, 150, { lineBreak: false });
    doc.text(issued, X, 150, { width: W, align: 'right' });
    doc.text('Internal Audit Clearance', X, 191, { width: W, align: 'center' });

    // Body: plain text with the particulars in bold and underlined, justified like the DGPC letter.
    justified(doc, [
      ['The Internal Audit Division is pleased to issue the Internal Audit Clearance to '], [u.name || '_', 1],
      [' bearing Employee No. '], [u.emp_id || '_', 1], [','], [u.designation || '_', 1],
      [' of '], [dept, 1], [','], [office, 1], [' for processing '], [purpose, 1],
      [' as there is no outstanding or adverse report as on '], [issued, 1],
      [' as per the record of the Internal Audit Division of DGPC.'],
    ], X, 234, W, SIZE, LINE);

    doc.font('clr-regular').fontSize(SIZE).text('Head,Internal Audit,DGPC', X, 412, { lineBreak: false });
    doc.font('clr-bold').text('Note:', X, 465, { lineBreak: false });
    justified(doc, [['a) This Clearance is valid for six month from the date of issue.']], X, 495, W, SIZE, LINE);
    justified(doc, [['b) The Audit Clearance Certificate is based on Audit Reports issued as of date.']], X, 495 + LINE, W, SIZE, LINE);
    justified(doc, [
      ['Disclaimer:', 'clr-boldItalic'],
      [' This is a computer generated document and no signature is required. This document shall be governed by the provisions stipulated in the e-account undertaking agreed upon by the authorized employee of DGPC.', 'clr-italic'],
    ], X, 732, W, 10.4, 11.6);
  }, { margins: { top: 20, bottom: 20, left: 72, right: 72 }, footer: false });
}

// ---------- Module B: Draft / Final Internal Audit Report (DGPC format) ----------
// Landscape A4 in the layout of the DGPC "Draft Internal Audit Report": cover letter on the letterhead,
// title page, introduction / objectives / scope, risk legend, one three-column page per observation
// (finding | root cause, implications, recommendations, accountability | risk, management response),
// coverage and conclusion, then the annexure list. WIN_FONTS and LETTERHEAD are defined further down.
const LOGO = path.join(config.root, 'public', 'dgpc-logo.jpg');
const GARA = { regular: 'GARA.TTF', bold: 'GARABD.TTF', italic: 'GARAIT.TTF' };
const TIMES = { regular: 'Times-Roman', bold: 'Times-Bold', italic: 'Times-Italic' };
function reportFonts(doc) {
  const ok = Object.values(GARA).every((f) => fs.existsSync(path.join(WIN_FONTS, f)));
  for (const [k, f] of Object.entries(GARA)) doc.registerFont(`rp-${k}`, ok ? path.join(WIN_FONTS, f) : TIMES[k]);
}
const RISK_FILL = { High: '#ff0000', Medium: '#ffff00', Low: '#008000' };
const monthYear = (d) => new Date(d).toLocaleString('en-GB', { month: 'long', year: 'numeric' });
const letterDate = (d) => new Date(d).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const dayMonthYear = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const paras = (txt) => String(txt || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
const person = (id) => { const u = lib.user(id); return u ? `${u.name} (${u.emp_id})` : ''; };
const firstText = (list, key) => { for (const o of list) { const t = T(o[key]); if (t) return t; } return ''; };

// Page geometry in points (landscape A4, 842 x 595).
const PW = 841.89, PH = 595.28, LX = 63.5, RX = 789.5, CW = RX - LX;
const COLS = [{ x: 63.5, w: 265.5 }, { x: 335.5, w: 231 }, { x: 573, w: 216.5 }];
const TOP1 = 78, TOPN = 40, BOTTOM = 550, PAD = 5, SIZE = 9.5;
const LANDSCAPE = { size: 'A4', layout: 'landscape', margins: { top: 20, bottom: 10, left: 40, right: 40 } };

/** Text blocks: measured, then flowed down a column and onto continuation pages. */
const BULLET = /^[•◦\-–]\s+/;
function blocksFor(text, { bullets = true } = {}) {
  return paras(text).map((p) => (bullets && BULLET.test(p) ? { t: 'li', text: p.replace(BULLET, '') } : { t: 'p', text: p }));
}
function measure(doc, b, w) {
  if (b.t === 'chip') return 28;
  if (b.t === 'gap') return b.h;
  if (b.t === 'h') return doc.font('rp-bold').fontSize(SIZE + 0.5).heightOfString(b.text, { width: w }) + 2;
  if (b.t === 'li') return doc.font('rp-regular').fontSize(SIZE).heightOfString(b.text, { width: w - 18, align: 'justify' }) + 2;
  return doc.font(b.bold ? 'rp-bold' : 'rp-regular').fontSize(SIZE).heightOfString(b.text, { width: w, align: b.bold ? 'left' : 'justify' }) + 6;
}
function flow(doc, blocks, w) {
  const pages = [[]];
  let y = TOP1 + PAD;
  blocks.forEach((b, i) => {
    const h = measure(doc, b, w - 2 * PAD);
    // Keep a heading on the same page as the block after it.
    const need = b.t === 'h' && blocks[i + 1] ? h + measure(doc, blocks[i + 1], w - 2 * PAD) : h;
    if (y + need > BOTTOM - PAD && pages[pages.length - 1].length) { pages.push([]); y = TOPN + PAD; }
    pages[pages.length - 1].push({ b, y, h });
    y += h;
  });
  return pages;
}
function drawBlock(doc, b, x, y, w) {
  doc.fillColor('#1b1b1b');
  if (b.t === 'chip') {
    const half = w / 2;
    doc.rect(x, y, half, 18).fill('#d9d9d9');
    doc.rect(x + half, y, half, 18).fill(b.fill);
    doc.fillColor('#000').font('rp-bold').fontSize(SIZE - 0.5);
    doc.text(b.label, x, y + 4.5, { width: half, align: 'center', lineBreak: false });
    doc.text(b.value || '-', x + half, y + 4.5, { width: half, align: 'center', lineBreak: false });
  } else if (b.t === 'h') {
    doc.font('rp-bold').fontSize(SIZE + 0.5).text(b.text, x, y, { width: w });
  } else if (b.t === 'li') {
    doc.circle(x + 9, y + SIZE * 0.55, 1.9).lineWidth(0.6).strokeColor('#1b1b1b').stroke();
    doc.fillColor('#1b1b1b').font('rp-regular').fontSize(SIZE).text(b.text, x + 18, y, { width: w - 18, align: 'justify' });
  } else if (b.t === 'p') {
    doc.font(b.bold ? 'rp-bold' : 'rp-regular').fontSize(SIZE).text(b.text, x, y, { width: w, align: b.bold ? 'left' : 'justify' });
  }
}

function observationPages(doc, item, n) {
  const cols = item.columns.map((blocks, c) => flow(doc, blocks, COLS[c].w));
  const count = Math.max(...cols.map((p) => p.length));
  for (let pg = 0; pg < count; pg++) {
    doc.addPage(LANDSCAPE);
    if (pg === 0) {
      doc.rect(LX, 41, CW, 35).fill('#c4d79b');
      doc.fillColor('#000').font('rp-bold').fontSize(SIZE + 1).text(`${n}. ${item.title}`, LX + 3, 47, { width: CW - 6, height: 26, ellipsis: true });
    }
    const top = pg === 0 ? TOP1 : TOPN;
    const last = pg === count - 1;
    const used = Math.max(...cols.map((p) => { const ps = p[pg] || []; const e = ps[ps.length - 1]; return e ? e.y + e.h : top; }));
    const bottom = count === 1 || !last ? BOTTOM : Math.max(used + PAD, top + 30);
    COLS.forEach((c) => doc.rect(c.x, top, c.w, bottom - top).fill('#f1f1f1'));
    cols.forEach((p, ci) => (p[pg] || []).forEach(({ b, y }) => drawBlock(doc, b, COLS[ci].x + PAD, y, COLS[ci].w - 2 * PAD)));
  }
}

function prose(doc, heading, text) {
  if (doc.y > PH - 90) { doc.addPage(LANDSCAPE); doc.y = 50; }
  if (heading) { doc.font('rp-bold').fontSize(10.5).fillColor('#1b1b1b').text(heading, LX, doc.y, { width: CW }); doc.moveDown(0.5); }
  for (const b of blocksFor(text)) {
    if (doc.y > PH - 50) { doc.addPage(LANDSCAPE); doc.y = 50; }
    if (b.t === 'li') {
      const y = doc.y;
      doc.circle(LX + 15, y + 5.5, 1.9).fill('#1b1b1b');
      doc.font('rp-regular').fontSize(10).fillColor('#1b1b1b').text(b.text, LX + 24, y, { width: CW - 24, align: 'justify' });
    } else {
      doc.font('rp-regular').fontSize(10).fillColor('#1b1b1b').text(b.text, LX, doc.y, { width: CW, align: 'justify', paragraphGap: 6 });
    }
  }
  doc.moveDown(0.8);
}
function greyBar(doc, text, y) {
  doc.rect(LX, y, CW, 20).fill('#cccccc');
  doc.fillColor('#000').font('rp-bold').fontSize(10).text(text, LX, y + 5.5, { width: CW, align: 'center', lineBreak: false });
}

/** Letter reference, e.g. DGPC/IA/MHP/2026/0001: running number per report kind, plant and year. */
function nextRefNo(kind, plantId) {
  const year = String(new Date().getFullYear());
  const n = db.reports.count((r) => {
    if (r.kind !== kind || !String(r.created_at || '').startsWith(year)) return false;
    try { return String(JSON.parse(r.params_json || '{}').plant_id) === String(plantId); } catch { return false; }
  }) + 1;
  return `DGPC/IA/${lib.unitCode(plantId)}/${year}/${String(n).padStart(4, '0')}`;
}

/**
 * kind: 'Draft' | 'Final' | 'PAC Draft'.
 * items: [{ title, condition, criteria, rootCause, risk, implication, recommendation, direct, supervisory,
 *           responses: [{ label, text }], annexures: [{ id, name }], columns }]
 * params: { plant_id, from, to, latest, ref_no, observations (source of report-level introduction/scope text) }.
 */
/** The editable text sections of a Draft / Final report: saved edits first, then the observations' own text, then the DGPC standard wording. */
const REPORT_SECTIONS = [
  ['introduction', 'Introduction'], ['objectives', 'Objectives'], ['scope', 'Scope'], ['executive_summary', 'Executive Summary'],
  ['coverage', 'Coverage and limitations of the review'], ['scope_limitations', 'Scope Limitations'], ['conclusion', 'Conclusion'],
];
function reportText(kind, params) {
  const plant = lib.unitName(params.plant_id) || 'All plants';
  const today = new Date();
  const period = `${monthYear(params.from)} to ${monthYear(params.to)}`;
  const src = params.observations || [];
  const base = {
    introduction: firstText(src, 'introduction') ||
      `As part of the Annual Internal Audit plan ${today.getFullYear()}, the Internal Audit Unit conducted an audit of ${plant} for the period between ${period}. This report records the results of the internal audit findings and recommendations, looking at possible ways in which the controls and operations could be improved to address the identified weaknesses in control and increase the adequacy, efficiency, and effectiveness of controls. The matters raised in this report are only those that have come to our attention arising from our audit that we believe need to be brought to your attention. It is not a comprehensive record of all the matters arising, and we cannot be held responsible for reporting all risks and all internal control weaknesses. The maintenance of effective control measures remains the responsibility of management and not that of Internal Audit.`,
    objectives: firstText(src, 'objective') || [
      'The objectives of the audit were to:',
      '• Review the reliability and integrity of financial and operating information and the means used to identify, measure, classify, and report such information.',
      '• Review the systems established to ensure compliance with policies, plans, procedures, laws, and regulations that could have a significant impact on operations and report whether the organization complies.',
      '• Review the means of safeguarding assets and, as appropriate, verify the existence of such assets.',
      '• Review and appraise the economy and efficiency with which resources and assets are acquired, employed, and protected.',
      '• Review operations or programs to ascertain whether results are consistent with established objectives and goals and whether the operations or programs are being carried out as planned.',
      '• Monitor and evaluate the effectiveness of the organization\'s risk management system.',
    ].join('\n'),
    scope: firstText(src, 'scope') || [
      `All transactions effected during the period ${period}. Where applicable, data pertaining to earlier and later periods were used to establish and corroborate trends and control gaps.`,
      'It includes:', '• Human Resource Management', '• Procurement (Works, Goods, and Services)', '• Finance and Accounts',
      '• Compliance with Policies, Procedures, and Contracts', '• Project execution and implementations',
    ].join('\n'),
    executive_summary: firstText(src, 'executive_summary'),
    coverage: firstText(src, 'coverage_limitation') ||
      `This report is primarily based on data analysis and testing of transactions effected during the period ${period}. However, where applicable, we have also used data pertaining to earlier and later periods to establish and corroborate trends and control gaps.`,
    scope_limitations: 'The identification of the issues in the report is mainly based on the review of records, sample verification of documents/ transactions, and physical observation of the events. As the basis of sample selection is purely judgmental in view of the time available, the outcome of the analysis may not be exhaustive and represent all possibilities, though the audit team applied care and skill expected of a reasonable, prudent, and competent internal auditor to cover the major eventualities. Therefore, it needs to be recognized that Internal Audit Activity coverage cannot guarantee to detect all errors, systems, or control weaknesses, or indeed identify all the opportunities for improvements in management arrangements that might exist. Accordingly, only reasonable and not absolute assurance is provided.',
    conclusion: firstText(src, 'conclusion') || 'In conclusion, the audit was conducted in accordance with the applicable auditing standards and covered key operational, financial, and compliance areas of the entity. The implementation of the recommendations provided in this report will enhance control mechanisms, improve efficiency, and support better governance. Management\'s timely attention to these matters will be essential in ensuring continuous improvement and sustained compliance.',
  };
  const edited = params.text || {};
  for (const [k] of REPORT_SECTIONS) if (typeof edited[k] === 'string' && edited[k].trim()) base[k] = edited[k].trim();
  return base;
}

function auditReport(kind, items, params, fileName) {
  const final = kind === 'Final';
  const docName = final ? 'Final Internal Audit Report' : 'Draft Internal Audit Report';
  const plant = lib.unitName(params.plant_id) || 'All plants';
  const file = dmsFile(kind === 'PAC Draft' ? 'pac-draft-reports' : `${kind.toLowerCase()}-reports`, fileName);
  const today = new Date();
  const todayIso = today.toISOString().slice(0, 10);
  const due = params.latest && params.latest > todayIso ? params.latest : new Date(today.getTime() + 15 * 86400000);
  const head = lib.usersByRole('AUDIT_HEAD')[0];
  const ph = lib.plantHeadOf(params.plant_id);
  const period = `${monthYear(params.from)} to ${monthYear(params.to)}`;
  const src = params.observations || [];
  const annex = [];
  const seen = new Set();
  items.forEach((it) => (it.annexures || []).forEach((a) => { if (!seen.has(a.id)) { seen.add(a.id); annex.push(a); } }));

  const text = reportText(kind, params);
  return pdfTo(file, (doc) => {
    reportFonts(doc);
    const LL = 136, LW = 570;

    // 1. Cover letter on the DGPC letterhead
    if (fs.existsSync(LETTERHEAD)) doc.image(LETTERHEAD, LL, 18, { width: LW });
    doc.fillColor('#000').font('rp-bold').fontSize(11.5).text(params.ref_no || '', LL, 128, { lineBreak: false });
    doc.text(letterDate(today), LL, 128, { width: LW, align: 'right' });
    doc.font('rp-regular').fontSize(11).text([ph?.designation ? `The ${ph.designation}` : 'The Plant Head', plant, 'DGPC', 'Bhutan'].join('\n'), LL, 165, { width: LW });
    doc.font('rp-bold').text('Subject:', LL, 240, { lineBreak: false });
    doc.text(docName, LL + 55, 240, { lineBreak: false });
    doc.font('rp-regular').text('Sir/Madam,', LL, 268, { width: LW });
    doc.moveDown(0.8);
    const letter = [
      `Please find herewith the ${docName} of ${plant}, DGPC for the period from ${period}.`,
      final ? 'The management responses received have been incorporated in this report.'
        : `The management response should be submitted latest by ${dayMonthYear(due)} to be incorporated in the final audit report.`,
      `We are grateful to the staff of ${plant} for the support and co-operation extended to us during the course of audit.`,
    ];
    for (const l of letter) doc.text(l, LL, doc.y, { width: LW, align: 'justify', paragraphGap: 9 });
    doc.moveDown(1.2);
    doc.text('Thanking You', LL, doc.y, { paragraphGap: 9 });
    doc.text('Yours faithfully,', LL, doc.y, { paragraphGap: 9 });
    doc.text(head?.name || '', LL, doc.y);
    doc.text('Head, Internal Audit', LL, doc.y);
    if (head?.email) {
      doc.text('Email: ', LL, doc.y, { continued: true }).fillColor('#1a0dab').text(head.email, { link: `mailto:${head.email}`, underline: true });
    }
    doc.fillColor('#000').font('rp-bold').fontSize(11).text('DRUK GREEN POWER CORPORATION LIMITED', LL, 528, { width: LW, align: 'center', lineBreak: false });
    doc.font('rp-regular').fontSize(10.5).text('CORPORATE OFFICE: Post Box 1351, Thimphu, Bhutan  PABX +975-2-336413/4  Fax +975-2-336417  Web: www.drukgreen.bt',
      LL - 30, 543, { width: LW + 60, align: 'center', lineBreak: false });

    // 2. Title page
    doc.addPage(LANDSCAPE);
    if (fs.existsSync(LOGO)) { try { doc.image(LOGO, 520, 50, { fit: [190, 90], align: 'right' }); } catch { /* unreadable image: skip */ } }
    doc.fillColor('#000').font('rp-bold').fontSize(24).text(final ? 'FINAL INTERNAL AUDIT REPORT' : 'INTERNAL AUDIT REPORT', 0, 282, { width: PW, align: 'center' });
    doc.fontSize(15).text(plant, 0, 322, { width: PW, align: 'center' });
    if (!final) doc.font('rp-italic').fontSize(11).fillColor('#555').text('Draft', 0, 346, { width: PW, align: 'center' });

    // 3. Introduction, objectives, scope
    doc.addPage(LANDSCAPE);
    doc.y = 50;
    prose(doc, 'Introduction', text.introduction);
    prose(doc, 'Objectives', text.objectives);
    prose(doc, 'Scope', text.scope);
    if (text.executive_summary) prose(doc, 'Executive Summary', text.executive_summary);

    // 4. Risk legend
    doc.addPage(LANDSCAPE);
    greyBar(doc, 'Risk Rating & Priority', 97);
    [['High', 'Major operational issues and financial impact that should ideally be addressed within the next 3 months.'],
      ['Medium', 'Major operational issues and significant financial impact that should ideally be addressed within the next 3 - 6 months.'],
      ['Low', 'Observations that do not indicate any serious control lapses but should be taken up within the next 6 - 12 months for process improvement.']]
      .forEach(([r, t], i) => {
        const y = 149 + i * 21;
        doc.rect(LX + 1, y, 48, i === 2 ? 31 : 19).fill(RISK_FILL[r]);
        doc.fillColor('#000').font('rp-bold').fontSize(10).text(r, LX + 1, y + 4.5, { width: 48, align: 'center', lineBreak: false });
        doc.text(t, LX + 75, y + 4.5, { width: CW - 75, align: 'justify' });
      });

    // 5. One page (or more, when the text runs over) per observation
    items.forEach((it, i) => observationPages(doc, it, i + 1));

    // 6. Coverage, limitations and conclusion
    doc.addPage(LANDSCAPE);
    doc.y = 50;
    prose(doc, 'Coverage and limitations of the review', text.coverage);
    prose(doc, 'Scope Limitations', text.scope_limitations);
    prose(doc, 'Conclusion', text.conclusion);

    // 7. Annexure: every file attached to the included PACs and observations
    doc.addPage(LANDSCAPE);
    greyBar(doc, 'Annexure', 30);
    doc.y = 80;
    if (!annex.length) doc.font('rp-italic').fontSize(10).fillColor('#555').text('No annexures attached.', LX, doc.y);
    annex.forEach((a, i) => {
      doc.font('rp-bold').fontSize(10).fillColor('#000').text(`${i + 1}) `, LX, doc.y, { continued: true })
        .fillColor('#1a0dab').text(a.name, { link: `${config.appUrl}/attachments/${a.id}`, underline: true });
    });
    doc.moveDown(2.5);
    doc.font('rp-bold').fontSize(9.5).fillColor('#000').text('Disclaimer: ', LX, doc.y, { continued: true, width: CW })
      .font('rp-italic').text('This is a computer generated document and no signature is required. This document shall be governed by the provisions stipulated in the e-account undertaking agreed upon by the authorized employee of DGPC.');
  }, { layout: 'landscape', margins: { top: 20, bottom: 10, left: 40, right: 40 }, footer: false });
}

/** The three columns of one observation page, in the order of the DGPC report. */
function columnsOf(it) {
  const c1 = blocksFor(it.condition);
  if (it.criteria) c1.push({ t: 'gap', h: 4 }, { t: 'h', text: 'Criteria:' }, ...blocksFor(it.criteria));
  const impl = blocksFor(it.implication, { bullets: false });
  const recs = blocksFor(it.recommendation).map((b) => ({ ...b, t: 'li' }));
  const c2 = [{ t: 'chip', label: 'Root Cause Type', value: it.rootCause, fill: '#80bfbf' },
    { t: 'h', text: 'Implications:' }, ...(impl.length ? impl : [{ t: 'p', text: '-' }]),
    { t: 'gap', h: 4 }, { t: 'h', text: 'Recommendations:' }, { t: 'gap', h: 3 }, ...(recs.length ? recs : [{ t: 'p', text: '-' }]), { t: 'gap', h: 6 }];
  if (it.direct) c2.push({ t: 'h', text: 'Direct Accountabilities:' }, { t: 'p', text: it.direct });
  if (it.supervisory) c2.push({ t: 'h', text: 'Supervisory Accountabilities:' }, { t: 'p', text: it.supervisory });
  const c3 = [{ t: 'chip', label: 'Risk Level', value: it.risk, fill: RISK_FILL[it.risk] || '#d9d9d9' }, { t: 'h', text: 'Management Response:' }];
  for (const r of it.responses || []) c3.push({ t: 'p', bold: true, text: r.label }, ...blocksFor(r.text));
  return [c1, c2, c3];
}

const stampNow = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

function observationReport(kind, observations, params) {
  const files = require('./files');
  observations = [...observations].sort((x, y) => lib.pacOrder(db.pacs.get(x.pac_id) || {}, db.pacs.get(y.pac_id) || {}));
  const plantLabel = params.plant_id ? lib.unitName(params.plant_id) : 'All plants';
  const items = observations.map((o) => {
    const pac = db.pacs.get(o.pac_id) || {};
    const a = lib.analysisOf(o.pac_id) || {};
    const responses = [];
    for (const stage of ['direct', 'supervisory', 'plant_head']) {
      const r = db.responses.findOne((x) => x.observation_id === o.id && x.stage === stage && x.submitted_at && (!params.latest || x.submitted_at.slice(0, 10) <= params.latest));
      if (r) responses.push({ label: `${lib.STAGE_LABEL[stage]}: ${person(r.user_id)}`, text: T(r.comment) });
      else if (kind === 'Final') responses.push({ label: lib.STAGE_LABEL[stage], text: 'Not yet received' });
    }
    const ah = kind === 'Final' && db.responses.findOne((x) => x.observation_id === o.id && x.stage === 'audit_head' && x.submitted_at);
    if (ah) responses.push({ label: `Audit Head Further Comment: ${person(ah.user_id)}`, text: T(ah.comment) });
    const it = {
      title: `${o.title} (OB ID:${o.ref_no})`, condition: T(pac.condition_text), criteria: T(pac.criteria_text),
      rootCause: a.root_cause_type, risk: a.risk, implication: T(a.implication || pac.effect_text),
      recommendation: T(a.recommendation || pac.recommendation), direct: person(a.direct_user_id), supervisory: person(a.supervisory_user_id), responses,
      annexures: [...files.attachmentsOf('pac', o.pac_id), ...files.attachmentsOf('observation', o.id)].map((f) => ({ id: f.id, name: f.original_name })),
    };
    it.columns = columnsOf(it);
    return it;
  });
  return auditReport(kind, items, { ...params, observations, ref_no: nextRefNo(kind, params.plant_id) }, `${kind}-Report_${plantLabel}_${stampNow()}.pdf`);
}

// ---------- Module B: draft PAC report (from the PAC Dashboard), same DGPC format ----------
function pacDraftReport(pacs, params) {
  const files = require('./files');
  const plantLabel = params.plant_id ? lib.unitName(params.plant_id) : 'All plants';
  const items = pacs.map((p) => {
    const a = lib.analysisOf(p.id) || {};
    const o = lib.observationOfPac(p.id);
    const it = {
      title: `${p.title} (PAC ID:${p.pac_no || `Draft #${p.id}`})`, condition: T(p.condition_text), criteria: T(p.criteria_text),
      rootCause: a.root_cause_type, risk: a.risk || p.risk_rating, implication: T(a.implication || p.effect_text),
      recommendation: T(a.recommendation || p.recommendation), direct: person(a.direct_user_id), supervisory: person(a.supervisory_user_id), responses: [],
      annexures: [...files.attachmentsOf('pac', p.id), ...(o ? files.attachmentsOf('observation', o.id) : [])].map((f) => ({ id: f.id, name: f.original_name })),
    };
    it.columns = columnsOf(it);
    return it;
  });
  const obs = pacs.map((p) => lib.observationOfPac(p.id)).filter(Boolean);
  return auditReport('PAC Draft', items, { ...params, observations: obs, ref_no: nextRefNo('PAC Draft', params.plant_id) }, `PAC-Draft-Report_${plantLabel}_${stampNow()}.pdf`);
}

module.exports = { REPORT_SECTIONS, reportText, engagementLetter, observationReport, pacDraftReport, followupReport, clearanceCertificate };
