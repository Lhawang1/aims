'use strict';
/** Export a table of rows as Excel or PDF, streamed to the browser. */
const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const config = require('./config');

/**
 * @param res      Express response
 * @param format   'xlsx' | 'pdf'
 * @param title    e.g. 'PAC Dashboard'
 * @param columns  [{ label, value: (row) => string, width? }]
 * @param rows     records
 */
async function send(res, format, title, columns, rows) {
  const stamp = new Date().toISOString().slice(0, 10);
  const base = `${title.replace(/[^\w]+/g, '_')}_${stamp}`;
  if (format === 'pdf') {
    res.attachment(`${base}.pdf`).type('pdf');
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 36 });
    doc.pipe(res);
    doc.fontSize(9).fillColor('#059669').text(config.orgName.toUpperCase());
    doc.fontSize(16).fillColor('#1e293b').text(title);
    doc.fontSize(9).fillColor('#64748b').text(`${rows.length} record(s) · exported ${new Date().toLocaleString('en-GB')}`);
    doc.moveDown(0.8);
    const width = doc.page.width - 72;
    const total = columns.reduce((s, c) => s + (c.width || 1), 0);
    const widths = columns.map((c) => ((c.width || 1) / total) * width);
    const row = (cells, bold) => {
      const h = Math.max(...cells.map((c, i) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).heightOfString(String(c ?? ''), { width: widths[i] - 6 }))) + 8;
      if (doc.y + h > doc.page.height - 40) { doc.addPage(); }
      const y = doc.y;
      if (bold) doc.rect(36, y, width, h).fill('#eef3fb');
      let x = 36;
      cells.forEach((c, i) => {
        doc.fillColor(bold ? '#1f4e9c' : '#334155').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).text(String(c ?? ''), x + 3, y + 4, { width: widths[i] - 6 });
        x += widths[i];
      });
      doc.moveTo(36, y + h).lineTo(36 + width, y + h).strokeColor('#e8edf3').lineWidth(0.5).stroke();
      doc.x = 36; doc.y = y + h;
    };
    row(columns.map((c) => c.label.toUpperCase()), true);
    for (const r of rows) row(columns.map((c) => c.value(r)));
    doc.end();
    return;
  }
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(title.slice(0, 31));
  ws.columns = columns.map((c) => ({ header: c.label, key: c.label, width: Math.max(12, (c.width || 1) * 14) }));
  for (const r of rows) ws.addRow(Object.fromEntries(columns.map((c) => [c.label, c.value(r) ?? ''])));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF014421' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  res.attachment(`${base}.xlsx`).type('xlsx');
  res.send(Buffer.from(await wb.xlsx.writeBuffer()));
}

module.exports = { send };
