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
      ...(n.remarks ? [['Remarks', lib.rich.toText(n.remarks)]] : []),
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

// ---------- Module E: clearance certificate (DGPC "Internal Audit Clearance", 2026 format) ----------
// Portrait A4: DrukGreen logo, company name, rule, number and date, title, one paragraph, the approving
// officer's name block, notes, disclaimer and the corporate office footer. Times throughout.
const LETTERHEAD = path.join(config.root, 'assets', 'dgpc-letterhead.png');
const DG_LOGO = path.join(config.root, 'assets', 'drukgreen-logo.png');
const WIN_FONTS = path.join(process.env.WINDIR || 'C:\\Windows', 'Fonts');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (d) => { const x = new Date(d); return `${String(x.getDate()).padStart(2, '0')}-${MONTHS[x.getMonth()]}-${x.getFullYear()}`; };

function clearanceCertificate(c) {
  const u = lib.user(c.user_id) || {};
  const by = lib.user(c.decided_by) || lib.usersByRole('AUDIT_HEAD')[0] || {};
  const file = dmsFile('clearance-certificates', `${c.clearance_no}.pdf`);
  const issued = shortDate(c.decided_at || new Date());
  const purpose = c.purpose === 'Other' && c.purpose_detail ? c.purpose_detail : c.purpose;
  const where = [u.department_id ? lib.unitName(u.department_id) : '', (u.plant_id ? lib.unitName(u.plant_id) : u.office) || ''].filter(Boolean).join(',');
  const W4 = 595.28, X = 76.5, W = 521 - X;
  const body = `The Internal Audit Division is pleased to issue the Internal Audit Clearance to ${u.name || '-'} bearing Employee No. ${u.emp_id || '-'}`
    + `${u.designation ? `, ${u.designation}` : ''}${where ? ` of ${where}` : ''} for processing ${purpose || '-'} as there is no outstanding or adverse report as on ${issued}`
    + ' as per the record of the Internal Audit Division of DGPC.';
  const rule = (doc, x0, y, x1, color = '#b5b5b5') => doc.save().lineWidth(0.6).strokeColor(color).moveTo(x0, y).lineTo(x1, y).stroke().restore();
  return pdfTo(file, (doc) => {
    doc.fillColor('#000');
    if (fs.existsSync(DG_LOGO)) doc.image(DG_LOGO, 238.1, 27.9, { width: 119 });
    doc.font('Times-Bold').fontSize(14.5).text('Druk Green Power Corporation Limited', 0, 94, { width: W4, align: 'center', lineBreak: false });
    doc.font('Times-Roman').fontSize(9.5).text('Internal Audit Division', 0, 114, { width: W4, align: 'center', lineBreak: false });
    rule(doc, 52, 136.5, 547);

    doc.font('Times-Bold').fontSize(11).text(`Audit Clearance No:${c.clearance_no}`, X, 180, { lineBreak: false });
    doc.text(issued, X, 180, { width: W, align: 'right', lineBreak: false });
    doc.fontSize(18).text('Internal Audit Clearance', 0, 225, { width: W4, align: 'center', lineBreak: false });
    doc.font('Times-Roman').fontSize(12).text(body, X, 272, { width: W, lineGap: 4.6 });

    // Signed digitally: the approving officer's name block under a signature line.
    rule(doc, X, 503, 270, '#9a9a9a');
    doc.font('Times-Bold').fontSize(11).text(by.name || 'Head, Internal Audit', X, 512, { lineBreak: false });
    doc.font('Times-Roman').text(by.designation || lib.ROLES[by.role] || 'Head, Internal Audit', X, 530, { lineBreak: false });
    doc.text('Internal Audit, DGPC', X, 548, { lineBreak: false });

    doc.font('Times-Bold').fontSize(11).text('Note:', X, 580, { lineBreak: false });
    doc.font('Times-Roman').fontSize(10.5).text('a) This Clearance is valid for six month from the date of issue.', X, 601, { lineBreak: false });
    doc.text('b) The Audit Clearance Certificate is based on Audit Reports issued as of date.', X, 621, { lineBreak: false });
    doc.fontSize(9.5).text('Disclaimer: This document is generated by DGPC Internal Audit Management System after digital approval. This document shall be governed by the provisions stipulated in the e-account undertaking agreed upon by the authorized employee of DGPC.',
      X, 652, { width: W, lineGap: 1.5 });

    rule(doc, 52, 783, 547);
    doc.font('Times-Roman').fontSize(7.5).text('CORPORATE OFFICE: Wangchhu Taba Junction, Khamtoe Lam SE, Thimphu 11001, Bhutan    PABX +975 2 336413/4    www.drukgreen.bt',
      0, 790, { width: W4, align: 'center', lineBreak: false });
    doc.text('Page 1 of 1', 0, 804, { width: W4, align: 'center', lineBreak: false });
  }, { margins: { top: 0, bottom: 0, left: 0, right: 0 }, footer: false });
}

// ---------- Module B: Draft / Final Internal Audit Report (DGPC follow-up report format) ----------
// Landscape A4 in the layout of the DGPC report "DGPC/IA/FR/...": a cover letter on the letterhead, then the
// Annexure: the plant's name, "Internal Audit", and one table row per observation under a green header,
// P. No. | Observations | Management Response | Further Comment | Status | Period.
// The Draft (and PAC Draft) report is the same without the two response columns.
const GARA = { regular: 'GARA.TTF', bold: 'GARABD.TTF', italic: 'GARAIT.TTF' };
const TIMES = { regular: 'Times-Roman', bold: 'Times-Bold', italic: 'Times-Italic' };
function reportFonts(doc) {
  const ok = Object.values(GARA).every((f) => fs.existsSync(path.join(WIN_FONTS, f)));
  for (const [k, f] of Object.entries(GARA)) doc.registerFont(`rp-${k}`, ok ? path.join(WIN_FONTS, f) : TIMES[k]);
}
const monthYear = (d) => new Date(d).toLocaleString('en-GB', { month: 'long', year: 'numeric' });
const letterDate = (d) => new Date(d).toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const dayMonthYear = (d) => new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const dmy = (d) => { const s = String(d || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.split('-').reverse().join('/') : ''; };
const paras = (txt) => String(txt || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
const person = (id) => { const u = lib.user(id); return u ? `${u.name} (${u.emp_id})` : ''; };

// Page geometry in points (landscape A4, 842 x 595), measured from the DGPC sample.
const PW = 841.89;
const LANDSCAPE = { size: 'A4', layout: 'landscape', margins: { top: 20, bottom: 10, left: 40, right: 40 } };
const TOP = 40, BOTTOM = 560, FS = 9, LH = 10.8, ROW_GAP = 22;
const COLS_FINAL = [
  { key: 'no', title: 'P. No.', x: 62, w: 41, align: 'center' },
  { key: 'obs', title: 'Observations', x: 114.6, w: 205 },
  { key: 'resp', title: 'Management Response', x: 327, w: 204 },
  { key: 'further', title: 'Further Comment', x: 538, w: 111 },
  { key: 'status', title: 'Status', x: 656, w: 67, align: 'center' },
  { key: 'period', title: 'Period', x: 730, w: 61, align: 'center' },
];
const COLS_DRAFT = [
  { key: 'no', title: 'P. No.', x: 62, w: 41, align: 'center' },
  { key: 'obs', title: 'Observations', x: 114.6, w: 534.4 },
  { key: 'status', title: 'Status', x: 656, w: 67, align: 'center' },
  { key: 'period', title: 'Period', x: 730, w: 61, align: 'center' },
];

/**
 * Wrap paragraphs into lines for one table cell. A paragraph is { text, font, align, link, gap }.
 * Lines are placed by hand so a row can continue on the next page, like the sample.
 */
function cellLines(doc, ps, width, align = 'justify') {
  const out = [];
  for (const p of ps) {
    const font = p.font || 'rp-regular';
    doc.font(font).fontSize(FS);
    const space = doc.widthOfString(' ');
    const pieces = String(p.text ?? '').split('\n');
    pieces.forEach((raw, pi) => {
      const words = [];
      for (const wd of raw.split(/\s+/).filter(Boolean)) {
        // A word wider than the cell (a long reference number) is broken by characters.
        if (doc.widthOfString(wd) <= width) { words.push(wd); continue; }
        // Prefer breaking after a "/" (OBS/CHP/26-27/001), else by characters.
        let chunk = '';
        for (const tok of wd.split(/(?<=\/)/)) {
          if (doc.widthOfString(chunk + tok) <= width) { chunk += tok; continue; }
          if (chunk) { words.push(chunk); chunk = ''; }
          for (const ch of tok) { if (doc.widthOfString(chunk + ch) > width && chunk) { words.push(chunk); chunk = ''; } chunk += ch; }
        }
        if (chunk) words.push(chunk);
      }
      let line = [];
      const flush = (last) => { if (line.length) out.push({ words: line, font, align: p.align || align, link: p.link, last }); line = []; };
      let lw = 0;
      for (const wd of words) {
        const ww = doc.widthOfString(wd);
        if (line.length && lw + space + ww > width) { flush(false); lw = 0; }
        lw += (line.length ? space : 0) + ww; line.push(wd);
      }
      flush(true);
      if (pi === pieces.length - 1 && out.length) out[out.length - 1].after = p.gap ?? 4;
    });
  }
  return out;
}
function drawLine(doc, ln, x, y, w) {
  doc.font(ln.font).fontSize(FS).fillColor(ln.link ? '#1a0dab' : '#000');
  const text = ln.words.join(' ');
  if (ln.align === 'center') return doc.text(text, x, y, { width: w, align: 'center', lineBreak: false });
  if (ln.align === 'justify' && !ln.last && ln.words.length > 1) {
    const widths = ln.words.map((wd) => doc.widthOfString(wd));
    const gap = (w - widths.reduce((a, b) => a + b, 0)) / (ln.words.length - 1);
    let cx = x;
    ln.words.forEach((wd, i) => { doc.text(wd, cx, y, { lineBreak: false }); cx += widths[i] + gap; });
    return;
  }
  doc.text(text, x, y, { lineBreak: false, ...(ln.link ? { link: ln.link, underline: true } : {}) });
}

/** The editable parts of the cover letter: saved edits first, then the DGPC standard wording. */
const REPORT_SECTIONS = [['addressee', 'To (addressee)'], ['subject', 'Subject'], ['salutation', 'Salutation'], ['letter', 'Letter']];
function reportText(kind, params) {
  const final = kind === 'Final';
  const plant = lib.unitName(params.plant_id) || 'All plants';
  const ph = lib.plantHeadOf(params.plant_id);
  const period = `${monthYear(params.from)} to ${monthYear(params.to)}`;
  const todayIso = new Date().toISOString().slice(0, 10);
  const due = params.latest && params.latest > todayIso ? params.latest : new Date(Date.now() + 15 * 86400000);
  const base = {
    addressee: [ph?.designation ? `The ${ph.designation}` : 'The Plant Head', plant, 'DGPC', 'Bhutan'].join('\n'),
    subject: final ? 'Final Internal Audit Report' : 'Draft Internal Audit Report',
    salutation: 'Sir/Madam,',
    letter: (final ? [
      `The Internal Audit Unit, DGPC has reviewed the management responses furnished by ${plant} on the internal audit observations for the period from ${period}.`,
      'Based on the responses and the review conducted by the Internal Audit, the status of the observations stands as shown in Annexure.',
      `While the concerted efforts made by the management of ${plant} are appreciated, further comments and clarifications need to be furnished to the Internal Audit to resolve the pending issues.`,
    ] : [
      `Please find herewith the Draft Internal Audit Report of ${plant}, DGPC for the period from ${period}. The observations are shown in Annexure.`,
      `The management response should be submitted latest by ${dayMonthYear(due)} to be incorporated in the final audit report.`,
      `We are grateful to the staff of ${plant} for the support and co-operation extended to us during the course of audit.`,
    ]).join('\n'),
  };
  const edited = params.text || {};
  // The letter comes from the rich editor as HTML; the PDF lays it out as plain paragraphs.
  for (const [k] of REPORT_SECTIONS) if (typeof edited[k] === 'string' && lib.rich.toText(edited[k]).trim()) base[k] = lib.rich.toText(edited[k]).trim();
  return base;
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

/** The cells of one row. it: { no, title, condition, criteria, implication, recommendation, responses, further, status, annexures }. */
function rowCells(it, params) {
  const P = (text, extra = {}) => paras(text).map((t) => ({ text: t, ...extra }));
  const H = (text) => ({ text, font: 'rp-bold', align: 'left', gap: 1 });
  const obs = [H(it.title), ...P(it.condition)];
  if (it.criteria) obs.push(H('Criteria:'), ...P(it.criteria));
  if (it.implication) obs.push(H('Implication:'), ...P(it.implication));
  if (it.recommendation) obs.push(H('Recommendation:'), ...P(it.recommendation));
  for (const a of it.annexures || []) obs.push({ text: `Annexure: ${a.name}`, font: 'rp-italic', align: 'left', link: `${config.appUrl}/attachments/${a.id}`, gap: 1 });
  const resp = [];
  for (const r of it.responses || []) resp.push(H(r.label), ...(r.text ? P(r.text) : [{ text: 'Not yet received', font: 'rp-italic' }]));
  return {
    no: [{ text: it.no || '' }], obs, resp,
    further: it.further ? P(it.further) : [],
    status: [{ text: it.status || 'Pending' }],
    period: [{ text: [dmy(params.from) && `${dmy(params.from)} to`, dmy(params.to)].filter(Boolean).join('\n') }],
  };
}

function auditReport(kind, items, params, fileName) {
  const final = kind === 'Final';
  const plant = lib.unitName(params.plant_id) || 'All plants';
  const code = lib.unitCode(params.plant_id);
  const file = dmsFile(kind === 'PAC Draft' ? 'pac-draft-reports' : `${kind.toLowerCase()}-reports`, fileName);
  const head = lib.usersByRole('AUDIT_HEAD')[0];
  const text = reportText(kind, params);
  const cols = final ? COLS_FINAL : COLS_DRAFT;
  return pdfTo(file, (doc) => {
    reportFonts(doc);
    const LL = 116, LW = 610;

    // 1. Cover letter on the DGPC letterhead
    if (fs.existsSync(LETTERHEAD)) doc.image(LETTERHEAD, LL, 18, { width: LW });
    doc.fillColor('#000').font('rp-bold').fontSize(11).text(params.ref_no || '', LL, 140, { lineBreak: false });
    doc.text(letterDate(new Date()), LL, 140, { width: LW, align: 'right', lineBreak: false });
    doc.font('rp-regular').fontSize(10.5).text(text.addressee, LL, 172, { width: LW });
    doc.font('rp-bold').text('Subject:', LL, doc.y + 22, { lineBreak: false });
    doc.text(text.subject, LL + 62, doc.y, { width: LW - 62 });
    doc.font('rp-regular').text(text.salutation, LL, doc.y + 12, { width: LW });
    doc.moveDown(0.8);
    for (const l of paras(text.letter)) doc.text(l, LL, doc.y, { width: LW, align: 'justify', paragraphGap: 9 });
    doc.moveDown(1.4);
    doc.text('Thanking You', LL, doc.y, { paragraphGap: 9 });
    doc.text('Yours faithfully,', LL, doc.y, { paragraphGap: 9 });
    doc.text(head?.name || '', LL, doc.y);
    doc.text('Head, Internal Audit', LL, doc.y);
    if (head?.email) doc.text('Email: ', LL, doc.y, { continued: true }).fillColor('#1a0dab').text(head.email, { link: `mailto:${head.email}`, underline: true });
    doc.fillColor('#000').font('rp-bold').fontSize(10.5).text('DRUK GREEN POWER CORPORATION LIMITED', 0, 528, { width: PW, align: 'center', lineBreak: false });
    doc.font('rp-regular').fontSize(7.5).text('CORPORATE OFFICE: Post Box 1351, Thimphu, Bhutan  PABX +975-2-336413/4  Fax +975-2-336417  Web: www.drukgreen.bt',
      0, 542, { width: PW, align: 'center', lineBreak: false });

    // 2. Annexure: plant heading, section heading, green header row, then the rows
    doc.addPage(LANDSCAPE);
    doc.fillColor('#000').font('rp-bold').fontSize(10).text(`${plant}${code && code !== plant ? ` (${code})` : ''}`, 62, 52, { underline: true, lineBreak: false });
    doc.text('Internal Audit', 62, 80, { lineBreak: false });
    const hy = 104;
    for (const c of cols) {
      doc.rect(c.x, hy, c.w, 15).fill('#c4d79b');
      doc.fillColor('#000').font('rp-bold').fontSize(FS).text(c.title, c.x, hy + 3.5, { width: c.w, align: 'center', lineBreak: false });
    }
    let y = hy + 26;
    if (!items.length) doc.font('rp-italic').fontSize(FS).text('NIL', 62, y, { lineBreak: false });
    for (const it of items) {
      const cells = rowCells(it, params);
      const lines = cols.map((c) => cellLines(doc, cells[c.key] || [], c.w, c.align || 'justify'));
      const at = cols.map(() => 0);
      if (y + LH * 4 > BOTTOM) { doc.addPage(LANDSCAPE); y = TOP; }
      for (;;) {
        let maxY = y;
        cols.forEach((c, i) => {
          let cy = y;
          while (at[i] < lines[i].length && cy + LH <= BOTTOM) {
            const ln = lines[i][at[i]];
            drawLine(doc, ln, c.x, cy, c.w);
            cy += LH + (ln.after || 0);
            at[i]++;
          }
          maxY = Math.max(maxY, cy);
        });
        if (cols.every((c, i) => at[i] >= lines[i].length)) { y = maxY + ROW_GAP; break; }
        doc.addPage(LANDSCAPE); y = TOP;
      }
    }

    // 3. Disclaimer, as on the last page of the sample
    if (y + 30 > BOTTOM) { doc.addPage(LANDSCAPE); y = TOP; }
    doc.fillColor('#000').font('rp-bold').fontSize(8.5).text('Disclaimer: ', 62, y, { continued: true, width: 729 })
      .font('rp-italic').text('This is a computer generated document and no signature is required. This document shall be governed by the provisions stipulated in the e-account undertaking agreed upon by the authorized employee of DGPC.');
  }, { layout: 'landscape', margins: { top: 20, bottom: 10, left: 40, right: 40 }, footer: false });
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
    let further = '';
    if (kind === 'Final') {
      const got = (stage) => db.responses.findOne((x) => x.observation_id === o.id && x.stage === stage && x.submitted_at && (!params.latest || x.submitted_at.slice(0, 10) <= params.latest));
      for (const stage of ['direct', 'supervisory', 'plant_head']) {
        const r = got(stage);
        responses.push({ label: r ? `${lib.STAGE_LABEL[stage]}: ${person(r.user_id)}` : lib.STAGE_LABEL[stage], text: r ? T(r.comment) : '' });
      }
      further = T(got('audit_head')?.comment);
    }
    return {
      no: o.ref_no, title: o.title, condition: T(pac.condition_text), criteria: T(pac.criteria_text),
      implication: T(a.implication || pac.effect_text), recommendation: T(a.recommendation || pac.recommendation),
      responses, further, status: o.status === 'Closed' ? 'Closed' : 'Pending',
      annexures: [...files.attachmentsOf('pac', o.pac_id), ...files.attachmentsOf('observation', o.id)].map((f) => ({ id: f.id, name: f.original_name })),
    };
  });
  return auditReport(kind, items, { ...params, observations, ref_no: nextRefNo(kind, params.plant_id) }, `${kind}-Report_${plantLabel}_${stampNow()}.pdf`);
}

// ---------- Module B: draft PAC report (from the PAC Dashboard), same layout as the Draft report ----------
function pacDraftReport(pacs, params) {
  const files = require('./files');
  const plantLabel = params.plant_id ? lib.unitName(params.plant_id) : 'All plants';
  const items = pacs.map((p) => {
    const a = lib.analysisOf(p.id) || {};
    const o = lib.observationOfPac(p.id);
    return {
      no: p.pac_no || `Draft #${p.id}`, title: p.title, condition: T(p.condition_text), criteria: T(p.criteria_text),
      implication: T(a.implication || p.effect_text), recommendation: T(a.recommendation || p.recommendation),
      responses: [], status: o?.status === 'Closed' ? 'Closed' : 'Pending',
      annexures: [...files.attachmentsOf('pac', p.id), ...(o ? files.attachmentsOf('observation', o.id) : [])].map((f) => ({ id: f.id, name: f.original_name })),
    };
  });
  const obs = pacs.map((p) => lib.observationOfPac(p.id)).filter(Boolean);
  return auditReport('PAC Draft', items, { ...params, observations: obs, ref_no: nextRefNo('PAC Draft', params.plant_id) }, `PAC-Draft-Report_${plantLabel}_${stampNow()}.pdf`);
}

module.exports = { REPORT_SECTIONS, reportText, engagementLetter, observationReport, pacDraftReport, followupReport, clearanceCertificate };
