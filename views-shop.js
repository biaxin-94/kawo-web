/*
 * ซื้อของ: plan the list at home, pick items in the store, confirm into the fridge.
 *
 * Weak signal in a store: every tick is saved on the phone at once (localStorage 'kawo.shop.v1').
 * "ยืนยัน" freezes the batch with ONE request ID into `pending` before sending. If sending fails,
 * the batch stays pending and is sent again with the SAME ID: by the retry button, when the phone
 * comes back online, or when the page is opened again. The server applies a request ID only once,
 * so retries can never add items twice.
 */
(function () {
  'use strict';
  const K = window.KAWO, el = K.el;
  let KEY = K.hkey('shop.v1');         // v11.0: 'kawo.<household>.shop.v1'
  let shop = null;
  function loadShop() {
    KEY = K.hkey('shop.v1');
    shop = K.store.get(KEY, null) || {};
    shop.mode = shop.mode || 'plan';
    shop.picks = shop.picks || {};       // name -> qty picked in the store
    shop.extras = shop.extras || [];     // [{name, qty, unit}] bought but not on the list
    shop.units = shop.units || {};       // v22.0: name -> unit picked in the store (when not the list's unit)
    shop.pending = shop.pending || null; // {reqId, payload, at, hh}
  }
  loadShop();
  K.onHousehold(loadShop);
  let sending = false;
  const save = function () { if (!K.store.set(KEY, shop)) K.toast('บันทึกในเครื่องไม่ได้ (โหมดส่วนตัว?) อย่าปิดหน้านี้ก่อนยืนยัน', true); };

  const can = function () { return K.canEdit(); };
  const defQty = function (name) { const d = K.dictEntry(name); return d && d.defQty > 0 ? d.defQty : 1; };
  const typeOf = function (name) { const d = K.dictEntry(name); return d ? { type: d.type, unit: d.unit } : { type: 'piece', unit: '' }; };
  const label = function (name, qty, unit) { const t = typeOf(name); const q = K.qtyText(t.type, qty, unit || t.unit); return name + (q ? ' ' + q : ''); };

  /**
   * v22.0 (Idea E): amount + unit in one block: unit chips (only when the item has 2+ buying units) above a stepper
   * that steps ½ for units that split. Returns {nodes, qty(), unit()}.
   */
  function amountBox(type, units, unit, qty) {
    units = units && units.length ? units : (unit ? [unit] : []);
    unit = unit || units[0] || '';
    const st = K.stepper(qty, K.splits(type, unit) ? 0.25 : 1, 999, K.unitWord(type, unit), null, { split: K.splits(type, unit) });
    const pick = K.unitPicker(units, unit, function (u) { st.setUnit(K.unitWord(type, u), K.splits(type, u)); });
    return { nodes: [pick.node, st.node], qty: st.get, unit: pick.get };
  }

  /* ---------------- plan mode: edit the list ---------------- */
  function addToList() {
    K.pickItem('เพิ่มในรายการซื้อ', function (d) {
      if (d.type === 'flag') return K.write('listAdd', { name: d.name });
      K.sheet(function (close) {
        const box = amountBox(d.type, d.units, d.unit, d.defQty > 0 ? d.defQty : 1);
        return [el('h3', { text: d.name }), el('div', { class: 'sub', text: 'ซื้อเท่าไหร่?' })].concat(box.nodes, [
          el('div', { class: 'btns' }, [el('button', { class: 'btn primary', type: 'button', text: 'ใส่รายการ', on: { click: function () { close(); K.write('listAdd', { name: d.name, qty: box.qty(), unit: box.unit() }); } } })])]);
      });
    });
  }

  function editRow(r) {
    K.sheet(function (close) {
      const st = r.type === 'flag' ? null : amountBox(r.type, r.units, r.unit, r.qty);
      return [
        el('h3', { text: r.name }), el('div', { class: 'sub', text: r.catTh }),
      ].concat(st ? st.nodes : [], [
        el('div', { class: 'btns' }, [
          el('button', { class: 'btn danger', type: 'button', disabled: !can(), text: 'เอาออก', on: { click: function () { close(); K.write('listRemove', { name: r.name }); } } }),
          st ? el('button', { class: 'btn primary', type: 'button', disabled: !can(), text: 'บันทึก', on: { click: function () { close(); K.write('listSetQty', { name: r.name, qty: st.qty(), unit: st.unit() }); } } }) : null,
        ]),
      ]);
    });
  }

  function grouped(list, rowFn) {
    const out = [];
    const cats = [];
    list.forEach(function (r) { if (cats.indexOf(r.cat) < 0) cats.push(r.cat); });
    const order = (K.S.meta.cats || []).map(function (c) { return c.id; });
    cats.sort(function (a, b) { return (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99); });
    cats.forEach(function (c) {
      const rows = list.filter(function (r) { return r.cat === c; });
      out.push(K.group(rows[0].icon + ' ' + rows[0].catTh + ' (' + rows.length + ')', rows.map(rowFn)));
    });
    return out;
  }

  /*
   * v17.0: one small gray line under each list item: what we still have, or when / how it ran out.
   * Built from the data already on the phone (items + list.gone), once per render, so ticking stays instant.
   */
  const GONE_TH = { use: 'ใช้หมด', toss: 'ทิ้งไป', stock_check_remove: 'เช็กของแล้วหมด' };
  function stockLines() {
    const have = {};
    K.S.items.forEach(function (i) {
      const h = have[i.name] || (have[i.name] = { rows: [], type: i.type, left: null, exp: null });
      h.rows.push(i);   // v22.0: kept per unit ("มีอยู่ 1 แพ็ค + ½ กก."), never added across units
      if (!K.noExp(i.loc) && i.left !== null && i.left !== undefined && (h.left === null || i.left < h.left)) { h.left = i.left; h.exp = i.exp; }
    });
    const today = Date.parse(K.S.meta.today + 'T00:00:00Z');
    return function (r) {
      const h = have[r.name];
      if (h) {
        const amount = h.type === 'flag' ? 'มีอยู่' : 'มีอยู่ ' + K.stockText(h.rows);
        return amount + (h.left !== null ? ' · ' + K.leftText(h.left, h.exp) : '');
      }
      if (!r.gone) return '';
      const ago = Math.round((today - Date.parse(r.gone.ymd + 'T00:00:00Z')) / 864e5);
      return (ago <= 0 ? 'หมดวันนี้' : ago === 1 ? 'หมดเมื่อวาน' : 'หมดเมื่อ ' + ago + ' วันก่อน') + (GONE_TH[r.gone.how] ? ' · ' + GONE_TH[r.gone.how] : '');
    };
  }

  function renderPlan(wrap) {
    const list = K.S.list;
    wrap.appendChild(el('div', { class: 'btns' }, [el('button', { class: 'btn primary', type: 'button', disabled: !can(), text: '+ เพิ่มในรายการซื้อ', on: { click: addToList } })]));
    if (!list.length) wrap.appendChild(el('p', { class: 'status', text: 'รายการซื้อว่างอยู่' }));
    const line = stockLines();
    grouped(list, function (r) {
      const sl = line(r);
      return el('button', { class: 'row nodate', type: 'button', on: { click: function () { editRow(r); } } }, [
        el('div', { class: 'main' }, [r.name, K.qtyText(r.type, r.qty, r.unit) ? el('span', { class: 'qty', text: K.qtyText(r.type, r.qty, r.unit) }) : null,
          sl ? el('span', { class: 'sub stockline', text: sl }) : null]),
        el('span', { class: 'end', text: '✏️' }),
      ]);
    }).forEach(function (n) { wrap.appendChild(n); });
  }

  /* ---------------- store mode: pick ---------------- */
  function togglePick(r) {
    if (!can()) return;
    if (shop.picks[r.name] !== undefined) { delete shop.picks[r.name]; delete shop.units[r.name]; }
    else shop.picks[r.name] = r.qty;
    save(); K.render();
  }

  function editPick(r) {
    if (r.type === 'flag') return togglePick(r);
    K.sheet(function (close) {
      const box = amountBox(r.type, r.units, shop.units[r.name] || r.unit, shop.picks[r.name] !== undefined ? shop.picks[r.name] : r.qty);
      return [el('h3', { text: 'หยิบ ' + r.name + ' เท่าไหร่?' }), el('div', { class: 'sub', text: 'ในรายการ ' + K.qtyText(r.type, r.qty, r.unit) })].concat(box.nodes, [
        el('div', { class: 'btns' }, [el('button', { class: 'btn primary', type: 'button', text: 'หยิบแล้ว', on: { click: function () {
          shop.picks[r.name] = box.qty();
          if (box.unit() && box.unit() !== r.unit) shop.units[r.name] = box.unit(); else delete shop.units[r.name];
          save(); close(); K.render();
        } } })])]);
    });
  }

  /*
   * v49.13: + saves straight to the fridge (one amount sheet, then the เลิกทำ bar). It never goes through the shopping
   * draft. An item that is on the shopping list comes off it (server: tick).
   */
  const NEW_UNITS = ['ชิ้น', 'แพ็ค', 'กล่อง', 'ถุง', 'ขวด'];
  function quickAdd() {
    if (!K.canEdit()) return;
    K.pickItem('เพิ่มของเข้าตู้', function (d) {
      // มี/หมด items have no amount: saved on the pick (cooked food still asks for its days)
      if (d.type === 'flag' && d.cat !== 'Cooked') return saveAdd({ name: d.name, qty: 1, unit: '' }, K.newReqId(), function (reqId) { amountSheet(d, { name: d.name, qty: 1 }, reqId); });
      amountSheet(d);
    }, null, null, newKind);
  }
  function newKind(name) {
    name = name.slice(0, 40);
    K.sheet(function (close) {
      return [el('h3', { text: '"' + name + '" คืออะไร?' }), el('div', { class: 'list' }, (K.S.meta.cats || []).map(function (c) {
        return el('button', { class: 'row', type: 'button', on: { click: function () { close(); amountSheet({ name: name, cat: c.id, type: 'piece', unit: 'ชิ้น', units: NEW_UNITS, fresh: true }); } } }, [
          el('div', { class: 'main', text: (c.icon || '') + ' ' + c.th }),
        ]);
      }))];
    });
  }
  /** was + reqId: a save that got no answer, shown again to be resent with the SAME request ID (added once only). */
  function amountSheet(d, was, reqId) {
    const cooked = d.cat === 'Cooked';   // v24.0: cooked food (แกง, ข้าวสุก ...) can keep its own number of days in the fridge
    K.sheet(function (close) {
      const box = d.type === 'flag' ? { nodes: [], qty: function () { return 1; }, unit: function () { return ''; } }
        : amountBox(d.type, d.units, (was && was.unit) || d.unit, was ? was.qty : d.defQty > 0 ? d.defQty : 1);
      const dy = cooked ? K.stepper((was && was.days) || (d.fridge > 0 ? Math.min(30, d.fridge) : 3), 1, 30, 'วัน', null, { label: 'เก็บได้กี่วัน' }) : null;
      return [el('h3', { text: d.name }), was ? el('div', { class: 'sub', text: 'ยังไม่ได้บันทึก กดอีกครั้งได้ ไม่บันทึกซ้ำ' }) : null].concat(box.nodes,
        cooked ? [el('div', { class: 'sub', text: 'เก็บในตู้เย็นได้กี่วัน? (เปลี่ยนได้)' }), dy.node] : [],
        [el('div', { class: 'btns' }, [el('button', { class: 'btn primary', type: 'button', text: 'เก็บเข้าตู้', on: { click: function () {
          const x = { name: d.name, qty: box.qty(), unit: box.unit() };
          if (dy) x.days = dy.get();
          if (d.fresh) x.cat = d.cat;
          const id = reqId || K.newReqId();
          close();
          saveAdd(x, id, function () { amountSheet(d, x, id); });
        } } })])]);
    });
  }
  async function saveAdd(x, reqId, retry) {
    const hh = K.hid, s = shop;
    const res = await K.write('shopConfirm', { picks: [], extras: [Object.assign({ tick: 1 }, x)] }, { reqId: reqId, hh: hh, noUndo: true, quiet: true });
    if (hh !== K.hid) return;
    if (!res.ok) return retry(reqId);
    const a = res.data.added[0], t = (res.data.ticked || [])[0];
    // its tick in the store draft goes too, or ยืนยัน would add it a second time
    if (t && s.picks[t.name] !== undefined) { delete s.picks[t.name]; delete s.units[t.name]; save(); K.render(); }
    if (res.data.undo) K.undoBar(res.data.undo, '✅ ' + a.name + (a.qtyText || '') + ' → ' + a.locTh + (a.exp ? ' · หมด ' + K.thDate(a.exp) : '')
      + (t ? (t.leftText ? ' · รายการซื้อเหลือ' + t.leftText : ' · ขีดออกจากรายการซื้อแล้ว') : ''));
  }

  function renderStore(wrap) {
    const list = K.S.list;
    const pickedN = Object.keys(shop.picks).length + shop.extras.length;
    wrap.appendChild(el('p', { class: 'hint', text: 'ติ๊กของในรายการที่ซื้อมาแล้ว แล้วกด ยืนยัน' }));
    if (!list.length) wrap.appendChild(el('p', { class: 'status', text: 'ไม่มีของในรายการ ได้ของอะไรมาก็กด + เพิ่มของนอกรายการ' }));
    const line = stockLines();
    grouped(list, function (r) {
      const picked = shop.picks[r.name] !== undefined;
      const sl = line(r);
      const q = picked ? shop.picks[r.name] : r.qty, qu = picked && shop.units[r.name] ? shop.units[r.name] : r.unit;
      return el('div', { class: 'row nodate' + (picked ? ' picked' : '') }, [
        el('button', { class: 'check', type: 'button', disabled: !can(), 'aria-pressed': String(picked), 'aria-label': 'หยิบ ' + r.name, text: picked ? '✓' : '', on: { click: function () { togglePick(r); } } }),
        el('div', { class: 'main', on: { click: function () { togglePick(r); } } }, [r.name, K.qtyText(r.type, q, qu) ? el('span', { class: 'qty', text: K.qtyText(r.type, q, qu) }) : null,
          sl ? el('span', { class: 'sub stockline', text: sl }) : null]),
        r.type !== 'flag' ? el('button', { class: 'pill', type: 'button', disabled: !can(), text: '✏️', 'aria-label': 'แก้จำนวน ' + r.name, on: { click: function () { editPick(r); } } }) : null,
      ]);
    }).forEach(function (n) { wrap.appendChild(n); });

    // v49.13: only a draft kept from before (+ saves at once now)
    if (shop.extras.length) wrap.appendChild(K.group('➕ ของอื่นที่ได้มา (นอกรายการ)', shop.extras.map(function (x, i) {
      return el('div', { class: 'row nodate picked' }, [
        el('span', { class: 'check', text: '✓' }),
        el('div', { class: 'main', text: label(x.name, x.qty, x.unit) + (x.days ? ' · เก็บ ' + x.days + ' วัน' : '') }),
        el('button', { class: 'pill', type: 'button', text: 'เอาออก', on: { click: function () { shop.extras.splice(i, 1); save(); K.render(); } } }),
      ]);
    })));
    wrap.appendChild(el('div', { class: 'btns' }, [el('button', { class: 'btn primary', type: 'button', disabled: !can(), text: '+ เพิ่มของนอกรายการ', on: { click: quickAdd } })]));
    // v36.2: LINE long-list tip (4+ lines go through the one-message bulk add)
    const who = (K.S.meta && K.S.meta.persona && K.S.meta.persona.name) || 'กะวอ';
    wrap.appendChild(el('p', { class: 'hint', style: 'white-space: pre-line', text: '💡 ซื้อมาหลายอย่าง พิมพ์ใน LINE ทีเดียวก็ได้ บรรทัดละอย่าง เช่น\n' + who + ' ซื้อมาแล้ว\nไข่ 10 ฟอง\nหมูสับ 1 แพ็ค\nผักบุ้ง 2 กำ\nส้ม 1 กก.' }));
    wrap.appendChild(el('div', { class: 'pad-bottom' }));
    wrap.appendChild(el('div', { class: 'storebar' }, [
      el('button', { class: 'btn', type: 'button', disabled: !pickedN, text: 'ล้างติ๊ก', on: { click: function () { K.confirmSheet('ล้างติ๊กทั้งหมด?', 'ของที่ติ๊กไว้จะกลับเป็นยังไม่ได้หยิบ', 'ล้าง', function () { shop.picks = {}; shop.units = {}; shop.extras = []; save(); K.render(); }, true); } } }),
      el('button', { class: 'btn primary', type: 'button', disabled: !pickedN || !can() || !!shop.pending, text: 'ยืนยัน (' + pickedN + ')', on: { click: confirmScreen } }),
    ]));
  }

  /* ---------------- confirm + send ---------------- */
  function confirmScreen() {
    const picks = Object.keys(shop.picks).map(function (n) { return shop.units[n] ? { name: n, qty: shop.picks[n], unit: shop.units[n] } : { name: n, qty: shop.picks[n] }; });
    const notPicked = K.S.list.filter(function (r) { return shop.picks[r.name] === undefined; });
    const all = picks.concat(shop.extras);
    K.sheet(function (close) {
      return [
        el('h3', { text: '🧊 เข้าตู้ ' + all.length + ' รายการ' }),
        el('div', { class: 'list' }, all.map(function (p) {
          const r = K.S.list.filter(function (x) { return x.name === p.name; })[0];
          return el('div', { class: 'row' }, [el('div', { class: 'main', text: label(p.name, p.qty, p.unit || (r && r.unit)) })]);
        })),
        notPicked.length ? el('div', { class: 'banner warn' }, [
          el('b', { text: '⚠️ ยังไม่ได้หยิบ ' + notPicked.length + ' อย่าง: ' }),
          notPicked.map(function (r) { return r.name; }).join(', '),
          el('div', { class: 'hint', text: 'ของที่ไม่ได้หยิบจะอยู่ในรายการต่อ' }),
        ]) : el('p', { class: 'hint', text: 'หยิบครบทุกอย่างในรายการ 👍' }),
        el('div', { class: 'btns' }, [
          el('button', { class: 'btn', type: 'button', text: 'กลับไปหยิบต่อ', on: { click: close } }),
          el('button', { class: 'btn primary', type: 'button', text: 'ยืนยัน บันทึก', on: { click: function () {
            close();
            shop.pending = { reqId: K.newReqId(), payload: { picks: picks, extras: shop.extras.slice() }, at: Date.now(), hh: K.hid };
            save();
            send();
          } } }),
        ]),
      ];
    });
  }

  async function send() {
    if (!shop.pending || sending) return;
    // v11.0: the trip goes to the household it was made in, even if the page switched household meanwhile
    const s = shop, key = KEY, hh = s.pending.hh === undefined ? K.hid : s.pending.hh;
    sending = true; K.render();
    const res = await K.call('shopConfirm', s.pending.payload, s.pending.reqId, hh);
    sending = false;
    const here = s === shop && hh === K.hid;
    if (res.ok) {
      const sentPicks = s.pending.payload.picks.map(function (p) { return p.name; });
      sentPicks.forEach(function (n) { delete s.picks[n]; delete s.units[n]; });
      s.extras = [];
      s.pending = null;
      s.mode = 'plan';
      K.store.set(key, s);
      if (here) { K.absorb(res); K.render(); showResult(res.data); } else K.toast('บันทึกของที่ซื้อของอีกบ้านแล้ว');
    } else if (res.error === 'network' || res.error === 'auth' || res.error === 'server') {
      K.store.set(key, s); K.render();   // keep pending: same request ID next time
      K.toast(res.error === 'auth' ? 'ยังไม่ได้บันทึก: ปิดแล้วเปิดหน้านี้ใหม่จาก LINE ระบบจะส่งให้เอง' : 'ยังไม่ได้บันทึก (สัญญาณอ่อน) ติ๊กยังอยู่ครบ กด "ส่งอีกครั้ง" ได้เลย', true);
    } else {
      s.pending = null;   // the server refused it: nothing was applied, keep the ticks so they can fix it
      K.store.set(key, s); K.render();
      K.toast(K.errorText(res), true);
    }
  }

  function showResult(d) {
    K.sheet(function (close) {
      const hints = K.S.freezeHints || [];
      return [
        el('h3', { text: '✅ เก็บเข้าตู้แล้ว ' + d.added.length + ' รายการ' }),
        el('div', { class: 'list' }, d.added.map(function (a) {
          return el('div', { class: 'row' }, [el('div', { class: 'main' }, [a.name + (a.qtyText || ''), el('span', { class: 'sub', text: '→ ' + a.locTh + (a.exp ? ' · หมด ' + K.thDate(a.exp) : '') })])]);
        })),
        d.kept.length ? el('p', { class: 'hint', text: 'ยังอยู่ในรายการ: ' + d.kept.join(', ') }) : null,
        hints.length ? el('div', { class: 'banner info', text: '❄️ มีของที่ควรแบ่งแช่ฟรีซ ดูที่หน้า ตู้เย็น' }) : null,
        el('div', { class: 'btns' }, [el('button', { class: 'btn primary', type: 'button', text: 'ตกลง', on: { click: function () {
          close(); if (hints.length) K.go('fridge');
          if (d.undo) K.undoBar(d.undo, '✅ เก็บเข้าตู้ ' + d.added.length + ' รายการ');   // v14.0
        } } })]),
      ];
    });
  }

  function pendingBanner() {
    if (!shop.pending) return null;
    const n = shop.pending.payload.picks.length + shop.pending.payload.extras.length;
    return el('div', { class: 'banner warn' }, [
      sending ? '⏳ กำลังบันทึกของที่ซื้อ ' + n + ' รายการ…' : '⚠️ ของที่ซื้อ ' + n + ' รายการ ยังไม่ได้บันทึก',
      sending ? null : el('button', { class: 'btn small primary', type: 'button', text: 'ส่งอีกครั้ง', on: { click: send } }),
    ]);
  }

  /* ---------------- tab ---------------- */
  function render() {
    const wrap = el('div');
    wrap.appendChild(el('div', { class: 'seg', role: 'group' }, [
      el('button', { type: 'button', 'aria-pressed': String(shop.mode === 'plan'), text: '📝 ต้องซื้อ', on: { click: function () { shop.mode = 'plan'; save(); K.render(); } } }),
      el('button', { type: 'button', 'aria-pressed': String(shop.mode === 'store'), text: '🧊 เก็บเข้าตู้', on: { click: function () { shop.mode = 'store'; save(); K.render(); } } }),
    ]));
    if (shop.mode === 'store') renderStore(wrap); else renderPlan(wrap);
    return wrap;
  }

  // v36.2: the ของกิน page's floating + adds to the fridge. v49.13: it stays on ของกิน
  K.addToFridge = quickAdd;

  K.tab({
    id: 'shop', icon: '🛒', label: 'ซื้อของ', render: render,
    banner: pendingBanner,
    badge: function () { return K.S.list.length; },
    afterLoad: function () { if (shop.pending) send(); },   // reopened the page with an unsent trip: send it now
  });
  window.addEventListener('online', function () { if (shop.pending && K.S.me) send(); });
})();
