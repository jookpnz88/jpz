import { CONFIG, m3, vol } from './config.js';
import { partCss } from './colors.js';
import { orient3, solveLayout } from './packing.js';
import { pricing } from './pricing.js';
import { initViewer } from './viewer.js';

const $ = id => document.getElementById(id);
const fmt = (n, d = 2) =>
  Number(n).toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const posInt = v => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : NaN;
};
const nonNegInt = v => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
};

// qty: 0 = «авто» (заполнить блок максимальным количеством)
let parts = [{ name: 'Деталь 1', l: 500, w: 300, h: 100, qty: 0, pr: 1 }];
let last = null;
let savedFullBlock = null;

let V = null;
try {
  V = initViewer({
    view: $('view'),
    tip: $('tip'),
    showRemEl: $('showRem'),
    layerSelEl: $('layerSel')
  });
} catch (e) {
  $('view').innerHTML = `<p class="sub" style="padding:16px">3D-вид недоступен: ${esc(e.message)}. Расчёт, цена и таблица остатков работают без него.</p>`;
}
const v3 = (fn, ...a) => {
  try {
    V && V[fn](...a);
  } catch (e) {
    console.error(e);
  }
};

const blockDims = () => ({ l: +$('bl').value, w: +$('bw').value, h: +$('bh').value });

const orients = () => {
  const B = blockDims();
  const m = $('orient').value;
  const all = [
    { l: B.l, w: B.w, h: B.h },
    { l: B.l, w: B.h, h: B.w }
  ];
  return m === 'a' ? [all[0]] : m === 'b' ? [all[1]] : all;
};

function updateOrientLabels() {
  const bw = posInt($('bw').value);
  const bh = posInt($('bh').value);
  const sel = $('orient');
  const optA = sel.querySelector('option[value="a"]');
  const optB = sel.querySelector('option[value="b"]');
  if (optA && optB && !isNaN(bw) && !isNaN(bh)) {
    optA.textContent = `Z = ${bw}, высота ${bh}`;
    optB.textContent = `Z = ${bh}, высота ${bw}`;
  }
}

function showMsg(t, good) {
  const m = $('msg');
  m.textContent = t || '';
  m.className = 'msg' + (t ? ' show' : '') + (good ? ' good' : '');
}

function renderTable() {
  const tb = $('ptable').tBodies[0];
  tb.innerHTML = '';
  parts.forEach((p, i) => {
    const tr = document.createElement('tr');
    tr.dataset.i = i;
    tr.innerHTML =
      `<td><div class="nmw"><span class="sw" style="background:${partCss(p)}"></span><input type="text" class="nm" data-k="name" value="${esc(p.name)}"></div></td>` +
      ['l', 'w', 'h']
        .map(k => `<td><input type="number" data-k="${k}" value="${p[k]}" min="1" step="1"></td>`)
        .join('') +
      `<td><input type="number" data-k="qty" value="${p.qty || ''}" placeholder="авто" min="1" step="1"></td>` +
      `<td><input type="number" data-k="pr" value="${p.pr}" step="1"></td>` +
      `<td><button type="button" class="del" data-del="1" aria-label="Удалить деталь ${i + 1}">✕</button></td>`;
    tb.appendChild(tr);
  });
  live();
}

function validateBlock() {
  const keys = ['bl', 'bw', 'bh'];
  let ok = true;
  keys.forEach(k => {
    const bad = isNaN(posInt($(k).value));
    $(k).classList.toggle('bad', bad);
    if (bad) ok = false;
  });
  const gapBad = $('gap').value !== '' && isNaN(nonNegInt($('gap').value));
  $('gap').classList.toggle('bad', gapBad);
  if (gapBad) ok = false;

  const priceVal = Number($('price').value);
  const priceBad = $('price').value !== '' && (!Number.isFinite(priceVal) || priceVal < 0);
  $('price').classList.toggle('bad', priceBad);
  if (priceBad) ok = false;

  return ok;
}

function validate() {
  let ok = true;
  const warns = [];
  const rot = $('rot').checked;
  const ors = orients();

  $('ptable')
    .querySelectorAll('tbody tr')
    .forEach(tr => {
      const p = parts[tr.dataset.i];
      ['l', 'w', 'h', 'qty'].forEach(k => {
        const bad = k === 'qty' ? p.qty !== 0 && isNaN(posInt(p.qty)) : isNaN(posInt(p[k]));
        tr.querySelector(`[data-k=${k}]`).classList.toggle('bad', bad);
        if (bad) ok = false;
      });
      if (![p.l, p.w, p.h].some(v => isNaN(posInt(v)))) {
        const fits = ors.some(Bo =>
          orient3([p.l, p.h, p.w], rot).some(o => o[0] <= Bo.l && o[1] <= Bo.h && o[2] <= Bo.w)
        );
        if (!fits) {
          warns.push(`Деталь «${p.name}» ${p.l}×${p.w}×${p.h} больше блока.`);
          ['l', 'w', 'h'].forEach(k => tr.querySelector(`[data-k=${k}]`).classList.add('bad'));
          ok = false;
        }
      }
    });
  return { ok, warns };
}

function live() {
  const v = parts.reduce(
    (a, p) =>
      a + (posInt(p.l) && posInt(p.w) && posInt(p.h) && posInt(p.qty) ? p.l * p.w * p.h * p.qty : 0),
    0
  );
  const B = blockDims();
  const validB = !isNaN(posInt(B.l)) && !isNaN(posInt(B.w)) && !isNaN(posInt(B.h));
  const bv = validB ? B.l * B.w * B.h : 0;
  $('lv').textContent = fmt(m3(v), 3);
  $('lk').textContent = bv ? fmt((v / bv) * 100, 1) : '0';
}

function calculate() {
  showMsg('');
  if (!parts.length) return showMsg('Список деталей пуст. Добавьте хотя бы одну деталь.');
  if (!validateBlock()) {
    return showMsg('Проверьте параметры блока: размеры — целые числа больше нуля, пропил и цена ≥ 0.');
  }

  const gap = Math.max(0, Math.round(+$('gap').value || 0));
  const v = validate();
  if (!v.ok) {
    return showMsg(
      v.warns.length
        ? v.warns.join('\n') + '\nРасчёт заблокирован.'
        : 'Исправьте подсвеченные поля: размеры и количество — целые числа больше нуля.'
    );
  }

  const rotOn = $('rot').checked;
  const strat = $('strat').value;
  const { res, B, autos } = solveLayout(parts, orients(), gap, rotOn, strat);
  const partsSnap = parts.map(p => ({ ...p }));
  const Bvol = B.l * B.w * B.h;
  const price = Math.max(0, +$('price').value || 0);
  const pr = pricing(res, partsSnap, price, Bvol, $('spread').checked);
  const rems = res.rems;

  last = { res, pr, rems, B, partsSnap };

  // Слои в выпадающем списке
  const sel = $('layerSel');
  sel.innerHTML =
    '<option value="-1">Все слои</option>' +
    res.layers
      .map((l, i) => `<option value="${i}">Слой ${i + 1} (${Math.max(1, l.h - gap)} мм)</option>`)
      .join('');

  v3('frame', B);
  v3('parts', res, rems, partsSnap);
  v3('setView', 'iso');

  renderResults();

  const rt = $('remt').tBodies[0];
  rt.innerHTML = '';
  rems.forEach((r, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML =
      `<td>${i + 1}</td>` +
      `<td>${r.l}×${r.w}×${r.h}</td>` +
      `<td class="r">${fmt(m3(vol(r)), 4)}</td>` +
      `<td class="r"><button type="button" class="rem-cut" data-rem-i="${i}" title="Тестовая функция: открыть остаток как новый блок">Докроить</button></td>`;
    rt.appendChild(tr);
  });
  if (!rems.length) {
    rt.innerHTML = '<tr><td colspan="4" class="sub">Крупных остатков нет.</td></tr>';
  }

  const un = res.un.filter(u => !autos.includes(u.row));
  let msg = '';
  if (un.length) {
    const g = {};
    un.forEach(u => (g[u.name] = (g[u.name] || 0) + 1));
    msg =
      'Не поместились: ' +
      Object.entries(g)
        .map(([k, c]) => `${k} × ${c}`)
        .join(', ') +
      '.';
  }
  if (res.capped) {
    msg +=
      (msg ? '\n' : '') +
      `Показано не более ${CONFIG.MAX_AUTO} деталей каждого типа — деталь очень мелкая.`;
  }
  showMsg(msg, false);
}

function renderResults() {
  if (!last) return;
  const { res, pr } = last;
  const tb = $('rtable').tBodies[0];
  tb.innerHTML = '';
  for (const r of pr.rows.values()) {
    const p = r.part;
    const s = r.snap;
    const tr = document.createElement('tr');
    tr.innerHTML =
      `<td><span class="sw" style="background:${partCss(p)}"></span>${esc(s.name)}</td>` +
      `<td>${s.l}×${s.w}×${s.h}</td>` +
      `<td class="r">${r.count}</td>` +
      `<td class="r">${fmt(r.v, 4)}</td>` +
      `<td class="r">${fmt(r.v * r.count, 3)}</td>` +
      `<td class="r">${fmt(r.each)}</td>` +
      `<td class="r">${fmt(r.each * r.count)}</td>`;
    tb.appendChild(tr);
  }

  if (pr.rows.size) {
    const tr = document.createElement('tr');
    tr.className = 'tot';
    tr.innerHTML =
      `<td>Итого</td><td></td><td class="r">${res.placed.length}</td><td></td>` +
      `<td class="r">${fmt(m3(res.pv), 3)}</td><td></td><td class="r">${fmt(pr.total)}</td>`;
    tb.appendChild(tr);
  } else {
    tb.innerHTML = '<tr><td colspan="7" class="warn">Ни одна деталь не поместилась.</td></tr>';
  }

  $('sum').innerHTML = [
    ['Суммарный объём деталей', fmt(m3(res.pv), 3) + ' м³'],
    ['Объём остатков', fmt(m3(pr.remVol), 3) + ' м³'],
    ['КПИ', fmt(pr.kpi * 100, 1) + ' %'],
    ['Итоговая стоимость деталей', fmt(pr.total) + ' руб.'],
    ['Стоимость остатков (отдельно)', fmt(pr.remCost) + ' руб.'],
    ['Баланс (блок − детали − остатки)', fmt(pr.balance) + ' руб.'],
    ['Цена за м³', fmt(pr.pp) + ' руб.']
  ]
    .map(a => `<span>${a[0]}</span><b>${a[1]}</b>`)
    .join('');

  $('chipN').textContent = res.placed.length + ' шт.';
  $('chipK').textContent = fmt(pr.kpi * 100, 1) + ' %';
  $('chipT').textContent = fmt(pr.total) + ' руб.';
}

function updatePricing() {
  if (!last) return;
  const priceVal = Number($('price').value);
  const price = Number.isFinite(priceVal) && priceVal >= 0 ? priceVal : 0;
  const Bvol = last.B.l * last.B.w * last.B.h;
  last.pr = pricing(last.res, last.partsSnap, price, Bvol, $('spread').checked);
  renderResults();
}

function cutRemnantAsBlock(idx) {
  if (!last || !last.rems[idx]) return;
  const r = last.rems[idx];
  if (!savedFullBlock) {
    savedFullBlock = {
      bl: $('bl').value,
      bw: $('bw').value,
      bh: $('bh').value,
      price: $('price').value,
      orient: $('orient').value
    };
  }
  // Длинную сторону остатка кладём вдоль X, остальные две — ширина и высота
  const dims = [r.l, r.w, r.h].sort((a, b) => b - a);
  const remPrice = Math.round(last.pr.pp * m3(vol(r)) * 100) / 100;

  $('bl').value = dims[0];
  $('bw').value = dims[1];
  $('bh').value = dims[2];
  $('price').value = remPrice;
  $('orient').value = 'auto';
  $('blockDetails').open = true;

  $('remBannerText').textContent = `Докрой остатка (тест): ${dims[0]}×${dims[1]}×${dims[2]} мм (${fmt(remPrice)} руб.)`;
  $('remBanner').hidden = false;

  updateOrientLabels();
  validateBlock();
  live();
  v3('frame', blockDims());
  v3('setView', 'iso');

  // Переключаемся на вкладку «Результаты и цена» и пробуем сразу рассчитать
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x.dataset.tab === 'res'));
  $('paneRes').hidden = false;
  $('paneRem').hidden = true;

  calculate();
}

function restoreFullBlock() {
  const s = savedFullBlock || {
    bl: CONFIG.BLOCK.length,
    bw: CONFIG.BLOCK.width,
    bh: CONFIG.BLOCK.height,
    price: CONFIG.BLOCK_PRICE,
    orient: 'auto'
  };
  $('bl').value = s.bl;
  $('bw').value = s.bw;
  $('bh').value = s.bh;
  $('price').value = s.price;
  $('orient').value = s.orient;
  savedFullBlock = null;
  $('remBanner').hidden = true;

  updateOrientLabels();
  validateBlock();
  live();
  calculate();
}

function copyText(t, ok) {
  try {
    navigator.clipboard.writeText(t).then(
      () => showMsg(ok, true),
      () => showMsg('Не удалось скопировать.')
    );
  } catch {
    showMsg('Копирование недоступно в этом окне.');
  }
}

function exportCSV() {
  if (!last) return showMsg('Сначала выполните расчёт.');
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  const lines = [
    'Деталь;Длина;Ширина;Высота;Кол-во;Объём шт м3;Общий объём м3;Цена за шт;Сумма'
  ];
  for (const r of last.pr.rows.values()) {
    const s = r.snap;
    lines.push(
      [
        q(s.name),
        s.l,
        s.w,
        s.h,
        r.count,
        r.v.toFixed(4),
        (r.v * r.count).toFixed(4),
        r.each.toFixed(2),
        (r.each * r.count).toFixed(2)
      ].join(';')
    );
  }
  lines.push(
    [
      'Итого',
      '',
      '',
      '',
      last.res.placed.length,
      '',
      (last.res.pv / 1e9).toFixed(4),
      '',
      last.pr.total.toFixed(2)
    ].join(';')
  );
  try {
    const url = URL.createObjectURL(
      new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' })
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = 'raskroy.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // fallback: только копирование
  }
  copyText(lines.join('\n'), 'CSV скачан и скопирован в буфер обмена.');
}

const setKeys = ['price', 'gap', 'bl', 'bw', 'bh', 'strat', 'orient'];
const chkKeys = ['rot', 'spread'];

function saveState() {
  try {
    const s = { parts };
    setKeys.forEach(k => (s[k] = $(k).value));
    chkKeys.forEach(k => (s[k] = $(k).checked));
    localStorage.setItem('foam-cutting', JSON.stringify(s));
    showMsg('Раскрой сохранён.', true);
  } catch {
    showMsg('Не удалось сохранить: хранилище недоступно.');
  }
}

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem('foam-cutting') || 'null');
    if (!s || !Array.isArray(s.parts)) return showMsg('Сохранённого раскроя нет.');
    parts = s.parts.map(p => ({ ...p, cid: undefined }));
    setKeys.forEach(k => {
      if (s[k] !== undefined) $(k).value = s[k];
    });
    chkKeys.forEach(k => {
      if (s[k] !== undefined) $(k).checked = Boolean(s[k]);
    });
    updateOrientLabels();
    renderTable();
    showMsg('Раскрой загружен. Нажмите «Рассчитать раскрой».', true);
  } catch {
    showMsg('Не удалось загрузить сохранённые данные.');
  }
}

// События таблицы деталей
$('ptable').addEventListener('input', e => {
  const tr = e.target.closest('tr');
  if (!tr || !e.target.dataset.k) return;
  const k = e.target.dataset.k;
  const p = parts[tr.dataset.i];
  if (k === 'qty' && e.target.value !== '' && Number(e.target.value) === 0) {
    e.target.value = ''; // 0 = авто: поле очищается
  }
  p[k] =
    k === 'name'
      ? e.target.value
      : k === 'pr'
        ? parseInt(e.target.value, 10) || 0
        : k === 'qty' && e.target.value === ''
          ? 0
          : posInt(e.target.value);

  if (k === 'l' || k === 'w' || k === 'h') {
    ['l', 'w', 'h'].forEach(dim => {
      tr.querySelector(`[data-k=${dim}]`).classList.toggle('bad', isNaN(posInt(p[dim])));
    });
  } else if (k === 'qty') {
    e.target.classList.toggle('bad', p.qty !== 0 && isNaN(posInt(p.qty)));
  }
  live();
});

$('ptable').addEventListener('click', e => {
  if (e.target.dataset.del) {
    parts.splice(e.target.closest('tr').dataset.i, 1);
    renderTable();
  }
});

$('ptable').addEventListener('keydown', e => {
  if (e.key === 'Enter') calculate();
});

$('add').onclick = () => {
  parts.push({ name: 'Деталь ' + (parts.length + 1), l: 500, w: 500, h: 100, qty: 0, pr: 1 });
  renderTable();
  const r = $('ptable').tBodies[0].lastChild;
  r && r.querySelector('[data-k=name]').focus();
};

$('clear').onclick = () => {
  parts = [];
  renderTable();
  showMsg('');
};

$('calc').onclick = calculate;
$('csv').onclick = exportCSV;
$('save').onclick = saveState;
$('load').onclick = loadState;
$('vReset').onclick = () => v3('setView', 'iso');

document.querySelectorAll('.tab').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('on', x === b));
    $('paneRes').hidden = b.dataset.tab !== 'res';
    $('paneRem').hidden = b.dataset.tab !== 'rem';
    $('info').classList.remove('min');
    $('infoToggle').textContent = 'Свернуть';
  };
});

// Всплывающие подсказки по знаку «?»
const tq = $('tq');
const showTq = el => {
  if (!el.dataset.tip) return;
  tq.textContent = el.dataset.tip;
  tq.style.display = 'block';
  const r = el.getBoundingClientRect();
  const w = tq.offsetWidth;
  const h = tq.offsetHeight;
  tq.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  tq.style.top = (r.bottom + h + 12 > innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
};
document.addEventListener('mouseover', e => {
  const q = e.target.closest('.q');
  q && q.dataset.tip ? showTq(q) : (tq.style.display = 'none');
});
document.addEventListener('focusin', e => {
  const q = e.target.closest('.q');
  q && q.dataset.tip && showTq(q);
});
document.addEventListener('focusout', () => {
  tq.style.display = 'none';
});
document.addEventListener('click', e => {
  const q = e.target.closest('.q');
  if (q && q.dataset.tip) showTq(q);
  else tq.style.display = 'none';
});

$('infoToggle').onclick = () => {
  const i = $('info');
  i.classList.toggle('min');
  $('infoToggle').textContent = i.classList.contains('min') ? 'Развернуть' : 'Свернуть';
};
$('showRem').onchange = e => v3('rem', e.target.checked);
$('spread').onchange = updatePricing;
$('layerSel').onchange = e => v3('layer', +e.target.value);
$('remt').addEventListener('click', e => {
  const btn = e.target.closest('[data-rem-i]');
  if (btn) cutRemnantAsBlock(+btn.dataset.remI);
});
$('restoreBlock').onclick = restoreFullBlock;
['bl', 'bw', 'bh'].forEach(k =>
  $(k).addEventListener('input', () => {
    updateOrientLabels();
    validateBlock();
    live();
  })
);
['gap', 'price'].forEach(k => $(k).addEventListener('input', validateBlock));

updateOrientLabels();
renderTable();
v3('frame', blockDims());
v3('setView', 'iso');
try {
  calculate();
} catch (e) {
  console.error(e);
  showMsg('Ошибка расчёта: ' + e.message);
}
