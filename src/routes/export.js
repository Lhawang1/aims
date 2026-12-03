'use strict';
/** "Export Data → Excel" for any data table: the page posts the rows it shows (after filters and sort). */
const router = require('express').Router();
const ExcelJS = require('exceljs');

const MAX_ROWS = 20000;
const MAX_COLS = 80;

router.post('/table', async (req, res) => {
  let p;
  try { p = JSON.parse(String(req.body.payload || '')); } catch { return res.status(400).send('Export data could not be read.'); }
  const headers = Array.isArray(p.headers) ? p.headers.slice(0, MAX_COLS).map((h) => String(h).slice(0, 200)) : [];
  const rows = Array.isArray(p.rows) ? p.rows.slice(0, MAX_ROWS) : [];
  if (!headers.length) return res.status(400).send('Nothing to export.');
  const title = String(p.title || 'Export').slice(0, 120);
  const file = String(p.file || 'export').replace(/[^\w\-]+/g, '_').slice(0, 120) || 'export';

  const wb = new ExcelJS.Workbook();
  wb.creator = 'AIMS';
  const ws = wb.addWorksheet(title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Export');
  ws.addRow([title]).font = { bold: true, size: 13 };
  ws.mergeCells(1, 1, 1, headers.length);
  const head = ws.addRow(headers);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF014421' } }; c.alignment = { vertical: 'middle', wrapText: true }; });
  for (const r of rows) {
    const vals = headers.map((_, i) => {
      const v = Array.isArray(r) ? String(r[i] ?? '') : '';
      // Keep IDs with leading zeros (e.g. 004521) as text; plain numbers as numbers.
      return /^-?(0|[1-9]\d{0,14})(\.\d+)?$/.test(v) ? Number(v) : v;
    });
    ws.addRow(vals).alignment = { vertical: 'top', wrapText: true };
  }
  headers.forEach((h, i) => {
    const longest = Math.max(h.length, ...rows.slice(0, 500).map((r) => String((Array.isArray(r) && r[i]) || '').length));
    ws.getColumn(i + 1).width = Math.min(60, Math.max(8, longest + 2));
  });
  ws.views = [{ state: 'frozen', ySplit: 2 }];
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: headers.length } };
  const buf = await wb.xlsx.writeBuffer();
  res.attachment(`${file}.xlsx`).type('xlsx').send(Buffer.from(buf));
});

module.exports = router;
