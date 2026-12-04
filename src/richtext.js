'use strict';
/**
 * Rich-text fields (Condition, Criteria, comments, …) come from the browser editor as HTML.
 * sanitize() keeps a small allowlist of formatting tags with NO attributes (except a safe href on <a>),
 * so stored HTML can be rendered without risk. toText() gives plain text for PDFs, emails and search.
 */
const ALLOWED = new Set(['p', 'div', 'br', 'b', 'strong', 'i', 'em', 'u', 'ul', 'ol', 'li', 'a']);
const DROP_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'textarea', 'select', 'svg', 'math', 'head', 'title']);
const VOID = new Set(['br']);

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decode(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k[0] === '#') {
      const code = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[k] ?? m;
  });
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function sanitize(input) {
  if (input === null || input === undefined) return '';
  let html = String(input);
  if (!/[<>]/.test(html)) return esc(decode(html)).replace(/\r?\n/g, '<br>'); // plain text
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  let out = '';
  let skip = 0;
  for (const tok of html.split(/(<[^>]*>)/)) {
    if (!tok) continue;
    const m = /^<\s*(\/)?\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>$/.exec(tok);
    if (!m) { if (!skip) out += esc(decode(tok)); continue; }
    const closing = Boolean(m[1]);
    const name = m[2].toLowerCase();
    if (DROP_CONTENT.has(name)) { skip += closing ? -1 : (/\/\s*$/.test(m[3]) ? 0 : 1); skip = Math.max(skip, 0); continue; }
    if (skip || !ALLOWED.has(name)) continue;
    if (closing) { if (!VOID.has(name)) out += `</${name}>`; continue; }
    if (name === 'a') {
      const h = /\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[3]);
      const href = h ? decode(h[2] ?? h[3] ?? h[4] ?? '').trim() : '';
      out += /^(https?:|mailto:)/i.test(href) ? `<a href="${esc(href)}" rel="noopener noreferrer" target="_blank">` : '<a>';
      continue;
    }
    out += VOID.has(name) ? '<br>' : `<${name}>`;
  }
  return out;
}

function toText(html) {
  if (!html) return '';
  return decode(String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|div|li|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, ''))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Safe HTML for a field that may hold either editor HTML or older plain text:
 * HTML is sanitized; plain text is escaped and its line breaks kept as paragraphs.
 */
function toHtml(v) {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v);
  if (/<\/?(p|div|br|b|strong|i|em|u|ul|ol|li|a)(\s[^>]*)?\/?>/i.test(s)) return sanitize(s);
  return s.replace(/\r\n/g, '\n').split(/\n{2,}/).map((para) => `<p>${esc(para).replace(/\n/g, '<br>')}</p>`).join('');
}

const isEmpty = (html) => toText(html).replace(/\s+/g, '') === '';
const words = (html) => (toText(html).match(/\S+/g) || []).length;

module.exports = { sanitize, toText, toHtml, isEmpty, words };
