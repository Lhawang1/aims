'use strict';
/**
 * Word (.docx) reading for the Annual Internal Audit Plan (Annexure I).
 *
 *   read(buffer)          -> { blocks }   paragraphs and tables, in document order
 *   toHtml(blocks)        -> HTML string  for "View uploaded plan" (headings, lists, tables with merges/shading)
 *   parseAuditPlan(blocks)-> { fy, rows, plants, warnings, errors } or { error }
 *
 * The plan rows come from the "AUDITABLE AREAS and Risk Ratings" table
 * (L1, L2, Business Unit, Process Description, Process Owner, L, I, W, Risk Rating,
 * Risk Category, all required; merged
 * cells are filled down) joined with the "Audit schedule" table (one quarter per
 * plant/subsidiary column).
 */
const JSZip = require('jszip');

// ---------- minimal XML parser (Word XML is well-formed) ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e] ?? m;
});

function parseXml(xml) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const re = /<(\/?)([\w:.-]+)([^>]*?)(\/?)>|([^<]+)|<\?[^>]*\?>|<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { if (top.name === 'w:t' || top.name === 'w:instrText') top.children.push(unescape(m[5])); continue; }
    if (m[6] !== undefined) { top.children.push(m[6]); continue; }
    if (!m[2]) continue;
    if (m[1]) { stack.pop(); continue; }
    const attrs = {};
    m[3].replace(/([\w:.-]+)\s*=\s*"([^"]*)"/g, (x, k, v) => { attrs[k] = unescape(v); });
    const node = { name: m[2], attrs, children: [] };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}
const kids = (n, name) => (n ? n.children.filter((c) => typeof c === 'object' && (!name || c.name === name)) : []);
const kid = (n, name) => kids(n, name)[0] || null;
const path = (n, ...names) => names.reduce((x, nm) => kid(x, nm), n);
function* walk(n) { for (const c of n.children) { if (typeof c !== 'object') continue; yield c; yield* walk(c); } }

// ---------- document model ----------
function paraOf(p, styles, numbering) {
  const pPr = kid(p, 'w:pPr');
  const styleId = path(pPr, 'w:pStyle')?.attrs['w:val'] || '';
  const style = styles[styleId] || '';
  const numPr = path(pPr, 'w:numPr');
  const runs = [];
  for (const r of walk(p)) {
    if (r.name !== 'w:r') continue;
    const rPr = kid(r, 'w:rPr');
    const on = (tag) => { const t = kid(rPr, tag); return t && !['0', 'false'].includes(t.attrs['w:val']); };
    let text = '';
    for (const c of kids(r)) {
      if (c.name === 'w:t') text += c.children.filter((x) => typeof x === 'string').join('');
      else if (c.name === 'w:tab') text += '\t';
      else if (c.name === 'w:br' || c.name === 'w:cr') text += '\n';
    }
    if (text) runs.push({ text, b: on('w:b'), i: on('w:i'), u: kid(rPr, 'w:u') && kid(rPr, 'w:u').attrs['w:val'] !== 'none' });
  }
  const heading = /^heading\s*(\d)/i.exec(style) || /^Heading(\d)$/i.exec(styleId);
  const isTitle = /^title$/i.test(style) || /^Title$/.test(styleId);
  const toc = /^toc/i.test(style) || /^TOC/i.test(styleId);
  const align = path(pPr, 'w:jc')?.attrs['w:val'] || '';
  const level = numPr ? Number(path(numPr, 'w:ilvl')?.attrs['w:val'] || 0) : 0;
  const numId = numPr ? path(numPr, 'w:numId')?.attrs['w:val'] : null;
  return {
    type: 'p', runs, text: runs.map((r) => r.text).join(''),
    heading: heading ? Number(heading[1]) : isTitle ? 1 : 0, toc, align,
    list: numId && numId !== '0' ? { level, ordered: numbering[numId] === 'ordered' } : null,
  };
}

function tableOf(tbl, styles, numbering) {
  const rows = [];
  for (const tr of kids(tbl, 'w:tr')) {
    const cells = [];
    for (const tc of kids(tr, 'w:tc')) {
      const tcPr = kid(tc, 'w:tcPr');
      const vm = path(tcPr, 'w:vMerge');
      const paras = [];
      for (const c of kids(tc)) {
        if (c.name === 'w:p') paras.push(paraOf(c, styles, numbering));
        else if (c.name === 'w:tbl') paras.push(...tableOf(c, styles, numbering).rows.flat().flatMap((x) => x.paras));
      }
      const fill = path(tcPr, 'w:shd')?.attrs['w:fill'];
      cells.push({
        span: Number(path(tcPr, 'w:gridSpan')?.attrs['w:val'] || 1),
        vmerge: vm ? (vm.attrs['w:val'] === 'restart' ? 'restart' : 'continue') : null,
        fill: fill && /^[0-9a-f]{6}$/i.test(fill) ? fill.toUpperCase() : null,
        paras,
        text: paras.map((p) => p.text.trim()).filter(Boolean).join('\n'),
      });
    }
    rows.push(cells);
  }
  return { type: 'table', rows };
}

async function read(buffer) {
  let zip;
  try { zip = await JSZip.loadAsync(buffer); } catch { return { error: 'The file is not a valid Word document (.docx). Save it from Word as .docx and try again.' }; }
  const docFile = zip.file('word/document.xml');
  if (!docFile) return { error: 'The file is not a valid Word document: word/document.xml is missing.' };
  const styles = {};
  const stylesXml = await zip.file('word/styles.xml')?.async('string');
  if (stylesXml) for (const s of walk(parseXml(stylesXml))) if (s.name === 'w:style') styles[s.attrs['w:styleId']] = path(s, 'w:name')?.attrs['w:val'] || '';
  // numId -> ordered/bullet (level 0 format)
  const numbering = {};
  const numXml = await zip.file('word/numbering.xml')?.async('string');
  if (numXml) {
    const tree = parseXml(numXml);
    const abs = {};
    for (const a of walk(tree)) if (a.name === 'w:abstractNum') {
      const lvl0 = kids(a, 'w:lvl')[0];
      abs[a.attrs['w:abstractNumId']] = path(lvl0, 'w:numFmt')?.attrs['w:val'] === 'bullet' ? 'bullet' : 'ordered';
    }
    for (const n of walk(tree)) if (n.name === 'w:num') numbering[n.attrs['w:numId']] = abs[path(n, 'w:abstractNumId')?.attrs['w:val']] || 'bullet';
  }
  const body = path(parseXml(await docFile.async('string')), 'w:document', 'w:body');
  const blocks = [];
  for (const c of kids(body)) {
    if (c.name === 'w:p') blocks.push(paraOf(c, styles, numbering));
    else if (c.name === 'w:tbl') blocks.push(tableOf(c, styles, numbering));
    else if (c.name === 'w:sdt') {
      for (const x of kids(path(c, 'w:sdtContent'))) {
        if (x.name === 'w:p') blocks.push(paraOf(x, styles, numbering));
        else if (x.name === 'w:tbl') blocks.push(tableOf(x, styles, numbering));
      }
    }
  }
  return { blocks };
}

// ---------- HTML for viewing ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const runHtml = (r) => {
  let t = esc(r.text).replace(/\n/g, '<br>').replace(/\t/g, ' ');
  if (r.b) t = `<b>${t}</b>`; if (r.i) t = `<i>${t}</i>`; if (r.u) t = `<u>${t}</u>`;
  return t;
};
const parasHtml = (paras) => paras.filter((p) => p.text.trim()).map((p) => `<p>${p.runs.map(runHtml).join('')}</p>`).join('');

function tableHtml(t) {
  // Turn vertical merges into rowspans.
  const grid = t.rows.map((cells) => { let col = 0; return cells.map((c) => { const x = { ...c, col, rowspan: 1 }; col += c.span; return x; }); });
  grid.forEach((cells, r) => cells.forEach((c) => {
    if (c.vmerge !== 'restart' && !(c.vmerge === 'continue' && r === 0)) return;
    for (let k = r + 1; k < grid.length; k++) {
      const below = grid[k].find((x) => x.col === c.col);
      if (!below || below.vmerge !== 'continue') break;
      below.hidden = true; c.rowspan++;
    }
  }));
  const body = grid.map((cells) => `<tr>${cells.filter((c) => !c.hidden).map((c) => {
    const attrs = `${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : ''}${c.fill && c.fill !== 'FFFFFF' ? ` style="background:#${c.fill};${dark(c.fill) ? 'color:#fff' : ''}"` : ''}`;
    return `<td${attrs}>${parasHtml(c.paras)}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="doc-table"><table>${body}</table></div>`;
}
const dark = (hex) => { const n = parseInt(hex, 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 140; };

function toHtml(blocks) {
  const out = [];
  let list = null;
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const b of blocks) {
    if (b.type === 'table') { closeList(); out.push(tableHtml(b)); continue; }
    if (b.toc || !b.text.trim()) continue;
    const inner = b.runs.map(runHtml).join('');
    if (b.heading) { closeList(); out.push(`<h${Math.min(b.heading + 1, 4)}>${inner}</h${Math.min(b.heading + 1, 4)}>`); continue; }
    if (b.list) {
      const tag = b.list.ordered ? 'ol' : 'ul';
      if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag; }
      out.push(`<li${b.list.level ? ` style="margin-left:${b.list.level * 18}px"` : ''}>${inner}</li>`);
      continue;
    }
    closeList();
    out.push(`<p${b.align === 'center' ? ' class="c"' : ''}>${inner}</p>`);
  }
  closeList();
  return out.join('\n');
}

// ---------- audit plan extraction ----------
const norm = (s) => String(s || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').replace(/\b(s)\b/g, '').trim()
  .split(' ').map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)).join(' ');
const clean = (s) => String(s || '').replace(/\s+/g, ' ').replace(/[\s,;]+$/, '').trim();

/** Rows of a table with merged cells filled in: each row is a list of texts, one per grid column. */
function filled(t) {
  const out = [];
  t.rows.forEach((cells, r) => {
    const row = [];
    for (const c of cells) {
      let text = c.text;
      if (c.vmerge === 'continue' && r > 0) text = out[r - 1][row.length] ?? '';
      for (let k = 0; k < c.span; k++) row.push(k ? '' : text);
    }
    out.push(row);
  });
  return out;
}
const headerIndex = (rows, test) => rows.findIndex((r) => test(r.map((x) => norm(x))));

/** Risk band of W = L x I (same as lib.weightOf): High 15-25, Medium 8-12, Low 1-6. */
const bandOf = (w) => (w >= 15 ? 'High' : w >= 8 ? 'Medium' : 'Low');

/**
 * Strict: every column of the Auditable Areas table must be present and every cell filled,
 * L and I must be 1-5, W must equal L x I and Risk Rating must match W. Every area must have a
 * quarter (Q1-Q4, or "Covered at ...") for every plant in the Audit schedule table.
 * Any problem goes to `errors`, and the caller rejects the whole file.
 */
function parseAuditPlan(blocks) {
  const warnings = [];
  const errors = [];
  const tables = blocks.filter((b) => b.type === 'table');
  const allText = blocks.filter((b) => b.type === 'p').map((b) => b.text).join('\n');
  const fyMatch = /AUDIT\s+PLAN\s*(?:FOR\s*(?:THE\s*)?(?:FY|FINANCIAL\s+YEAR)?\s*)?(20\d{2})/i.exec(allText) || /\b(?:FY|Financial Year)\s*(20\d{2})/i.exec(allText);
  const fy = fyMatch ? Number(fyMatch[1]) : null;

  // 1) Auditable areas and risk ratings
  let areas = null, areaHead = -1;
  for (const t of tables) {
    const rows = filled(t);
    const h = headerIndex(rows, (r) => r.some((x) => x.startsWith('l1 proce')) && r.some((x) => x.startsWith('l2 proce')) && r.some((x) => x === 'risk rating'));
    if (h >= 0) { areas = rows; areaHead = h; break; }
  }
  if (!areas) return { error: 'Could not find the "Auditable Areas and Risk Ratings" table (with L1 Processes, L2 Processes and Risk Rating columns) in the document.' };
  const H = areas[areaHead].map((x) => norm(x));
  // Header names are compared after the same normalising as the document ("Business" -> "busines").
  // One-letter headers (L, I, W) must match exactly, or "l" would match "L1 Processes".
  const col = (...names) => H.findIndex((x) => names.map(norm).some((n) => x === n || (n.length > 1 && x.startsWith(n))));
  const c = {
    l1: col('l1 process'), l2: col('l2 process'), bu: col('business unit'), desc: col('process description', 'description'), owner: col('process owner'),
    l: col('l', 'likelihood'), i: col('i', 'impact'), w: col('w', 'weight', 'weightage'), risk: col('risk rating'), cat: col('risk category'),
    no: col('process no'), key: col('key risk'),
  };
  const REQUIRED = [['l1', 'L1 Processes'], ['l2', 'L2 Processes'], ['bu', 'Business Unit'], ['desc', 'Process Description'], ['owner', 'Process Owner'],
    ['l', 'L (Likelihood)'], ['i', 'I (Impact)'], ['w', 'W (Weightage)'], ['risk', 'Risk Rating'], ['cat', 'Risk Category']];
  const missingCols = REQUIRED.filter(([k]) => c[k] < 0).map(([, label]) => label);
  if (missingCols.length) {
    return { error: `The "Auditable Areas and Risk Ratings" table is missing these columns: ${missingCols.join(', ')}. `
      + `It must have all of: ${REQUIRED.map(([, label]) => label).join(', ')}. Download the sample Word plan to see the layout.` };
  }
  const byKey = new Map();
  const rows = [];
  for (let r = areaHead + 1; r < areas.length; r++) {
    const a = areas[r];
    const get = (k) => (c[k] >= 0 ? clean(a[c[k]]) : '');
    if (a.every((x) => !clean(x))) continue; // blank line
    const l1 = get('l1'), l2 = get('l2');
    const where = `Auditable Areas row ${r + 1}${l2 ? ` (${l2})` : ''}`;
    const e = [];
    const empty = REQUIRED.filter(([k]) => !get(k)).map(([, label]) => label);
    if (empty.length) e.push(`${empty.join(', ')} ${empty.length > 1 ? 'are' : 'is'} empty`);
    const key = `${norm(l1)}|${norm(l2)}`;
    const owner = get('owner');
    if (l1 && l2 && byKey.has(key)) { // a merged process split over two rows (e.g. two process owners)
      const x = byKey.get(key);
      if (owner && !x.process_owner.split('; ').includes(owner)) x.process_owner = x.process_owner ? `${x.process_owner}; ${owner}` : owner;
      if (e.length) errors.push(`${where}: ${e.join('; ')}.`);
      continue;
    }
    const intOf = (k, label, max) => {
      const v = get(k);
      if (!v) return null;
      if (!/^\d+$/.test(v)) { e.push(`${label} "${v}" must be a whole number`); return null; }
      const n = Number(v);
      if (n < 1 || n > max) { e.push(`${label} ${n} must be from 1 to ${max}`); return null; }
      return n;
    };
    const L = intOf('l', 'L (Likelihood)', 5), I = intOf('i', 'I (Impact)', 5), W = intOf('w', 'W (Weightage)', 25);
    if (L && I && W && W !== L * I) e.push(`W is ${W} but L x I = ${L} x ${I} = ${L * I}`);
    const riskRaw = get('risk');
    const risk = /^high$/i.test(riskRaw) ? 'High' : /^med(ium)?$/i.test(riskRaw) ? 'Medium' : /^low$/i.test(riskRaw) ? 'Low' : null;
    if (riskRaw && !risk) e.push(`Risk Rating "${riskRaw}" must be High, Medium or Low`);
    else if (risk && L && I && bandOf(L * I) !== risk) e.push(`Risk Rating is ${risk} but W = ${L * I} gives ${bandOf(L * I)} (Low 1-6, Medium 8-12, High 15-25)`);
    if (e.length) errors.push(`${where}: ${e.join('; ')}.`);
    if (!l1 || !l2) continue;
    const x = {
      seq: rows.length + 1, l1_process: l1, l2_process: l2, business_unit: get('bu'), process_owner: owner,
      process_no: get('no'), process_description: get('desc'), key_risk: get('key') || null,
      likelihood: L, impact: I, weight: W, risk, risk_category: get('cat'), schedules: {}, _where: where,
    };
    byKey.set(key, x); rows.push(x);
  }
  if (!rows.length && !errors.length) errors.push('The "Auditable Areas and Risk Ratings" table has no process rows.');

  // 2) Audit schedule: L1, L2, then one column per plant/subsidiary with Q1..Q4 (or "Covered at CO")
  let sched = null, sHead = -1;
  for (const t of tables) {
    const rs = filled(t);
    const h = headerIndex(rs, (r) => r.some((x) => x.startsWith('l1 proce')) && r.some((x) => x.startsWith('l2')) && !r.some((x) => x === 'risk rating'));
    if (h >= 0 && rs.slice(h + 1).some((r) => r.some((x) => /^q[1-4]$/i.test(clean(x))))) { sched = rs; sHead = h; break; }
  }
  let plants = [];
  if (!sched) {
    errors.push('No "Audit schedule" table was found. It needs L1 Processes, L2 Processes and one column per plant/subsidiary with the quarter (Q1 to Q4) for each process.');
    return { fy, rows, plants, warnings, errors };
  }
  const head = sched[sHead];
  const n = head.map((x) => norm(x));
  const i1 = n.findIndex((x) => x.startsWith('l1')), i2 = n.findIndex((x) => x.startsWith('l2'));
  plants = head.map((x, i) => ({ i, code: clean(x) })).filter((p) => p.i !== i1 && p.i !== i2 && p.code);
  if (!plants.length) errors.push('The "Audit schedule" table has no plant/subsidiary columns.');
  const unmatched = [];
  const scheduled = new Set();
  for (let r = sHead + 1; r < sched.length; r++) {
    const s = sched[r];
    const l1 = clean(s[i1]), l2 = clean(s[i2]);
    if (!l2) { if (s.some((x) => clean(x))) errors.push(`Audit schedule row ${r + 1}: L2 Process is empty.`); continue; }
    const n1 = norm(l1), n2 = norm(l2);
    const target = rows.find((x) => norm(x.l2_process) === n2 && (norm(x.l1_process).startsWith(n1) || n1.startsWith(norm(x.l1_process))))
      || rows.find((x) => norm(x.l2_process) === n2 && rows.filter((y) => norm(y.l2_process) === n2).length === 1)
      || rows.find((x) => (norm(x.l2_process).startsWith(n2) || n2.startsWith(norm(x.l2_process))) && (norm(x.l1_process).startsWith(n1) || n1.startsWith(norm(x.l1_process))));
    if (!target) { unmatched.push(`${l1} › ${l2}`); continue; }
    scheduled.add(target);
    const bad = [], blank = [];
    for (const p of plants) {
      const v = clean(s[p.i]);
      if (!v) { blank.push(p.code); continue; }
      const q = /^q([1-4])$/i.exec(v);
      if (!q && !/^covered/i.test(v)) bad.push(`${p.code} "${v}"`);
      target.schedules[p.code] = q ? `Q${q[1]}` : v; // e.g. "Covered at CO"
    }
    const e = [];
    if (blank.length) e.push(`no quarter for ${blank.join(', ')}`);
    if (bad.length) e.push(`${bad.join(', ')} must be Q1, Q2, Q3, Q4 or "Covered at ..."`);
    if (e.length) errors.push(`Audit schedule row ${r + 1} (${l2}): ${e.join('; ')}.`);
  }
  if (unmatched.length) errors.push(`Audit schedule rows with no matching process in the Auditable Areas table: ${unmatched.join('; ')}.`);
  const unscheduled = rows.filter((x) => !scheduled.has(x));
  if (unscheduled.length) errors.push(`These processes have no row in the Audit schedule table: ${unscheduled.map((x) => `${x.l1_process} › ${x.l2_process}`).join('; ')}.`);
  for (const x of rows) delete x._where;

  return { fy, rows, plants: plants.map((p) => p.code), warnings, errors };
}

module.exports = { read, toHtml, parseAuditPlan, norm };
