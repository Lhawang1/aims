'use strict';
/** Excel bulk-upload parsing and templates (Audit Plan, User Information). */
const ExcelJS = require('exceljs');

const TEMPLATES = {
  auditPlan: {
    name: 'Audit_Plan_Template.xlsx',
    title: 'Druk Green Information System Centre - AuditPlan Dashboard',
    // Same layout as the DGPC audit plan sheet: title in row 1, headers in row 2.
    columns: ['L1 Process', 'Process No', 'L2 Process', 'Business Unit', 'Process Description', 'Process Owner',
      'L', 'I', 'W', 'Risk Rating', 'Risk Category', 'Plant', 'Financial Year', 'Schedule'],
    aliases: { 'Key Risk To Process': ['Key Risk'], L: ['Likelihood'], I: ['Impact'], W: ['Weight', 'Weightage'] },
    // Every column is required: a plan with any column missing is rejected.
    required: ['L1 Process', 'Process No', 'L2 Process', 'Business Unit', 'Process Description', 'Process Owner',
      'L', 'I', 'W', 'Risk Rating', 'Risk Category', 'Plant', 'Financial Year', 'Schedule'],
    textColumns: ['Process No'],
    widths: [18, 11, 26, 16, 50, 16, 6, 6, 6, 12, 14, 9, 14, 10],
    sample: ['Strategic Plan', '01.01', 'Strategic Plan Review', 'CPSD', 'Examine the extent to which the strategic plan is being implemented.',
      'Head, CPSD', 3, 4, 12, 'MEDIUM', 'Strategic', 'CO', 2026, 'Q2'],
  },
  users: {
    name: 'User_Information_Template.xlsx',
    columns: ['Personnel No', 'First Name', 'Last Name', 'Email ID', 'Plant', 'Designation', 'Office', 'Status', 'Role', 'Password'],
    required: ['Personnel No', 'First Name', 'Email ID'],
    textColumns: ['Personnel No', 'Password'],
    // Passwords are kept exactly as typed: no trimming, since a space can be part of a password.
    untrimmed: ['Password'],
    idColumn: 'Personnel No',
    sample: ['004521', 'Karma', 'Wangchuk', 'karma.w@example.com', 'CHP', 'Stores In-charge', 'Stores', 'Active', 'EMPLOYEE', 'Karma@2024'],
  },
};

const RISK_RATINGS = ['HIGH', 'MEDIUM', 'LOW'];
const RISK_CATEGORIES = ['Strategic', 'Operational', 'Financial', 'Compliance', 'Reputational'];
const SCHEDULES = ['Q1', 'Q2', 'Q3', 'Q4'];

/** Audit plan template: title row, header row, one sample row, and Excel checks so letters can't go into L / I / W. */
async function auditPlanTemplate() {
  const t = TEMPLATES.auditPlan;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  t.columns.forEach((c, i) => { ws.getColumn(i + 1).width = t.widths[i]; });
  ws.mergeCells(1, 1, 1, t.columns.length);
  ws.getCell(1, 1).value = t.title;
  ws.getCell(1, 1).font = { bold: true, size: 13 };
  ws.getRow(2).values = t.columns;
  ws.getRow(2).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 2 }];
  const col = (name) => t.columns.indexOf(name) + 1;
  ws.getColumn(col('Process No')).numFmt = '@';
  ws.getRow(3).values = t.sample;
  const num = (label, max) => ({ type: 'whole', operator: 'between', formulae: [1, max], allowBlank: true, showErrorMessage: true,
    errorStyle: 'stop', errorTitle: 'Number format', error: `${label} must be a whole number from 1 to ${max}. Letters are not allowed.` });
  const list = (label, values) => ({ type: 'list', formulae: [`"${values.join(',')}"`], allowBlank: true, showErrorMessage: true,
    errorStyle: 'stop', errorTitle: label, error: `${label} must be one of: ${values.join(', ')}.` });
  for (let r = 3; r <= 302; r++) {
    ws.getCell(r, col('L')).dataValidation = num('L (Likelihood)', 5);
    ws.getCell(r, col('I')).dataValidation = num('I (Impact)', 5);
    ws.getCell(r, col('W')).dataValidation = num('W (Weight = L x I)', 25);
    ws.getCell(r, col('Risk Rating')).dataValidation = list('Risk Rating', RISK_RATINGS);
    ws.getCell(r, col('Risk Category')).dataValidation = list('Risk Category', RISK_CATEGORIES);
    ws.getCell(r, col('Schedule')).dataValidation = list('Schedule', SCHEDULES);
  }
  const notes = wb.addWorksheet('Instructions');
  notes.addRows([
    ['Required: Process No. Keep the title in row 1 and the headers in row 2.'],
    ['Process No: text, e.g. 01.01 (format the column as Text so Excel does not change it to 1.01).'],
    ['L1 Process / L2 Process / Business Unit: taken from Process No Mapping when the Process No is there; otherwise fill them in.'],
    ['L (Likelihood) and I (Impact): whole numbers 1 to 5. W = L x I and is calculated if left blank.'],
    ['Risk Rating: HIGH, MEDIUM or LOW. Needed when L and I are blank; otherwise calculated (Low 1-6, Medium 8-12, High 15-25).'],
    [`Risk Category: ${RISK_CATEGORIES.join(', ')}.`],
    ['Plant: plant code or name from DGPC Structure (e.g. CO, CHP, THP).'],
    ['Financial Year: a year such as 2026 or 2026-27 (blank = current financial year).'],
    ['Schedule: Q1, Q2, Q3 or Q4.'],
    ['Invalid rows are listed with the reason and skipped; valid rows are still imported.'],
  ]);
  notes.getColumn(1).width = 110;
  return wb.xlsx.writeBuffer();
}

async function template(kind) {
  if (kind === 'auditPlan') return auditPlanTemplate();
  const t = TEMPLATES[kind];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Data');
  ws.columns = t.columns.map((h) => ({ header: h, key: h, width: Math.max(14, h.length + 4) }));
  // Employee ID as Text so Excel keeps leading zeros.
  for (const c of t.textColumns || []) ws.getColumn(c).numFmt = '@';
  ws.getRow(1).font = { bold: true };
  const row = ws.addRow(t.sample);
  for (const c of t.textColumns || []) row.getCell(t.columns.indexOf(c) + 1).value = String(t.sample[t.columns.indexOf(c)]);
  if (kind === 'users') {
    const notes = wb.addWorksheet('Instructions');
    notes.addRows([
      ['Personnel No: exactly 6 digits, stored as text. Keep leading zeros, e.g. 004521.'],
      ['Plant: the plant code or name from DGPC Structure (e.g. TALA, CHP).'],
      ['Status: Active or Inactive (blank = Active).'],
      ['Role (optional): AUDIT_HEAD, AUDITOR, PLANT_HEAD, ADMIN or EMPLOYEE. Blank = EMPLOYEE.'],
      ['Password: the user\'s password from the existing system, either as typed or as a bcrypt hash (starts with $2a$, $2b$ or $2y$). The user signs in with it directly.'],
      ['Password blank: the user gets the default password and must change it at first sign-in.'],
      ['Invalid rows are flagged individually; valid rows are still imported.'],
    ]);
    notes.getColumn(1).width = 90;
  }
  return wb.xlsx.writeBuffer();
}

/** Plain value of a cell (handles rich text, formulas, hyperlinks, dates). */
function cellValue(cell) {
  let v = cell.value;
  if (v && typeof v === 'object') {
    if (v instanceof Date) return v;
    if ('result' in v) v = v.result;
    else if (v.richText) v = v.richText.map((r) => r.text).join('');
    else if ('text' in v) v = v.text;
  }
  return v;
}

/**
 * Employee ID cell → text, without silently losing leading zeros.
 * A text cell is used as-is. A numeric cell is accepted only if its number format
 * zero-pads it (e.g. "000000"); otherwise it is flagged so the user can fix the column.
 */
function empIdText(cell, length) {
  const v = cellValue(cell);
  if (v === null || v === undefined) return { text: '' };
  if (typeof v === 'number') {
    const fmt = String(cell.numFmt || '');
    if (/^0+$/.test(fmt)) return { text: String(v).padStart(fmt.length, '0') };
    const s = String(v);
    if (s.length === length) return { text: s };
    return { text: s, warn: `Personnel No was stored as a number in Excel (${s}), so leading zeros may have been lost. Format the column as Text and re-enter the ID.` };
  }
  return { text: String(v).trim() };
}

/** Parse the first sheet. Returns { error } if required columns are missing, else { rows }. */
async function parse(buffer, kind) {
  const t = TEMPLATES[kind];
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
  } catch {
    return { error: 'The file could not be read as an Excel workbook (.xlsx). Download the template and try again.' };
  }
  const ws = wb.worksheets[0];
  if (!ws) return { error: 'The workbook has no sheets.' };
  // Header row: row 1 normally, row 2 when a title sits above it. A header may carry its dropdown text
  // after it (e.g. "Risk RatingSelectHIGHLOWMEDIUM" from the DGPC sheet), so match "<name>select…" too.
  const names = (c) => [c, ...((t.aliases || {})[c] || [])].map((x) => x.toLowerCase());
  const headerOf = (h) => t.columns.find((c) => names(c).some((n) => h === n || h.startsWith(`${n}select`)));
  let colIndex = {}, headerRow = 1, missing = t.required;
  for (let n = 1; n <= Math.min(10, ws.rowCount || 1); n++) {
    const idx = {};
    ws.getRow(n).eachCell((cell, i) => {
      const match = headerOf(String(cellValue(cell) ?? '').trim().toLowerCase().replace(/\s+/g, ' '));
      if (match && !idx[match]) idx[match] = i;
    });
    const miss = t.required.filter((c) => !idx[c]);
    if (miss.length < missing.length || n === 1) { colIndex = idx; headerRow = n; missing = miss; }
    if (!miss.length) break;
  }
  if (missing.length) return { error: `Missing required column(s): ${missing.join(', ')}. The header row (row 1, or row 2 under a title) must contain the template headers.` };

  const rows = [];
  ws.eachRow((row, n) => {
    if (n <= headerRow) return;
    const rec = { _row: n, _warn: {} };
    let empty = true;
    for (const c of t.columns) {
      if (!colIndex[c]) { rec[c] = ''; continue; }
      const cell = row.getCell(colIndex[c]);
      if (c === t.idColumn) {
        const r = empIdText(cell, 6);
        rec[c] = r.text;
        if (r.warn) rec._warn[c] = r.warn;
      } else {
        const v = cellValue(cell);
        if (typeof v === 'number' && (t.textColumns || []).includes(c) && kind === 'auditPlan') {
          rec._warn[c] = `${c} was stored as a number in Excel (${v}), so its format may have been lost (e.g. 01.10 becomes 1.1). Format the column as Text and re-type it.`;
        }
        const s = v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? '' : String(v);
        rec[c] = (t.untrimmed || []).includes(c) ? s : s.trim();
      }
      if (rec[c] !== '') empty = false;
    }
    if (!empty) rows.push(rec);
  });
  return { rows };
}

/** An uploaded workbook as HTML tables (for "View uploaded plan"). */
async function toHtml(buffer) {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buffer); } catch { return '<p class="err-text">This Excel file could not be read.</p>'; }
  const text = (cell) => {
    const v = cell.value;
    if (v == null) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    if (typeof v === 'object') return v.richText ? v.richText.map((r) => r.text).join('') : (v.result ?? v.text ?? v.hyperlink ?? '');
    return v;
  };
  return wb.worksheets.map((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells = [];
      for (let c = 1; c <= ws.actualColumnCount; c++) {
        const cell = row.getCell(c);
        const fill = cell.fill?.fgColor?.argb;
        const style = fill && /^FF[0-9A-F]{6}$/i.test(fill) && fill.toUpperCase() !== 'FFFFFFFF' ? ` style="background:#${fill.slice(2)}"` : '';
        cells.push(`<td${style}>${esc(text(cell))}</td>`);
      }
      rows.push(`<tr>${cells.join('')}</tr>`);
    });
    return `<h3>${esc(ws.name)}</h3><div class="doc-table"><table>${rows.join('')}</table></div>`;
  }).join('');
}

module.exports = { TEMPLATES, RISK_RATINGS, RISK_CATEGORIES, SCHEDULES, template, parse, empIdText, toHtml };
