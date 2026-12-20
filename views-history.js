/*
 * ประวัติ (v12.0): the household's item history, newest first, grouped by day; one line per batch
 * ("ปีเก้ ทำกะเพราไก่: ไก่ 1 ที่, ไข่ 2 ฟอง"). Filters: item, member, action. 7 days per page + "ดูเพิ่ม".
 * Read-only for everyone. v23.0: admins get "ยกเลิกรายการนี้" on app actions of the last 7 days (preview, then undo);
 * an undone entry stays, marked "ยกเลิกแล้ว · โดย <name>".
 * v34.0 สถิติ (the second section): food saved ~฿, ตู้ตรง % + weekly check streak, 30-day value chart (in / used / tossed),
 * top used / tossed, last week's badges. Every ฿ is an estimate (~, ประมาณ). Opened from the LINE monthly card with &page=stats.
 */
(function () {
  'use strict';
  const K = window.KAWO, el = K.el;
  const SECTIONS = [
    { id: 'history', label: '📜 ประวัติ' },
    { id: 'stats', label: '📊 สถิติ' },   // v34.0
  ];
  const ACTION_TH = { add: 'เพิ่ม', shopping_confirm: 'ซื้อเข้าตู้', use: 'ใช้', toss: 'ทิ้ง', move: 'ย้าย',
    stock_check_remove: 'หมดแล้ว (เช็กของ)', stock_check_add: 'เจอเพิ่ม (เช็กของ)', expiry_extend: 'ยังดีอยู่ (ต่อวันหมด)', chore_done: 'ทำงานบ้าน',
    rename: 'แก้ชื่อ', owner_set: 'เปลี่ยนคนซื้อ', cooked: '🍳 ทำเมนู', undo: 'เลิกทำ', mixed: 'ทำรายการ' };   // v32.0 rename
  let section = 'history';
  let H = null;            // {days, next, members, items, actions}
  let filters = { item: '', member: '', action: '' };
  let loading = false;

  let ST = null, stLoading = false;   // v34.0 สถิติ data
  function reset() { H = null; ST = null; }
  K.onHousehold(function () { reset(); filters = { item: '', member: '', action: '' }; });
  // v34.0: the main page's value line and the LINE monthly card (&page=stats) open สถิติ
  K.showStats = function () { section = 'stats'; ST = null; K.go('history'); K.render(); };

  async function load(more) {
    if (loading) return;
    loading = true; K.render();
    const res = await K.call('history', Object.assign({ before: more && H ? H.next : undefined }, filters));
    loading = false;
    if (!res.ok) { K.toast(K.errorText(res), true); K.render(); return; }
    const d = res.data;
    if (more && H) { H.days = H.days.concat(d.days); H.next = d.next; } else H = d;
    K.render();
  }

  const select = function (label, options, value, onChange) {
    const s = el('select', { 'aria-label': label }, options.map(function (o) { return el('option', { value: o.v, selected: o.v === value ? true : null, text: o.t }); }));
    s.addEventListener('change', function () { onChange(s.value); });
    return s;
  };

  function itemText(i) {
    let q = '';
    if (i.qty !== null && i.qty !== undefined && i.unit !== 'มี/หมด') q = i.unit === 'ชิ้น' ? (i.qty !== 1 ? ' ×' + i.qty : '') : ' ' + i.qty + ' ' + i.unit;
    return i.item + q + (i.to && i.from && i.to !== i.from ? ' → ' + K.locTh(i.to) : '');
  }

  /** v17.0: call names on chore lines ("พี่หมีล้างจาน (อาเด๊ะบันทึก)"). */
  function callOf(name) { const m = (K.S.members || []).filter(function (x) { return x.name === name; })[0]; return (m && m.callName) || name; }

  function groupLine(g) {
    if (g.action === 'chore_done') {
      const i = g.items[0] || {};
      return callOf(g.who) + i.item + (i.detail ? ' (' + callOf(i.detail) + 'บันทึก)' : '');
    }
    if (g.action === 'rename') { const i = g.items[0] || {}; return g.who + ' แก้ชื่อ ' + (i.detail || '') + ' → ' + i.item; }   // v32.0
    if (g.action === 'owner_set') { const i = g.items[0] || {}; return g.who + ' เปลี่ยนคนซื้อ ' + i.item + (i.detail ? ' (' + i.detail + ')' : ''); }   // v37.0
    const items = g.items.map(itemText).join(', ');
    if (g.recipe) return g.who + ' ทำ' + g.recipe + ': ' + items;
    if (g.batch && g.action === 'shopping_confirm') return g.who + ' ซื้อของเข้าตู้: ' + items;
    if (g.batch && g.action === 'use' && g.items.length > 1) return g.who + ' ใช้ทำกับข้าว: ' + items;
    return g.who + ' ' + (ACTION_TH[g.action] || g.action) + ' ' + items;
  }

  /** v23.0: admin undo: the server says what would change, the admin confirms, then it is undone. */
  async function adminUndo(g) {
    const pv = await K.call('adminUndoPreview', { batch: g.undoId });
    if (!pv.ok) { K.toast(K.errorText(pv), true); return; }
    K.sheet(function (close) {
      return [
        el('h3', { text: pv.data.title }),
        el('div', { class: 'sub', text: groupLine(g) }),
        el('ul', { class: 'undo-lines' }, pv.data.lines.map(function (l) { return el('li', { text: l }); })),
        el('div', { class: 'btns' }, [
          el('button', { class: 'btn', type: 'button', text: 'ไม่ยกเลิก', on: { click: close } }),
          pv.data.can ? el('button', { class: 'btn primary danger', type: 'button', text: 'ยกเลิกรายการนี้', on: { click: async function () {
            close();
            const res = await K.write('adminUndo', { batch: g.undoId });
            if (res && res.ok) { reset(); load(false); }
          } } }) : null,
        ]),
      ];
    });
  }
  function bkkDay(ms) { return new Date(ms + 7 * 3600e3).toISOString().slice(0, 10); }
  function hhmm(ms) { const t = new Date(ms); return ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2); }

  function dayTitle(day) {
    const today = K.S.meta.today;
    const y = new Date(new Date(today + 'T12:00:00Z').getTime() - 864e5).toISOString().slice(0, 10);
    return day === today ? 'วันนี้' : day === y ? 'เมื่อวาน' : K.thDate(day);
  }

  function renderHistory(wrap) {
    if (!H) {
      if (!loading) setTimeout(function () { load(false); }, 0);
      wrap.appendChild(el('p', { class: 'status', text: 'กำลังโหลด…' }));
      return;
    }
    wrap.appendChild(el('div', { class: 'filters' }, [
      select('ของ', [{ v: '', t: 'ของทุกอย่าง' }].concat(H.items.map(function (n) { return { v: n, t: n }; })), filters.item, function (v) { filters.item = v; load(false); }),
      select('ใคร', [{ v: '', t: 'ทุกคน' }].concat(H.members.map(function (m) { return { v: m.key, t: m.name }; })), filters.member, function (v) { filters.member = v; load(false); }),
      select('ทำอะไร', [{ v: '', t: 'ทุกอย่าง' }].concat(H.actions.map(function (a) { return { v: a, t: ACTION_TH[a] || a }; })), filters.action, function (v) { filters.action = v; load(false); }),
    ]));
    if (!H.days.length) wrap.appendChild(el('div', { class: 'empty', text: H.next ? 'ช่วง 7 วันนี้ไม่มีรายการ' : 'ยังไม่มีประวัติ' }));
    H.days.forEach(function (d) {
      wrap.appendChild(el('div', { class: 'day', text: dayTitle(d.day) }));
      wrap.appendChild(el('div', { class: 'list hist' }, d.groups.map(function (g) {
        const t = new Date(g.time), hm = ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2);
        const buyers = g.action === 'toss' ? g.items.map(function (i) { return i.buyer; }).filter(function (b, i, a) { return a.indexOf(b) === i; }) : [];
        const undone = g.undoneAt ? el('span', { class: 'sub', text: '↩️ ยกเลิกแล้ว' + (g.undoneBy ? ' · โดย ' + callOf(g.undoneBy) : '') + ' · ' +
          (bkkDay(g.undoneAt) === d.day ? '' : K.thDate(bkkDay(g.undoneAt)) + ' ') + hhmm(g.undoneAt) }) : null;
        return el('div', { class: 'row' + (g.undoneAt ? ' undone' : '') }, [
          el('span', { class: 'time', text: hm }),
          el('div', { class: 'main' }, [groupLine(g), buyers.length ? el('span', { class: 'sub', text: 'ซื้อโดย ' + buyers.join(', ') }) : null, undone]),
          g.undoId && K.isAdmin() ? el('button', { class: 'btn small', type: 'button', text: 'ยกเลิก', 'aria-label': 'ยกเลิกรายการนี้', on: { click: function () { adminUndo(g); } } }) : null,
        ]);
      })));
    });
    if (H.next) wrap.appendChild(el('div', { class: 'btns' }, [el('button', { class: 'btn', type: 'button', disabled: loading, text: loading ? 'กำลังโหลด…' : 'ดูเพิ่ม', on: { click: function () { load(true); } } })]));
  }

  function render() {
    const wrap = el('div');
    const shown = SECTIONS.filter(function (s) { return !s.hidden; });
    if (shown.length > 1) {
      wrap.appendChild(el('div', { class: 'seg', role: 'group' }, shown.map(function (s) {
        return el('button', { type: 'button', 'aria-pressed': String(s.id === section), text: s.label, on: { click: function () { section = s.id; K.render(); } } });
      })));
    }
    if (section === 'stats') renderStats(wrap); else renderHistory(wrap);
    return wrap;
  }

  /* ---------------- สถิติ (v34.0) ---------------- */
  async function loadStats() {
    if (stLoading) return;
    stLoading = true; K.render();
    const res = await K.call('stats', {});
    stLoading = false;
    if (!res.ok) { K.toast(K.errorText(res), true); K.render(); return; }
    ST = res.data;
    K.render();
  }
  const baht = function (n) { return '~฿' + K.baht(n); };
  const card = function (title, kids, cls) { return el('section', { class: 'scard' + (cls ? ' ' + cls : '') }, [el('h3', { class: 'st', text: title })].concat(kids)); };

  function savedCard() {
    const m = ST.saved.month, w = ST.saved.week;
    if (!m.n) return card('เดือนนี้ช่วยของได้', [el('p', { class: 'sub', text: 'ยังไม่มีของที่กู้ได้เดือนนี้ ลองดูของใกล้หมดอายุในตู้เย็น' })]);
    return card('เดือนนี้ช่วยของได้', [
      el('div', { class: 'big' }, [el('b', { text: baht(m.value) }), el('span', { class: 'sub', text: ' (ประมาณ)' })]),
      el('p', { text: 'กู้ของใกล้เสีย ' + m.n + ' อย่าง · ' + m.names.slice(0, 3).join(', ') + (m.names.length > 3 ? ' ...' : '') }),
      el('p', { class: 'sub', text: 'สัปดาห์นี้ ' + baht(w.value) + ' · ' + w.n + ' อย่าง' }),
    ]);
  }

  function checkCard() {
    const c = ST.check, st = ST.streak, kids = [];
    if (!c) {
      kids.push(el('div', { class: 'big' }, [el('b', { text: 'ตู้ตรง —' }), el('span', { class: 'sub', text: ' ยังไม่ได้เช็ก' })]));
      if (K.canEdit()) kids.push(el('div', { class: 'btns' }, [el('button', { class: 'btn primary', type: 'button', text: 'เช็กของตอนนี้', on: { click: function () { K.go('stock'); } } })]));
      return card('ตู้ตรงแค่ไหน', kids);
    }
    kids.push(el('div', { class: 'big split' }, [el('b', { text: c.pct === null ? 'ตู้ตรง —' : 'ตู้ตรง ' + c.pct + '%' }), el('span', { class: 'sub', text: 'เช็กล่าสุด ' + K.thDate(c.day) })]));
    if (c.pct !== null) kids.push(el('p', { class: 'sub', text: 'ตรง ' + c.ok + ' จาก ' + c.shown + ' รายการ' + (c.corr ? ' (นับที่แก้ในแชทด้วย)' : '') }));
    if (st.weeks) kids.push(el('div', { class: 'streak', text: 'เช็กตู้ครบ ' + st.weeks + ' สัปดาห์ติด 🔥' }));
    if (st.weeks && !st.thisWeek) kids.push(el('p', { class: 'sub', text: 'สัปดาห์นี้ยังไม่ได้เช็ก · เช็กก่อนวันอาทิตย์เพื่อไม่ให้หลุด' }));
    return card('ตู้ตรงแค่ไหน', kids);
  }

  const SVG = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, kids) {
    const n = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function chartCard() {
    const c = ST.chart, days = c.days;
    if (!days.some(function (d) { return d.value || d.in || d.used || d.tossed; })) {
      return card('ของในบ้าน 30 วัน (ประมาณ)', [el('p', { class: 'sub', text: 'ยังไม่มีราคาของในบ้าน ใส่ราคาประมาณได้ที่ ⚙️ › ของ' })]);
    }
    // line on top (value), bars under a baseline: bought up, used + tossed down
    const W = 320, L = 34, R = 6, T = 8, LINE_H = 76, BASE = 116, UP = 22, DOWN = 30;
    const maxV = Math.max(1, Math.max.apply(null, days.map(function (d) { return d.value; })));
    const mag = Math.pow(10, Math.floor(Math.log10(maxV)));
    const nice = [1, 2, 2.5, 5, 10].map(function (k) { return k * mag; }).filter(function (v) { return v >= maxV; })[0];   // ฿2,300 -> ฿2.5k
    const top = Math.max(nice, maxV);
    const maxBar = Math.max(1, Math.max.apply(null, days.map(function (d) { return Math.max(d.in, d.used + d.tossed); })));
    const step = (W - L - R) / days.length, bw = Math.max(2, step * 0.62);
    const x = function (i) { return L + i * step + step / 2; };
    const y = function (v) { return T + LINE_H - v / top * LINE_H; };
    const g = [];
    [0, top / 2, top].forEach(function (v) {
      g.push(svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid' }));
      const t = svg('text', { x: L - 4, y: y(v) + 3, class: 'ax', 'text-anchor': 'end' }); t.textContent = '฿' + (v >= 1000 ? (Math.round(v / 100) / 10) + 'k' : Math.round(v)); g.push(t);
    });
    g.push(svg('line', { x1: L, x2: W - R, y1: BASE, y2: BASE, class: 'grid' }));
    days.forEach(function (d, i) {
      const xi = x(i) - bw / 2;
      if (d.in) g.push(svg('rect', { x: xi, y: BASE - d.in / maxBar * UP, width: bw, height: d.in / maxBar * UP, class: 'b-in' }));
      if (d.used) g.push(svg('rect', { x: xi, y: BASE, width: bw, height: d.used / maxBar * DOWN, class: 'b-used' }));
      if (d.tossed) g.push(svg('rect', { x: xi, y: BASE + d.used / maxBar * DOWN, width: bw, height: d.tossed / maxBar * DOWN, class: 'b-toss' }));
    });
    g.push(svg('polyline', { points: days.map(function (d, i) { return x(i).toFixed(1) + ',' + y(d.value).toFixed(1); }).join(' '), class: 'vline' }));
    [[0, 'start'], [days.length - 1, 'end']].forEach(function (p) {
      const t = svg('text', { x: p[0] ? W - R : L, y: BASE + DOWN + 14, class: 'ax', 'text-anchor': p[1] }); t.textContent = K.thDate(days[p[0]].day); g.push(t);
    });
    const chart = svg('svg', { viewBox: '0 0 ' + W + ' ' + (BASE + DOWN + 18), class: 'vchart', role: 'img',
      'aria-label': 'มูลค่าของในบ้าน 30 วัน ตอนนี้ ' + baht(days[days.length - 1].value) }, g);
    const key = function (cls, text) { return el('span', { class: 'k' }, [el('i', { class: cls }), text]); };
    return card('ของในบ้าน 30 วัน (ประมาณ)', [
      chart,
      el('div', { class: 'legend' }, [key('k-line', 'มูลค่าของ'), key('k-in', 'ซื้อเข้า'), key('k-used', 'ใช้'), key('k-toss', 'ทิ้ง')]),
      el('p', { class: 'sub', text: 'เข้า ' + baht(c.in) + ' · ใช้ ' + baht(c.used) + ' · ทิ้ง ' + baht(c.tossed) + ' (30 วัน, ประมาณ)' }),
    ]);
  }

  function topCard() {
    const kids = [];
    if (ST.topUsed.length) {
      kids.push(el('div', { class: 'toplist' }, ST.topUsed.map(function (u) {
        return el('div', { class: 'tr' }, [el('span', { text: u.name }), el('b', { text: '~' + K.fmtQty(u.perWeek) + (u.unit ? ' ' + u.unit : '') })]);
      })));
    } else kids.push(el('p', { class: 'sub', text: 'ยังไม่มีข้อมูล' }));
    if (!ST.tossN) {
      kids.push(el('h3', { class: 'st', text: 'ทิ้งบ่อย (4 สัปดาห์ล่าสุด)' }), el('p', { text: 'ไม่มีของทิ้งเลย 4 สัปดาห์ 👏' }));
    } else if (ST.topTossed.length) {
      kids.push(el('h3', { class: 'st', text: 'ทิ้งบ่อย (4 สัปดาห์ล่าสุด)' }));
      ST.topTossed.forEach(function (t) { kids.push(el('p', { class: 'toss', text: t.name + ' ' + t.times + ' ครั้ง' }), el('p', { class: 'tip', text: '💡 ' + t.tip })); });
    }
    return card('ใช้บ่อยสุด (เฉลี่ยต่อสัปดาห์)', kids);
  }

  /** "อาเด๊ะ" -> "เด๊ะ", "น้องมิ้น" -> "มิ้น": up to 3 Thai letters with their marks (grapheme clusters, so marks stay on). */
  function initials(name) {
    const core = String(name || '').replace(/^(น้อง|พี่|อา|ป้า|ลุง|น้า)(?=.{2,})/, '') || String(name || '');
    let parts;
    try { parts = Array.from(new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(core), function (x) { return x.segment; }); }
    catch (e) { parts = Array.from(core); }
    return parts.slice(0, 3).join('');
  }

  function badgeCard() {
    const defs = {};
    ST.badges.defs.forEach(function (d) { defs[d.id] = d; });
    return card('สัปดาห์ที่แล้ว', ST.badges.members.map(function (m) {
      return el('div', { class: 'mb' }, [
        el('span', { class: 'av', 'aria-hidden': 'true', text: initials(m.name) }),
        el('div', {}, [el('div', { text: m.name }), m.badges.length
          ? el('div', { class: 'bchips' }, m.badges.map(function (b) { return el('span', { class: 'bchip', text: defs[b].icon + ' ' + defs[b].th }); }))
          : el('div', { class: 'sub', text: 'สัปดาห์นี้ลองเช็กตู้สักครั้งไหม' })]),
      ]);
    }));
  }

  function renderStats(wrap) {
    if (!ST) {
      if (!stLoading) setTimeout(loadStats, 0);
      wrap.appendChild(el('p', { class: 'status', text: 'กำลังโหลด…' }));
      return;
    }
    // v34.1: only here (never the home page): food in stock with no price, so the ฿ above can be completed
    const unpriced = ST.value && ST.value.unpriced;
    wrap.appendChild(el('div', { class: 'stats' }, [savedCard(), checkCard(), chartCard(), topCard(), badgeCard(),
      unpriced ? el('button', { class: 'linkbtn unpriced', type: 'button', text: unpriced + (ST.value.unpricedEst ? ' อย่างยังไม่มีราคา (หรือราคาเดา)' : ' อย่างยังไม่มีราคา') + ' · ใส่ได้ที่ ⚙️ › ของ ›',
        on: { click: function () { if (K.showUnpriced) K.showUnpriced(ST.value.unpricedItems || []); } } }) : null]));
  }

  // Fresh data every time the tab is opened (something may have been used or bought since).
  K.tab({ id: 'history', icon: '📜', label: 'ประวัติ', render: render, onEnter: reset });
})();
