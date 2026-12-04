'use strict';
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
  const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SPRITE = (document.querySelector('svg.icon use')?.getAttribute('href') || '/static/icons.svg#').split('#')[0];
  const ICON = (n) => `<svg class="icon" aria-hidden="true"><use href="${SPRITE}#i-${n}"/></svg>`;

  // ───────── shell: sidebar + user menu ─────────
  document.addEventListener('click', (e) => {
    const side = $('#sidebar');
    if (e.target.closest('[data-toggle="sidebar"]')) { side?.classList.toggle('open'); return; }
    if (side?.classList.contains('open') && !e.target.closest('#sidebar')) side.classList.remove('open');
    $$('details.usermenu[open], details.dropdown[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false; });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    $('#sidebar')?.classList.remove('open');
    $$('details.usermenu[open], details.dropdown[open]').forEach((d) => { d.open = false; });
    $$('.combo.open').forEach((c) => c.classList.remove('open'));
  });
  $$('select[data-autosubmit]').forEach((s) => s.addEventListener('change', () => s.form.submit()));
  // Engagement Reference preview, built like the server does: CODE-YYYY(dd/mm/yyyy - dd/mm/yyyy), "-2" for a second one.
  $$('input[data-eng-ref]').forEach((out) => {
    const form = out.form; const q = (k) => form.querySelector(out.dataset[k]);
    let taken = {}; try { taken = JSON.parse(out.dataset.taken || '{}'); } catch (_) {}
    const dmy = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split('-').reverse().join('/') : '');
    const upd = () => {
      const p = q('plant'); const opt = p && p.selectedOptions[0];
      const s = (q('start') || {}).value || ''; const e = (q('end') || {}).value || '';
      if (!opt || !opt.value || !(e || s)) { out.value = ''; return; }
      const key = (opt.dataset.code || opt.textContent.trim()) + '-' + ((e || s).slice(0, 4) || (q('fy') || {}).value || '');
      const n = taken[key] || 0;
      out.value = (n ? key + '-' + (n + 1) : key) + '(' + dmy(s) + ' - ' + dmy(e) + ')';
    };
    form.addEventListener('input', upd); form.addEventListener('change', upd); upd();
  });
  // Uploaded-document viewer: picking another file reloads the frame and its links.
  $$('select[data-doc-pick]').forEach((s) => s.addEventListener('change', () => {
    const box = s.closest('dialog') || document; const id = s.value;
    const f = box.querySelector('iframe'); if (f) f.src = '/plans/documents/' + id + '?embed=1';
    box.querySelectorAll('[data-doc-link]').forEach((a) => { a.href = '/plans/documents/' + id + (a.dataset.docLink === 'download' ? '/download' : ''); });
  }));

  // ───────── modals (<dialog>) ─────────
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-modal-open]');
    if (open) { e.preventDefault(); const d = document.getElementById(open.dataset.modalOpen); if (d) { d.querySelectorAll('iframe[data-src]').forEach((f) => { if (!f.getAttribute('src')) f.src = f.dataset.src; }); d.showModal(); d.querySelector('input:not([type=hidden]),select,textarea')?.focus(); } return; }
    const close = e.target.closest('[data-modal-close]');
    if (close) { e.preventDefault(); close.closest('dialog')?.close(); }
  });
  $$('dialog[data-open]').forEach((d) => d.showModal());
  $$('dialog.modal').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  // Confirmation dialog in front of a destructive submit (e.g. Move to archive).
  document.addEventListener('submit', (e) => {
    const form = e.target;
    const btn = e.submitter;
    const sel = Array.from(form.elements).find((el) => el.dataset && el.dataset.confirmWhen);
    const needs = (btn && btn.dataset.confirmDialog) || (sel && sel.value === sel.dataset.confirmWhen && sel.dataset.confirmDialog);
    if (!needs || form.dataset.confirmed === '1') return;
    e.preventDefault();
    const d = document.getElementById(needs);
    const names = $$(`input[type=checkbox][form="${form.id}"]:checked, input[type=checkbox][data-row]:checked`).map((c) => c.dataset.label).filter(Boolean);
    const t = $('[data-confirm-count]', d); if (t) t.textContent = String(names.length || 1);
    const l = $('[data-confirm-list]', d); if (l) l.textContent = names.length ? `${names.join(', ')} will be moved to the archive and hidden from the dashboard. You can restore them later.` : l.textContent;
    d.showModal();
    $('[data-confirm-ok]', d).onclick = () => { form.dataset.confirmed = '1'; d.close(); form.requestSubmit(btn || undefined); };
  });

  // ───────── number fields: say exactly what's wrong (e.g. words typed into a number field) ─────────
  function numberMsg(el) {
    const lab = ((el.id && $(`label[for="${el.id}"]`)?.textContent) || el.name || 'This field').trim();
    const v = el.value.trim();
    const min = el.getAttribute('min'), max = el.getAttribute('max');
    const range = min !== null && max !== null ? ` from ${min} to ${max}` : '';
    if (el.validity.badInput || (v && !/^-?\d+(\.\d+)?$/.test(v))) return `${lab} must be a number${range}. Letters and symbols are not allowed (number format).`;
    if (el.validity.valueMissing) return `${lab} is required.`;
    if (el.validity.rangeUnderflow || el.validity.rangeOverflow) return `${lab} must be${range}.`;
    if (el.validity.stepMismatch) return `${lab} must be a whole number.`;
    const digits = /^\\d\{(\d+)\}$/.exec(el.getAttribute('pattern') || '');
    if (digits && v.length !== Number(digits[1])) return `${lab} must be exactly ${digits[1]} digits (keep leading zeros); you entered ${v.length}.`;
    return '';
  }
  $$('input[type=number], input[inputmode=numeric]').forEach((el) => {
    const check = () => { el.setCustomValidity(''); el.setCustomValidity(numberMsg(el)); };
    el.addEventListener('input', check);
    el.addEventListener('invalid', check);
  });

  // ───────── Report forms: picking an Engagement Reference fills in its plant ─────────
  $$('select[data-eng-plant]').forEach((s) => s.addEventListener('change', () => {
    const plant = document.getElementById(s.dataset.engPlant);
    const v = s.selectedOptions[0]?.dataset.plant;
    if (plant && v) { plant.value = v; plant.dispatchEvent(new Event('change', { bubbles: true })); }
  }));

  // ───────── Generate PAC Sequence: waterfall reorder (drag, or the up/down arrows) ─────────
  $$('[data-waterfall]').forEach((list) => {
    const form = list.closest('form');
    const dirty = form && $('[data-seq-dirty]', form);
    const renumber = () => {
      $$('.wf-item', list).forEach((li, i) => { li.style.setProperty('--i', i); const n = $('[data-wf-no]', li); if (n) n.textContent = String(i + 1); });
      if (dirty) dirty.hidden = false;
    };
    list.addEventListener('click', (e) => {
      const li = e.target.closest('.wf-item');
      if (!li) return;
      if (e.target.closest('[data-wf-up]') && li.previousElementSibling) { li.parentNode.insertBefore(li, li.previousElementSibling); renumber(); e.target.closest('button').focus(); }
      if (e.target.closest('[data-wf-down]') && li.nextElementSibling) { li.parentNode.insertBefore(li.nextElementSibling, li); renumber(); e.target.closest('button').focus(); }
    });
    let dragged = null;
    list.addEventListener('dragstart', (e) => { dragged = e.target.closest('.wf-item'); if (!dragged) return; dragged.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
    list.addEventListener('dragend', () => { if (dragged) dragged.classList.remove('dragging'); $$('.wf-item.over', list).forEach((x) => x.classList.remove('over')); dragged = null; });
    list.addEventListener('dragover', (e) => {
      const li = e.target.closest('.wf-item');
      if (!dragged || !li || li === dragged) return;
      e.preventDefault();
      $$('.wf-item.over', list).forEach((x) => x.classList.remove('over'));
      li.classList.add('over');
    });
    list.addEventListener('drop', (e) => {
      const li = e.target.closest('.wf-item');
      if (!dragged || !li || li === dragged) return;
      e.preventDefault();
      li.classList.remove('over');
      const after = $$('.wf-item', list).indexOf(dragged) < $$('.wf-item', list).indexOf(li);
      li.parentNode.insertBefore(dragged, after ? li.nextElementSibling : li);
      renumber();
    });
  });

  // ───────── data tables: show N, search, per-column filters, sort, paging ─────────
  function cellValue(row, i) { const c = row.cells[i]; return c ? (c.dataset.value ?? c.textContent.trim()) : ''; }
  function enhanceTable(table) {
    const wrap = table.closest('.table-wrap');
    if (!wrap || table.dataset.enhanced) return;
    table.dataset.enhanced = '1';
    const head = table.tHead.rows[0];
    const ths = Array.from(head.cells);
    const body = table.tBodies[0];
    const rows = Array.from(body.rows).filter((r) => !r.querySelector('td.empty'));
    const emptyTpl = body.querySelector('td.empty')?.parentElement;
    const external = table.dataset.externalFilters ? document.querySelector(table.dataset.externalFilters) : null;
    const st = { sort: -1, dir: 1, f: ths.map(() => ''), q: '', page: 1, size: Number(table.dataset.pageSize || 10) };
    const noun = table.dataset.noun || 'entries';

    const box = h('div', 'dt');
    wrap.parentNode.insertBefore(box, wrap);
    const extraIdx = ths.map((t, i) => (t.hasAttribute('data-extra') ? i : -1)).filter((i) => i >= 0);
    const bar = h('div', 'dt-bar', `<span class="dt-left"><label class="dt-len">Show <select>${[5, 10, 25, 50, 100].map((n) => `<option ${n === st.size ? 'selected' : ''}>${n}</option>`).join('')}</select> entries</label>
      <details class="dropdown dt-export"><summary class="btn sm export-btn">${ICON('download')}Export Data</summary><div class="menu">
        <button type="button" data-export="xlsx">${ICON('download')}Excel</button><button type="button" data-export="csv">${ICON('file-text')}CSV</button><button type="button" data-export="print">${ICON('file-text')}Print</button></div></details></span>
      <div class="dt-right">${extraIdx.length ? `<button type="button" class="btn sm secondary dt-more" aria-pressed="false">Show all fields (+${extraIdx.length})</button>` : ''}<button type="button" class="dt-clear">Clear filters</button><label class="dt-search">Search: <span class="dt-search-in">${ICON('search')}<input type="search" placeholder="Search all columns"></span></label></div>`);
    if (table.dataset.toolbarExtra) bar.querySelector('.dt-left').insertAdjacentHTML('beforeend', document.querySelector(table.dataset.toolbarExtra).innerHTML);
    box.append(bar, wrap);
    const foot = h('div', 'dt-foot');
    box.append(foot);

    // header sort + filter row
    let filterRow = null;
    if (!external && table.dataset.filterRow !== 'off') { filterRow = table.tHead.insertRow(); filterRow.className = 'dt-filters'; }
    ths.forEach((th, i) => {
      const kind = th.dataset.filter || (th.querySelector('input[type=checkbox]') ? 'none' : 'text');
      if (th.dataset.sort !== 'none' && kind !== 'none' || th.dataset.sort === 'on') {
        th.classList.add('sortable'); th.tabIndex = 0; th.setAttribute('aria-sort', 'none');
        const go = () => { st.dir = st.sort === i ? -st.dir : 1; st.sort = i; st.page = 1; render(); };
        th.addEventListener('click', go); th.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
      }
      if (!filterRow) return;
      const cell = document.createElement('th');
      filterRow.appendChild(cell);
      if (kind === 'none') return;
      let input;
      if (kind === 'select') {
        const vals = [...new Set(rows.map((r) => cellValue(r, i)).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        input = h('select', '', `<option value="">${th.dataset.all ? 'All' : 'Select'}</option>${vals.map((v) => `<option>${escapeHtml(v)}</option>`).join('')}`);
      } else {
        input = h('input');
        input.type = kind === 'date' ? 'text' : 'search';
        input.placeholder = kind === 'date' ? 'yyyy-mm-dd' : (th.dataset.placeholder || 'Search');
      }
      input.setAttribute('aria-label', `Filter ${th.textContent.trim()}`);
      input.addEventListener('input', () => { st.f[i] = input.value.trim().toLowerCase(); st.page = 1; render(); });
      cell.appendChild(input);
    });
    const defIdx = ths.findIndex((t) => t.dataset.defaultSort);
    if (defIdx >= 0) { st.sort = defIdx; st.dir = ths[defIdx].dataset.defaultSort === 'desc' ? -1 : 1; }

    $('select', bar).addEventListener('change', (e) => { st.size = Number(e.target.value); st.page = 1; render(); });
    $('input[type=search]', bar).addEventListener('input', (e) => { st.q = e.target.value.trim().toLowerCase(); st.page = 1; render(); });
    $('.dt-clear', bar).addEventListener('click', () => {
      st.f = ths.map(() => ''); st.q = ''; st.page = 1;
      $$('input,select', filterRow || h('tr')).forEach((x) => { x.value = ''; });
      $('input[type=search]', bar).value = '';
      if (external) $$('[data-col]', external).forEach((x) => { x.value = ''; x.dispatchEvent(new Event('change')); });
      render();
    });
    if (external) {
      $$('[data-col]', external).forEach((x) => {
        const upd = () => { st.f[Number(x.dataset.col)] = x.value.trim().toLowerCase(); st.page = 1; render(); chips(); };
        x.addEventListener('input', upd); x.addEventListener('change', upd);
      });
      const chipsBox = $('[data-active-filters]', external);
      function chips() {
        if (!chipsBox) return;
        const on = $$('[data-col]', external).filter((x) => x.value);
        chipsBox.hidden = !on.length;
        $('.chips', chipsBox).innerHTML = on.map((x) => `<button type="button" class="chip" data-col="${x.dataset.col}">${escapeHtml(x.dataset.label)}: ${escapeHtml(x.selectedOptions ? x.selectedOptions[0].text : x.value)} ×</button>`).join('');
      }
      chipsBox?.addEventListener('click', (e) => {
        const c = e.target.closest('.chip'); if (!c) return;
        const x = $(`[data-col="${c.dataset.col}"]:not(.chip)`, external); x.value = ''; x.dispatchEvent(new Event('change'));
      });
      $('[data-clear-all]', external)?.addEventListener('click', (e) => { e.preventDefault(); $('.dt-clear', bar).click(); });
    }

    function render() {
      ths.forEach((th, i) => { th.dataset.dir = st.sort === i ? (st.dir > 0 ? 'asc' : 'desc') : ''; th.setAttribute('aria-sort', st.sort === i ? (st.dir > 0 ? 'ascending' : 'descending') : 'none'); });
      let list = rows.filter((r) => {
        for (let i = 0; i < st.f.length; i++) {
          if (!st.f[i]) continue;
          const v = cellValue(r, i).toLowerCase();
          const kind = ths[i].dataset.filter;
          if (kind === 'select' ? v !== st.f[i] : !v.includes(st.f[i])) return false;
        }
        return !st.q || r.textContent.toLowerCase().includes(st.q);
      });
      if (st.sort >= 0) {
        const i = st.sort;
        list = list.slice().sort((a, b) => {
          const x = cellValue(a, i), y = cellValue(b, i);
          const nx = Number(x.replace(/,/g, '')), ny = Number(y.replace(/,/g, ''));
          const r = x !== '' && y !== '' && !isNaN(nx) && !isNaN(ny) ? nx - ny : x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
          return r * st.dir;
        });
      }
      const pages = Math.max(1, Math.ceil(list.length / st.size));
      st.page = Math.min(st.page, pages);
      const from = (st.page - 1) * st.size;
      const shown = new Set(list.slice(from, from + st.size));
      rows.forEach((r) => { r.hidden = !shown.has(r); });
      list.forEach((r) => body.appendChild(r));
      let empty = body.querySelector('tr.dt-empty');
      if (!list.length) {
        if (!empty) { empty = emptyTpl ? emptyTpl : h('tr', '', `<td class="empty" colspan="${ths.length}">No matching ${noun}.</td>`); empty.classList.add('dt-empty'); body.appendChild(empty); }
        empty.hidden = false;
        if (rows.length) empty.querySelector('td').textContent = `No matching ${noun}. Try clearing the filters.`;
      } else if (empty) empty.hidden = true;
      const to = Math.min(from + st.size, list.length);
      const pageBtns = [];
      const add = (label, p, dis, cur) => pageBtns.push(`<button type="button" class="pg${cur ? ' cur' : ''}" ${dis ? 'disabled' : ''} data-p="${p}" ${cur ? 'aria-current="page"' : ''}>${label}</button>`);
      add('‹ Previous', st.page - 1, st.page === 1);
      const span = [...new Set([1, st.page - 1, st.page, st.page + 1, pages])].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
      span.forEach((p, k) => { if (k && p - span[k - 1] > 1) pageBtns.push('<span class="pg-gap">…</span>'); add(p, p, false, p === st.page); });
      add('Next ›', st.page + 1, st.page === pages);
      foot.innerHTML = `<span>Showing ${list.length ? from + 1 : 0} to ${to} of ${list.length} ${noun}${list.length !== rows.length ? ` (filtered from ${rows.length})` : ''}</span><span class="pager">${pageBtns.join('')}</span>`;
      updateSelection();
    }
    foot.addEventListener('click', (e) => { const b = e.target.closest('.pg'); if (b && !b.disabled) { st.page = Number(b.dataset.p); render(); } });
    render();

    // Compact view: columns marked data-extra stay hidden until "Show all fields".
    if (extraIdx.length) {
      const mark = (tr) => extraIdx.forEach((i) => tr.cells[i]?.classList.add('x-col'));
      Array.from(table.tHead.rows).forEach(mark); rows.forEach(mark);
      const key = `aims:allfields:${location.pathname}`;
      const btn = $('.dt-more', bar);
      const set = (on) => {
        table.classList.toggle('dt-compact', !on);
        btn.setAttribute('aria-pressed', String(on));
        btn.textContent = on ? 'Show fewer fields' : `Show all fields (+${extraIdx.length})`;
        try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* private mode */ }
      };
      let saved = null; try { saved = localStorage.getItem(key); } catch { /* ignore */ }
      set(saved === '1');
      btn.addEventListener('click', () => set(table.classList.contains('dt-compact')));
    }

    // Export Data: Excel / CSV / Print of every row that passes the current filters and sort (all pages).
    const exportCols = ths.map((t, i) => ({ i, name: t.textContent.replace(/\s+/g, ' ').trim() }))
      .filter((c) => c.name && ths[c.i].dataset.export !== 'none' && !ths[c.i].querySelector('input[type=checkbox]'));
    const textOf = (td) => {
      if (!td) return '';
      if (td.dataset.export !== undefined) return td.dataset.export;
      const parts = [];
      const walkNodes = (n) => n.childNodes.forEach((c) => {
        if (c.nodeType === 3) parts.push(c.nodeValue);
        else if (c.nodeType === 1 && !['BUTTON', 'SCRIPT', 'TEMPLATE', 'SELECT', 'INPUT'].includes(c.tagName)) { parts.push(' '); walkNodes(c); parts.push(' '); }
      });
      walkNodes(td);
      return parts.join('').replace(/\s+/g, ' ').trim();
    };
    const passes = (r) => {
      for (let i = 0; i < st.f.length; i++) {
        if (!st.f[i]) continue;
        const v = cellValue(r, i).toLowerCase();
        if (ths[i].dataset.filter === 'select' ? v !== st.f[i] : !v.includes(st.f[i])) return false;
      }
      return !st.q || r.textContent.toLowerCase().includes(st.q);
    };
    // body.rows is already in the current sort order (render() re-appends rows sorted).
    const currentRows = () => Array.from(body.rows).filter((r) => rows.includes(r) && passes(r)).map((r) => exportCols.map((c) => textOf(r.cells[c.i])));
    const title = table.dataset.exportName || document.querySelector('.page-head h1')?.textContent.trim() || document.title;
    const fileBase = `${title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_') || 'export'}_${new Date().toISOString().slice(0, 10)}`;
    const exportMenu = $('.dt-export', bar);
    exportMenu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-export]'); if (!b) return;
      exportMenu.open = false;
      const headers = exportCols.map((c) => c.name);
      const data = currentRows();
      if (b.dataset.export === 'csv') {
        const q = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
        const csv = '﻿' + [headers, ...data].map((r) => r.map((v) => q(String(v))).join(',')).join('\r\n');
        const a = h('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); a.download = `${fileBase}.csv`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.parentNode?.removeChild(a); }, 500);
      } else if (b.dataset.export === 'xlsx') {
        const f = h('form'); f.method = 'post'; f.action = '/export/table'; f.hidden = true;
        const add = (n, v) => { const i = h('input'); i.type = 'hidden'; i.name = n; i.value = v; f.appendChild(i); };
        add('_csrf', document.querySelector('meta[name="csrf-token"]')?.content || '');
        add('payload', JSON.stringify({ title, file: fileBase, headers, rows: data }));
        document.body.appendChild(f); f.submit(); setTimeout(() => f.parentNode?.removeChild(f), 1000);
      } else printTable(title, headers, data);
    });

    // Row details: click a row to see every field, including the hidden ones.
    if (table.hasAttribute('data-row-details')) {
      table.classList.add('rows-clickable');
      body.addEventListener('click', (e) => {
        if (e.target.closest('a,button,input,select,label,textarea,summary')) return;
        const tr = e.target.closest('tr'); if (!tr || !rows.includes(tr)) return;
        let d = $('#dt-details');
        if (!d) { d = h('dialog', 'modal', ''); d.id = 'dt-details'; document.body.appendChild(d); d.addEventListener('click', (ev) => { if (ev.target === d) d.close(); }); }
        const items = ths.map((t, i) => ({ k: t.textContent.trim(), cell: tr.cells[i] })).filter((x) => x.k && x.cell && !x.cell.querySelector('input[type=checkbox]'));
        const headIdx = ths.findIndex((t) => /l2|title|heading/i.test(t.textContent));
        d.innerHTML = `<div class="modal-h"><h2>${escapeHtml(textOf(tr.cells[headIdx >= 0 ? headIdx : 0]) || 'Details')}</h2><button class="modal-x" data-modal-close aria-label="Close">×</button></div>
          <div class="modal-b"><dl class="details-list">${items.map((x) => `<dt>${escapeHtml(x.k)}</dt><dd>${x.cell.innerHTML.trim() || '<span class="muted">—</span>'}</dd>`).join('')}</dl></div>
          <div class="modal-f end"><button class="btn ghost" data-modal-close>Close</button></div>`;
        d.showModal();
      });
    }
  }

  function printTable(title, headers, data) {
    const frame = h('iframe'); frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
      body{font:12px/1.4 Arial,Helvetica,sans-serif;color:#111;margin:18px} h1{font-size:16px;margin:0 0 4px} p{margin:0 0 12px;color:#555}
      table{border-collapse:collapse;width:100%} th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top} th{background:#e8efe9}
      @page{size:landscape;margin:12mm}</style></head><body><h1>${escapeHtml(title)}</h1><p>Druk Green Power Corporation · AIMS · printed ${escapeHtml(new Date().toLocaleString())}</p>
      <table><thead><tr>${headers.map((x) => `<th>${escapeHtml(x)}</th>`).join('')}</tr></thead><tbody>${data.map((r) => `<tr>${r.map((v) => `<td>${escapeHtml(v)}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${headers.length}">No data available in table</td></tr>`}</tbody></table></body></html>`);
    doc.close();
    setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(() => frame.parentNode?.removeChild(frame), 1000); }, 150);
  }
  // Uploaded audit plan: print just the document.
  $$('[data-print-doc]').forEach((b) => b.addEventListener('click', () => window.print()));
  $$('table[data-table]').forEach(enhanceTable);

  // ───────── row selection + selection bar ─────────
  function updateSelection() {
    $$('[data-selbar]').forEach((bar) => {
      const group = bar.dataset.selbar;
      const n = $$(`input[type=checkbox][data-row="${group}"]:checked`).length;
      bar.hidden = n === 0;
      const t = $('[data-sel-count]', bar); if (t) t.textContent = `${n} ${n === 1 ? bar.dataset.one : bar.dataset.many} selected`;
    });
    $$('[data-check-all]').forEach((all) => {
      const vis = $$(`input[type=checkbox][data-row="${all.dataset.checkAll}"]`).filter((b) => !b.closest('tr')?.hidden);
      all.checked = vis.length > 0 && vis.every((b) => b.checked);
      all.indeterminate = !all.checked && vis.some((b) => b.checked);
    });
  }
  document.addEventListener('change', (e) => {
    const all = e.target.closest('[data-check-all]');
    if (all) $$(`input[type=checkbox][data-row="${all.dataset.checkAll}"]`).forEach((b) => { if (!b.closest('tr')?.hidden) b.checked = all.checked; });
    if (all || e.target.matches('input[type=checkbox][data-row]')) updateSelection();
  });
  updateSelection();

  // Action modal: column → value pickers
  $$('[data-action-form]').forEach((f) => {
    // Fields sit in a modal and join the form through form="…", so look them up via form.elements.
    const action = Array.from(f.elements).find((el) => el.name === 'action' && el.tagName === 'SELECT');
    const col = Array.from(f.elements).find((el) => el.name === 'column');
    if (!action || !col) return;
    const scope = action.closest('dialog') || document;
    const colWrap = $('[data-col-wrap]', scope);
    const sync = () => {
      const edit = action.value === 'edit';
      colWrap.hidden = !edit; col.required = edit;
      $$('[data-value-for]', scope).forEach((w) => {
        const on = edit && w.dataset.valueFor === col.value;
        w.hidden = !on; const s = $('select', w); s.disabled = !on; s.required = on;
      });
    };
    action.addEventListener('change', sync); col.addEventListener('change', sync); sync();
  });

  // ───────── signature upload: remove the paper background ─────────
  // The chosen image is redrawn on a canvas: near-white pixels become transparent (soft edge), the empty margin
  // is trimmed, and the input's file is replaced by the PNG, so the letter shows only the ink.
  $$('input[type=file][name=signature]').forEach((input) => {
    const preview = h('div', 'sig-preview');
    preview.hidden = true;
    input.after(preview);
    let busy = false;
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      if (busy || !f || !/^image\/(png|jpe?g)$/i.test(f.type)) return;
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(img.src);
        const c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
        let minX = c.width, minY = c.height, maxX = -1, maxY = -1;
        for (let i = 0; i < p.length; i += 4) {
          const lum = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
          // 215+ = paper (transparent); 160–215 fades out; darker = ink, kept.
          const a = lum >= 215 ? 0 : lum <= 160 ? 255 : Math.round(255 * (215 - lum) / 55);
          p[i + 3] = Math.min(p[i + 3], a);
          if (p[i + 3] > 24) { const px = (i / 4) % c.width, py = Math.floor(i / 4 / c.width); if (px < minX) minX = px; if (px > maxX) maxX = px; if (py < minY) minY = py; if (py > maxY) maxY = py; }
        }
        x.putImageData(d, 0, 0);
        if (maxX < 0) return; // nothing but background: keep the original file
        const pad = 6, cx = Math.max(0, minX - pad), cy = Math.max(0, minY - pad);
        const out = document.createElement('canvas');
        out.width = Math.min(c.width, maxX + pad) - cx + 1; out.height = Math.min(c.height, maxY + pad) - cy + 1;
        out.getContext('2d').drawImage(c, cx, cy, out.width, out.height, 0, 0, out.width, out.height);
        out.toBlob((blob) => {
          if (!blob) return;
          const dt = new DataTransfer();
          dt.items.add(new File([blob], f.name.replace(/\.[^.]+$/, '') + '.png', { type: 'image/png' }));
          busy = true; input.files = dt.files; busy = false;
          preview.innerHTML = '';
          const im = new Image(); im.src = URL.createObjectURL(blob); im.alt = 'Signature with background removed';
          preview.append(im, h('span', 'hint', 'Background removed. This is how it will appear on the letter.'));
          preview.hidden = false;
        }, 'image/png');
      };
      img.src = URL.createObjectURL(f);
    });
  });

  // ───────── rich text editor ─────────
  $$('textarea[data-rich]').forEach((ta) => {
    const ro = ta.readOnly || ta.disabled;
    const box = h('div', 'rte' + (ro ? ' ro' : ''));
    const tools = [['undo', '↶', 'Undo'], ['redo', '↷', 'Redo'], ['|'], ['bold', '<b>B</b>', 'Bold'], ['italic', '<i>I</i>', 'Italic'], ['underline', '<u>U</u>', 'Underline'], ['|'],
      ['insertUnorderedList', '• List', 'Bulleted list'], ['insertOrderedList', '1. List', 'Numbered list'], ['createLink', 'Link', 'Insert link']];
    if (!ro) box.appendChild(h('div', 'rte-bar', tools.map((t) => (t[0] === '|' ? '<span class="sep"></span>' : `<button type="button" data-cmd="${t[0]}" title="${t[2]}" aria-label="${t[2]}">${t[1]}</button>`)).join('')));
    const ed = h('div', 'rte-body');
    ed.innerHTML = ta.value;
    if (!ro) { ed.contentEditable = 'true'; ed.setAttribute('role', 'textbox'); ed.setAttribute('aria-multiline', 'true'); }
    const lbl = ta.id && $(`label[for="${ta.id}"]`); if (lbl) { ed.setAttribute('aria-label', lbl.textContent.replace('*', '').trim()); lbl.addEventListener('click', () => ed.focus()); }
    if (ta.placeholder) ed.dataset.placeholder = ta.placeholder;
    const count = h('div', 'rte-foot');
    const sync = () => { ta.value = ed.innerHTML; const w = (ed.innerText.match(/\S+/g) || []).length; count.textContent = `${w} word${w === 1 ? '' : 's'}`; ed.classList.toggle('is-empty', !ed.innerText.trim()); };
    ed.addEventListener('input', sync);
    box.append(ed, count);
    ta.hidden = true;
    ta.after(box);
    sync();
    box.addEventListener('mousedown', (e) => { if (e.target.closest('[data-cmd]')) e.preventDefault(); });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-cmd]'); if (!b) return;
      ed.focus();
      if (b.dataset.cmd === 'createLink') {
        // No browser prompt dialogs: link the selected text when it is itself a web address.
        const sel = String(window.getSelection()).trim();
        const href = /^(https?:\/\/|mailto:)/i.test(sel) ? sel : (/^www\./i.test(sel) ? `https://${sel}` : null);
        if (href) document.execCommand('createLink', false, href); else b.title = 'Select a web address (https://…) first';
      } else document.execCommand(b.dataset.cmd, false, null);
      sync();
    });
    ta.form?.addEventListener('submit', sync, true);
  });

  // ───────── drag & drop file picker ─────────
  $$('input[type=file][data-dropzone]').forEach((input) => {
    const accept = (input.dataset.accept || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const maxMb = Number(input.dataset.maxMb || 10);
    const zone = h('div', 'dropzone', `${ICON('upload')}<span><button type="button" class="dz-pick">${input.multiple ? 'Choose Files' : 'Choose File'}</button> or drag files here</span>`);
    const list = h('ul', 'dz-list');
    const err = h('div', 'dz-err');
    input.classList.add('dz-input');
    input.after(zone, list, err);
    zone.prepend(input);
    let files = [];
    const fmt = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
    const apply = () => {
      const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f)); input.files = dt.files;
      list.innerHTML = files.map((f, i) => `<li>${ICON('paperclip')}<span class="n">${escapeHtml(f.name)}</span><span class="s">${fmt(f.size)}</span><button type="button" data-rm="${i}">Remove</button></li>`).join('');
    };
    const addFiles = (incoming) => {
      const bad = [];
      for (const f of incoming) {
        const ext = '.' + f.name.split('.').pop().toLowerCase();
        if (accept.length && !accept.includes(ext)) { bad.push(`${f.name} was not added: file type not allowed.`); continue; }
        if (f.size > maxMb * 1048576) { bad.push(`${f.name} was not added: larger than ${maxMb} MB.`); continue; }
        if (!input.multiple) files = [];
        files.push(f);
      }
      err.innerHTML = bad.map(escapeHtml).join('<br>');
      apply();
    };
    $('.dz-pick', zone).addEventListener('click', () => input.click());
    input.addEventListener('change', () => { if (input.dataset.applying) return; const inc = Array.from(input.files); input.dataset.applying = '1'; addFiles(inc); delete input.dataset.applying; });
    ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('over'); }));
    zone.addEventListener('drop', (e) => addFiles(Array.from(e.dataTransfer.files)));
    list.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { files.splice(Number(b.dataset.rm), 1); apply(); } });
  });

  // ───────── searchable select ─────────
  $$('select[data-search]').forEach((sel) => {
    const combo = h('div', 'combo');
    const btn = h('button', 'combo-btn'); btn.type = 'button';
    const panel = h('div', 'combo-panel', `<span class="combo-q">${ICON('search')}<input type="search" placeholder="Search…" aria-label="Search options"></span><ul role="listbox"></ul>`);
    sel.after(combo); combo.append(sel, btn, panel); sel.classList.add('combo-native');
    const q = $('input', panel), ul = $('ul', panel);
    const label = () => { btn.textContent = sel.selectedOptions[0]?.text || 'Select'; btn.classList.toggle('placeholder', !sel.value); btn.disabled = sel.disabled; };
    const draw = () => {
      const needle = q.value.trim().toLowerCase();
      ul.innerHTML = Array.from(sel.options).filter((o) => !o.hidden && (!needle || o.text.toLowerCase().includes(needle)))
        .map((o) => `<li role="option" data-v="${escapeHtml(o.value)}" aria-selected="${o.selected}">${escapeHtml(o.text)}</li>`).join('') || '<li class="none">No matches</li>';
    };
    btn.addEventListener('click', () => { combo.classList.toggle('open'); if (combo.classList.contains('open')) { q.value = ''; draw(); q.focus(); } });
    q.addEventListener('input', draw);
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ul.querySelector('li[data-v]')?.click(); } });
    ul.addEventListener('click', (e) => { const li = e.target.closest('li[data-v]'); if (!li) return; sel.value = li.dataset.v; sel.dispatchEvent(new Event('change', { bubbles: true })); combo.classList.remove('open'); btn.focus(); });
    document.addEventListener('click', (e) => { if (!combo.contains(e.target)) combo.classList.remove('open'); });
    sel.addEventListener('change', label);
    sel.addEventListener('aims:refresh', label);
    label();
  });

  // ───────── cascading selects (Plant → Division → Unit, etc.) ─────────
  $$('select[data-parent]').forEach((child) => {
    const parent = document.querySelector(child.dataset.parent);
    if (!parent) return;
    const sync = (reset) => {
      const pv = parent.value;
      let keep = false;
      Array.from(child.options).forEach((o) => {
        if (!o.value) return;
        const ok = !!pv && (o.dataset.parents || '').split(' ').includes(pv);
        o.hidden = !ok; o.disabled = !ok;
        if (ok && o.selected) keep = true;
      });
      if (reset && !keep) child.value = '';
      child.disabled = !pv || child.dataset.locked === '1';
      child.dispatchEvent(new Event('aims:refresh'));
      child.dispatchEvent(new Event('change', { bubbles: true }));
    };
    parent.addEventListener('change', () => sync(true));
    sync(false);
  });

  // Audit notification picked on a PAC → fills plant and dates.
  const notif = $('#pac-notification');
  if (notif) {
    const fill = () => {
      const o = notif.selectedOptions[0];
      if (!o || !o.value) return;
      const plant = $('#pac-plant');
      if (plant && plant.value !== o.dataset.plant) { plant.value = o.dataset.plant; plant.dispatchEvent(new Event('change', { bubbles: true })); plant.dispatchEvent(new Event('aims:refresh')); }
      $('#pac-from').value = o.dataset.from || ''; $('#pac-to').value = o.dataset.to || '';
    };
    notif.addEventListener('change', fill);
  }

  // ───────── chips multi-select ─────────
  $$('select[multiple][data-chips]').forEach((sel) => {
    const box = h('div', 'chipbox');
    const input = h('input'); input.type = 'text'; input.placeholder = sel.dataset.placeholder || 'Add…'; input.setAttribute('aria-label', sel.dataset.placeholder || 'Add');
    const menu = h('ul', 'chip-menu');
    sel.after(box); box.append(sel, input, menu); sel.hidden = true;
    const draw = () => {
      $$('.chip', box).forEach((c) => c.remove());
      Array.from(sel.selectedOptions).forEach((o) => box.insertBefore(h('span', 'chip', `${escapeHtml(o.text)} <button type="button" aria-label="Remove ${escapeHtml(o.text)}" data-v="${escapeHtml(o.value)}">×</button>`), input));
      const needle = input.value.trim().toLowerCase();
      const opts = Array.from(sel.options).filter((o) => !o.selected && (!needle || o.text.toLowerCase().includes(needle)));
      menu.innerHTML = opts.map((o) => `<li data-v="${escapeHtml(o.value)}">${escapeHtml(o.text)}</li>`).join('');
      menu.hidden = !(document.activeElement === input && opts.length);
    };
    box.addEventListener('click', (e) => {
      const rm = e.target.closest('.chip button');
      if (rm) { Array.from(sel.options).find((o) => o.value === rm.dataset.v).selected = false; draw(); return; }
      const li = e.target.closest('li[data-v]');
      if (li) { Array.from(sel.options).find((o) => o.value === li.dataset.v).selected = true; input.value = ''; draw(); input.focus(); return; }
      input.focus();
    });
    input.addEventListener('input', draw); input.addEventListener('focus', draw);
    input.addEventListener('blur', () => setTimeout(() => { menu.hidden = true; }, 150));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); menu.querySelector('li')?.click(); }
      if (e.key === 'Backspace' && !input.value) { const last = Array.from(sel.selectedOptions).pop(); if (last) { last.selected = false; draw(); } }
    });
    draw();
  });

  // ───────── character counters ─────────
  $$('input[data-count], textarea[data-count]').forEach((el) => {
    const out = h('div', 'hint counter');
    el.after(out);
    const upd = () => { out.textContent = `${el.value.length} / ${el.maxLength} characters`; };
    el.addEventListener('input', upd); upd();
  });

  // Head section: "Other Report Category Comment" required only for Other.
  $$('[data-required-when]').forEach((el) => {
    const [name, value] = el.dataset.requiredWhen.split('=');
    const sync = () => {
      const on = !!$(`input[name="${name}"][value="${value}"]:checked`);
      el.required = on; el.closest('.field')?.classList.toggle('is-required', on);
    };
    $$(`input[name="${name}"]`).forEach((r) => r.addEventListener('change', sync)); sync();
  });

  // Live risk rating preview (3×3 matrix).
  const L = $('#likelihood'), I = $('#impact'), out = $('#risk-preview');
  if (L && I && out) {
    const lv = ['Low', 'Medium', 'High'];
    const calc = () => {
      const s = (lv.indexOf(L.value) + 1) * (lv.indexOf(I.value) + 1);
      const r = !s ? '' : s >= 6 ? 'High' : s >= 3 ? 'Medium' : 'Low';
      out.textContent = r || '—';
      out.className = 'badge ' + ({ High: 'b-bad', Medium: 'b-warn', Low: 'b-ok' }[r] || '');
      out.closest('.risk-box')?.setAttribute('data-risk', r);
    };
    L.addEventListener('change', calc); I.addEventListener('change', calc); calc();
  }

  // Clearance review: "Issue" needs the acknowledgement when open items exist.
  const ack = $('#acknowledge'), issueBtn = $('#issue-btn');
  if (ack && issueBtn) { const s = () => { issueBtn.disabled = !ack.checked; }; ack.addEventListener('change', s); s(); }

  // Upload progress (NFR 5.2) for multipart forms marked data-progress.
  $$('form[data-progress]').forEach((form) => {
    form.addEventListener('submit', (e) => {
      if (e.defaultPrevented) return;
      const hasFile = $$('input[type=file]', form).some((i) => i.files && i.files.length);
      if (!hasFile || !window.FormData) return;
      e.preventDefault();
      $$('textarea[data-rich]', form).forEach((ta) => { const ed = ta.nextElementSibling?.querySelector('.rte-body'); if (ed) ta.value = ed.innerHTML; });
      const fd = new FormData(form);
      if (e.submitter && e.submitter.name) fd.append(e.submitter.name, e.submitter.value);
      let box = $('.progress', form);
      if (!box) { box = h('div', 'progress', '<div class="bar"></div><span class="pct"></span>'); (form.querySelector('.form-actions') || form).appendChild(box); }
      box.hidden = false;
      const bar = $('.bar', box), pct = $('.pct', box);
      $$('button', form).forEach((b) => { b.disabled = true; });
      const xhr = new XMLHttpRequest();
      xhr.open('POST', form.action);
      xhr.upload.addEventListener('progress', (ev) => {
        if (!ev.lengthComputable) return;
        const p = Math.round((ev.loaded / ev.total) * 100);
        bar.style.width = p + '%';
        pct.textContent = p < 100 ? `Uploading ${p}%` : 'Processing…';
      });
      xhr.addEventListener('load', () => {
        if (xhr.responseURL && xhr.responseURL !== form.action && xhr.status < 400) { window.location.href = xhr.responseURL; return; }
        document.open(); document.write(xhr.responseText); document.close();
      });
      xhr.addEventListener('error', () => { pct.textContent = 'Upload failed. Check your connection and try again.'; $$('button', form).forEach((b) => { b.disabled = false; }); });
      xhr.send(fd);
    });
  });
})();
