import { CONFIG, vol } from './config.js';

/* ============ плоский раскрой в плоскости XY ============
   Струна движется только в плоскости XY (X — длина, Y — высота) и режет блок насквозь по всей глубине Z.
   Блок делится на СЛОИ по высоте (горизонтальные резы), слой — на ЯЧЕЙКИ по длине (вертикальные резы).
   Ячейка — брус на всю глубину Z; вдоль Z в нём помещается k одинаковых деталей, по высоте — m этажей.
   Блок всегда лежит длинной стороной вдоль X; Z = 1000 или 1200 (оператор поворачивает блок на 90°).
   Ориентация детали: [a по X, c по Y, d по Z]. */

export function perms(d) {
  const seen = new Set();
  const out = [];
  for (const p of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const v = p.map(i => d[i]);
    const key = v.join();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(v);
    }
  }
  return out;
}

// Ориентации детали [X, Y, Z]: длину и ширину можно менять местами всегда (высота остаётся по Y);
// при включённом «повороте на все оси» — все уникальные перестановки.
export function orient3(d, rot) {
  return rot ? perms(d) : perms(d).filter(o => o[1] === d[1]);
}

// Нумерация деталей и плоский список с координатами (колонка: k деталей вдоль Z, m этажей по Y)
export function finalize(layers, gap) {
  const placed = [];
  let no = 0;
  layers.forEach((ly, li) =>
    ly.cells.forEach((c, ci) =>
      c.items.forEach((it, idx) => {
        const s = idx % c.m;
        const j = Math.floor(idx / c.m); // неполная ячейка заполняется «башнями» вверх
        placed.push({
          it,
          no: ++no,
          li,
          si: ci,
          x: c.x,
          y: ly.y + s * c.o[1],
          z: j * c.o[2],
          l: c.o[0] - gap,
          h: c.o[1] - gap,
          w: c.o[2] - gap
        });
      })
    )
  );
  return {
    layers,
    placed,
    un: [],
    pv: placed.reduce((a, p) => a + p.l * p.h * p.w, 0)
  };
}

// Усечение слоёв до ровно targetCount деталей (с конца), сохраняя согласованность layers, placed и remnants
export function trimLayers(layers, targetCount, gap) {
  let left = targetCount;
  const trimmed = [];
  for (const ly of layers) {
    if (left <= 0) break;
    const newCells = [];
    let usedX = 0;
    for (const c of ly.cells) {
      if (left <= 0) break;
      const take = Math.min(c.items.length, left);
      if (take > 0) {
        newCells.push({ ...c, x: usedX, items: c.items.slice(0, take) });
        usedX += c.o[0];
        left -= take;
      }
    }
    if (newCells.length) {
      trimmed.push({ ...ly, usedX, cells: newCells });
    }
  }
  return finalize(trimmed, gap);
}

export function pack(items, B, gap, rot, mode) {
  /* Послойный «лучший слой»: для каждой допустимой высоты слоя H (кратной высоте детали)
     жадно заполняем слой ячейками по плотности, берём слой с максимальным КПИ и повторяем.
     Приоритет: сначала детали высшего приоритета, низкие добирают остаток места в слое. */
  const L = B.l + gap;
  const HH = B.h + gap;
  const Zc = B.w + gap;
  const groups = new Map();
  for (const it of items) {
    let g = groups.get(it.row);
    if (!g) {
      g = { row: it.row, pr: it.pr, list: [] };
      groups.set(it.row, g);
    }
    g.list.push(it);
  }
  const G = [...groups.values()];
  const un = [];
  for (const g of G) {
    const r = g.list[0];
    g.ors = orient3([r.l, r.h, r.w], rot)
      .map(o => o.map(v => v + gap))
      .filter(o => o[0] <= L && o[1] <= HH && o[2] <= Zc);
    g.pv = r.l * r.h * r.w;
    if (!g.ors.length) {
      un.push(...g.list);
      g.list = [];
    }
  }
  const noise = () => (mode === 'rand' ? 1 + (Math.random() - 0.5) * 0.3 : 1);
  const layers = [];
  let y = 0;

  for (;;) {
    const act = G.filter(g => g.list.length);
    if (!act.length) break;
    const room = HH - y;
    const tiers = [...new Set(act.map(g => g.pr))].sort((a, b) => b - a);
    let Hs = null;
    for (const pr of tiers) {
      const st = new Set();
      act
        .filter(g => g.pr === pr)
        .forEach(g =>
          g.ors.forEach(o => {
            if (o[1] <= room) {
              const k = Math.floor(Zc / o[2]);
              for (let m = 1; m * o[1] <= room && (m - 1) * k < g.list.length; m++) {
                st.add(m * o[1]);
              }
            }
          })
        );
      if (st.size) {
        Hs = [...st].sort((a, b) => a - b);
        break;
      }
    }
    if (!Hs) break;
    if (Hs.length > CONFIG.MAX_H_PACK) {
      const step = Math.ceil(Hs.length / CONFIG.MAX_H_PACK);
      Hs = Hs.filter((_, i) => i % step === 0);
    }

    const fill = H => {
      const avail = new Map(act.map(g => [g, g.list.length]));
      let Lr = L;
      let filledVol = 0;
      let lastG = null;
      const cells = [];
      for (;;) {
        let best = null;
        for (const pr of tiers) {
          for (const g of act) {
            if (g.pr === pr && avail.get(g) > 0) {
              for (const o of g.ors) {
                if (o[0] > Lr || o[1] > H) continue;
                const k = Math.floor(Zc / o[2]);
                const m = Math.floor(H / o[1]);
                const n = Math.min(avail.get(g), k * m);
                // При равной плотности предпочитаем меньше подрезок по Z (меньше k, длиннее вдоль струны Z)
                const sc =
                  ((n * g.pv) / (o[0] * H * Zc)) *
                    noise() *
                    (lastG === g ? CONFIG.SAME_TYPE_BONUS : 1) -
                  (k - 1) * 1e-6 +
                  o[2] * 1e-9;
                if (!best || sc > best.sc) best = { sc, g, o, k, m, n };
              }
            }
          }
          if (best) break;
        }
        if (!best) break;
        avail.set(best.g, avail.get(best.g) - best.n);
        Lr -= best.o[0];
        filledVol += best.n * best.g.pv;
        cells.push(best);
        lastG = best.g;
      }
      return { H, cells, vol: filledVol };
    };

    let bl = null;
    for (const H of Hs) {
      const f = fill(H);
      const eff =
        (f.vol / (H * L * Zc)) * (mode === 'rand' ? 1 + (Math.random() - 0.5) * 0.04 : 1);
      if (
        !bl ||
        eff > bl.eff + 1e-9 ||
        (Math.abs(eff - bl.eff) <= 1e-9 && (mode === 'flat' ? H < bl.H : H > bl.H))
      ) {
        bl = { ...f, eff };
      }
    }
    if (!bl || !bl.cells.length) break;

    const ly = { y, h: bl.H, usedX: 0, cells: [] };
    // Ячейки одного типа — подряд; плотные типы и ячейки — слева, неполные — справа у свободного места
    const dens = c => (c.n * c.g.pv) / (c.o[0] * bl.H * Zc);
    const gd = new Map();
    bl.cells.forEach(c => {
      const e = gd.get(c.g) || [0, 0];
      e[0] += c.n * c.g.pv;
      e[1] += c.o[0] * bl.H * Zc;
      gd.set(c.g, e);
    });
    const gdens = g => gd.get(g)[0] / gd.get(g)[1];
    bl.cells.sort((a, b) =>
      a.g === b.g ? dens(b) - dens(a) : gdens(b.g) - gdens(a.g) || a.g.row - b.g.row
    );
    for (const c of bl.cells) {
      ly.cells.push({ x: ly.usedX, items: c.g.list.splice(0, c.n), o: c.o, k: c.k, m: c.m });
      ly.usedX += c.o[0];
    }
    layers.push(ly);
    y += bl.H;
  }

  G.forEach(g => un.push(...g.list));

  // Слои — самостоятельные плиты на весь блок: полные слои внизу (крупнее основание — ниже),
  // неполные — наверху, чтобы остаток оставался одним куском у верха блока.
  const minA = Math.min(...layers.flatMap(ly => ly.cells.map(c => c.o[0])), L);
  const partial = ly => L - ly.usedX >= minA;
  const fp = ly => {
    let w = 0;
    let t = 0;
    ly.cells.forEach(c => {
      const it = c.items[0];
      const v = c.items.length * it.l * it.w * it.h;
      w += v * c.o[0] * c.o[2];
      t += v;
    });
    return t ? w / t : 0;
  };
  layers.sort(
    (a, b) => partial(a) - partial(b) || (partial(a) ? b.usedX - a.usedX : 0) || fp(b) - fp(a)
  );
  let yy = 0;
  layers.forEach(ly => {
    ly.y = yy;
    yy += ly.h;
  });

  const r = finalize(layers, gap);
  r.un = un;
  return r;
}

/* Максимум одинаковых деталей (оптимум в этой схеме):
   для каждой высоты слоя H — рюкзак по длине X, затем рюкзак по высоте Y. */
export function gridPack(part, row, B, gap, rot, cap) {
  const L = B.l + gap;
  const HH = B.h + gap;
  const Zc = B.w + gap;
  const ors = orient3([part.l, part.h, part.w], rot)
    .map(o => o.map(v => v + gap))
    .filter(o => o[0] <= L && o[1] <= HH && o[2] <= Zc);

  let Hs = new Set();
  ors.forEach(o => {
    for (let m = 1; m * o[1] <= HH; m++) Hs.add(m * o[1]);
  });
  Hs = [...Hs].sort((a, b) => a - b);
  if (Hs.length > CONFIG.MAX_H_GRID) {
    const step = Math.ceil(Hs.length / CONFIG.MAX_H_GRID);
    Hs = Hs.filter((_, i) => i % step === 0);
  }

  const lay = new Map();
  for (const H of Hs) {
    const os = ors
      .filter(o => o[1] <= H)
      .map(o => {
        const m = Math.floor(H / o[1]);
        const k = Math.floor(Zc / o[2]);
        // Число операций подрезки по Z: 0 если деталь во всю глубину Z (k=1 и без обрезки)
        const zCuts = k - 1 + (k * o[2] < Zc ? 0.5 : 0);
        return { o, m, k, zCuts };
      });
    const dp = new Array(L + 1).fill(0);
    const dpZ = new Array(L + 1).fill(0);
    const dpU = new Array(L + 1).fill(0);
    const ch = new Array(L + 1).fill(-1);
    for (let x = 1; x <= L; x++) {
      dp[x] = dp[x - 1];
      dpZ[x] = dpZ[x - 1];
      dpU[x] = dpU[x - 1];
      for (let i = 0; i < os.length; i++) {
        const w = os[i].o[0];
        if (w <= x) {
          const v = dp[x - w] + os[i].m * os[i].k;
          const z = dpZ[x - w] + os[i].zCuts;
          const u = dpU[x - w] + w;
          if (
            v > dp[x] ||
            (v === dp[x] && (z < dpZ[x] || (z === dpZ[x] && u < dpU[x])))
          ) {
            dp[x] = v;
            dpZ[x] = z;
            dpU[x] = u;
            ch[x] = i;
          }
        }
      }
    }
    const cells = [];
    for (let x = L; x > 0; ) {
      if (ch[x] < 0) x--;
      else {
        cells.push(os[ch[x]]);
        x -= os[ch[x]].o[0];
      }
    }
    if (dp[L] > 0) lay.set(H, { cnt: dp[L], zCuts: dpZ[L], cells });
  }

  const d2 = new Array(HH + 1).fill(0);
  const d2Z = new Array(HH + 1).fill(0);
  const c2 = new Array(HH + 1).fill(-1);
  for (let h = 1; h <= HH; h++) {
    d2[h] = d2[h - 1];
    d2Z[h] = d2Z[h - 1];
    for (const [H, o] of lay) {
      if (H <= h) {
        const v = d2[h - H] + o.cnt;
        const z = d2Z[h - H] + o.zCuts;
        if (v > d2[h] || (v === d2[h] && z < d2Z[h])) {
          d2[h] = v;
          d2Z[h] = z;
          c2[h] = H;
        }
      }
    }
  }
  const seq = [];
  for (let h = HH; h > 0; ) {
    if (c2[h] < 0) h--;
    else {
      seq.push(c2[h]);
      h -= c2[h];
    }
  }

  const layers = [];
  let y = 0;
  let n = 0;
  let capped = false;
  for (const H of seq) {
    const ly = { y, h: H, usedX: 0, cells: [] };
    const tmp = [];
    for (const c of lay.get(H).cells) {
      const items = [];
      for (let j = c.m * c.k; j > 0; j--) {
        if (n >= cap) {
          capped = true;
          break;
        }
        items.push({ row, n: ++n, name: part.name, l: part.l, w: part.w, h: part.h, pr: 0 });
      }
      if (items.length) tmp.push({ items, o: c.o, k: c.k, m: c.m });
    }
    // Полные ячейки слева, неполная — справа у свободного места
    tmp.sort((a, b) => b.items.length / (b.m * b.k) - a.items.length / (a.m * a.k));
    tmp.forEach(c => {
      ly.cells.push({ x: ly.usedX, ...c });
      ly.usedX += c.o[0];
    });
    if (ly.cells.length) {
      layers.push(ly);
      y += H;
    }
  }

  const r = finalize(layers, gap);
  r.capped = capped;
  return r;
}

// Остатки — прямоугольные куски, остающиеся после резов (с учётом пропила gap и неполных колонок)
export function remnantsOf(layers, B, minV, gap = 0) {
  const out = [];
  const add = (x, y, z, l, h, w) => {
    l = Math.min(l, B.l - x);
    h = Math.min(h, B.h - y);
    w = Math.min(w, B.w - z);
    if (l > 0 && h > 0 && w > 0 && l * h * w >= minV) {
      out.push({ x, y, z, l, h, w });
    }
  };

  let top = 0;
  let run = null;
  const flush = () => {
    if (run) {
      const topY = Math.min(run.y + run.h - gap, B.h);
      add(run.x, run.y, 0, B.l - run.x, topY - run.y, B.w);
    }
    run = null;
  };

  layers.forEach(ly => {
    top = ly.y + ly.h;
    if (B.l - ly.usedX > 0) {
      if (run && run.x === ly.usedX && run.y + run.h === ly.y) run.h += ly.h;
      else {
        flush();
        run = { x: ly.usedX, y: ly.y, h: ly.h };
      }
    } else {
      flush();
    }

    const ch = Math.min(ly.h - gap, B.h - ly.y);
    ly.cells.forEach(c => {
      const cl = Math.min(c.o[0] - gap, B.l - c.x);
      const n = c.items.length;
      const fullCols = Math.min(Math.floor(n / c.m), c.k);
      const remM = n - fullCols * c.m;
      const usedCols = fullCols + (remM > 0 ? 1 : 0);
      const zu = usedCols * c.o[2];

      // 1. Остаток ячейки по глубине Z
      add(c.x, ly.y, zu, cl, ch, B.w - zu);

      // 2. Остаток над полными колонками
      if (fullCols > 0) {
        const yFullTop = ly.y + c.m * c.o[1];
        const zFullW = Math.min(fullCols * c.o[2] - gap, B.w);
        add(c.x, yFullTop, 0, cl, ly.y + ch - yFullTop, zFullW);
      }

      // 3. Остаток над неполной колонкой
      if (remM > 0) {
        const yPartTop = ly.y + remM * c.o[1];
        const zPartStart = fullCols * c.o[2];
        const zPartW = Math.min(c.o[2] - gap, B.w - zPartStart);
        add(c.x, yPartTop, zPartStart, cl, ly.y + ch - yPartTop, zPartW);
      }
    });
  });

  flush();
  // Верхний остаток блока
  add(0, top, 0, B.l, B.h - top, B.w);
  return out.sort((a, b) => vol(b) - vol(a));
}

export function optimize(items, B, gap, rot, strat) {
  const prio = (a, b) => b.pr - a.pr;
  const keys = [
    a => a.l * a.w * a.h,
    a => Math.max(a.l, a.w, a.h),
    a => Math.min(a.l, a.w, a.h),
    a => a.l * a.w,
    a => a.h
  ];
  const order = (f, noise) =>
    items
      .map(i => ({ i, k: f(i) * (noise ? 0.75 + 0.5 * Math.random() : 1) }))
      .sort((a, b) => prio(a.i, b.i) || b.k - a.k)
      .map(x => x.i);

  const minV = B.l * B.w * B.h * CONFIG.MIN_REMNANT;
  const remWeight = strat === 'rem' ? CONFIG.REM_WEIGHT_REM : CONFIG.REM_WEIGHT_MAX;
  let best = null;

  const tryIt = (ord, mode) => {
    const r = pack(ord, B, gap, rot, mode);
    r.rems = remnantsOf(r.layers, B, minV, gap);
    const mx = r.rems.length ? vol(r.rems[0]) : 0;
    r.score = r.pv + remWeight * mx;
    if (!best || r.score > best.score) best = r;
  };

  const big = items.length > CONFIG.MAX_FULL;
  const t0 = performance.now();
  const left = () => performance.now() - t0 < CONFIG.TIME_MS;

  tryIt(order(keys[0]), 'tall');
  if (strat === 'fast' || big) return { res: best, big };

  for (const f of keys) {
    for (const m of ['tall', 'flat']) {
      if (left()) tryIt(order(f), m);
    }
  }
  const md = ['tall', 'flat', 'rand'];
  for (let n = 0; left() && n < 80; n++) {
    tryIt(order(keys[n % keys.length], true), md[n % 3]);
  }
  return { res: best, big };
}

/* Раздача штук общего пула по деталям: рекурсивное деление пополам,
   чтобы детали одного типа занимали компактные «кубики», а не растягивались по башням и слоям. */
export function partition(list, counts) {
  if (counts.length === 1) return [list];
  const half = Math.floor(counts.length / 2);
  const nl = counts.slice(0, half).reduce((a, b) => a + b, 0);
  const cen = p => [p.x + p.l / 2, p.y + p.h / 2, p.z + p.w / 2];
  const box = a => {
    if (!a.length) return 0;
    const lo = [1e12, 1e12, 1e12];
    const hi = [-1e12, -1e12, -1e12];
    a.forEach(p => {
      const e = [p.x, p.y, p.z];
      const f = [p.x + p.l, p.y + p.h, p.z + p.w];
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], e[i]);
        hi[i] = Math.max(hi[i], f[i]);
      }
    });
    return (hi[0] - lo[0]) * (hi[1] - lo[1]) * (hi[2] - lo[2]);
  };

  let best = null;
  for (const ax of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    const sorted = list.slice().sort((a, b) => {
      const ca = cen(a);
      const cb = cen(b);
      for (const i of ax) {
        if (ca[i] !== cb[i]) return ca[i] - cb[i];
      }
      return 0;
    });
    const cost = box(sorted.slice(0, nl)) + box(sorted.slice(nl));
    if (!best || cost < best.cost) best = { cost, sorted };
  }

  return partition(best.sorted.slice(0, nl), counts.slice(0, half)).concat(
    partition(best.sorted.slice(nl), counts.slice(half))
  );
}

/* Полный расчёт раскроя для заданного списка деталей и допустимых положений блока */
export function solveLayout(parts, blockOrients, gap, rotOn, strat) {
  const MAXA = CONFIG.MAX_AUTO;
  const fixedRows = [];
  const autos = [];
  const items = [];

  // Гарантируем, что детали с заданным кол-вом всегда приоритетнее авто-деталей
  const maxAbsPr = parts.reduce((m, p) => Math.max(m, Math.abs(+p.pr || 0)), 0);
  const fixedBonus = maxAbsPr * 2 + 1000;

  const mk = (row, n, bonus) => {
    const p = parts[row];
    return { row, n, name: p.name, l: p.l, w: p.w, h: p.h, pr: (+p.pr || 0) + bonus };
  };

  parts.forEach((p, row) => {
    if (p.qty > 0) {
      fixedRows.push(row);
      for (let n = 1; n <= p.qty; n++) items.push(mk(row, n, fixedBonus));
    } else {
      autos.push(row);
    }
  });

  // Авто-детали одинакового размера — один общий пул
  const ag = [];
  const gm = new Map();
  autos.forEach(row => {
    const p = parts[row];
    const key = rotOn
      ? [p.l, p.w, p.h].sort((x, y) => x - y).join('x')
      : `${Math.min(p.l, p.w)}x${Math.max(p.l, p.w)}x${p.h}`;
    if (!gm.has(key)) {
      gm.set(key, []);
      ag.push(gm.get(key));
    }
    gm.get(key).push(row);
  });

  const spreadPool = r => {
    ag.forEach(g => {
      if (g.length < 2) return;
      const list = r.placed.filter(p => p.it.row === g[0]);
      const base = Math.floor(list.length / g.length);
      const extra = list.length % g.length;
      const chunks = partition(
        list,
        g.map((_, gi) => base + (gi < extra ? 1 : 0))
      );
      g.forEach((m, gi) => {
        const q = parts[m];
        chunks[gi].forEach(p => {
          p.it = { ...p.it, row: m, name: q.name, l: q.l, w: q.w, h: q.h };
        });
      });
    });
    return r;
  };

  const solveFor = Bo => {
    const Bv = Bo.l * Bo.w * Bo.h;
    const withN = N => {
      const it = items.slice();
      ag.forEach(g => {
        for (let i = 1; i <= N * g.length; i++) it.push(mk(g[0], i, 0));
      });
      return it;
    };

    let res;
    let big = false;
    let capped = false;

    if (!ag.length) {
      ({ res, big } = optimize(items, Bo, gap, rotOn, strat));
    } else if (ag.length === 1 && !fixedRows.length) {
      res = gridPack(parts[ag[0][0]], ag[0][0], Bo, gap, rotOn, MAXA);
      capped = Boolean(res.capped);
      const m = ag[0].length;
      if (m > 1) {
        const target = Math.floor(res.placed.length / m) * m;
        if (target < res.placed.length) {
          res = trimLayers(res.layers, target, gap);
          res.capped = capped;
        }
      }
      res.rems = remnantsOf(res.layers, Bo, Bv * CONFIG.MIN_REMNANT, gap);
    } else {
      const unit = ag.reduce(
        (a, g) => a + g.length * parts[g[0]].l * parts[g[0]].w * parts[g[0]].h,
        0
      );
      const fixedVol = items.reduce((a, it) => a + it.l * it.w * it.h, 0);
      const tryN = (N, st) => {
        const o = optimize(withN(N), Bo, gap, rotOn, st);
        return o.res.un.length === 0 ? o : null;
      };
      const hiMax = Math.min(MAXA, Math.max(0, Math.floor((Bv - fixedVol) / unit)));
      let lo = 0;
      let hi = hiMax;
      let cur = null;

      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const o = tryN(mid, 'fast');
        if (o) {
          lo = mid;
          cur = o;
        } else {
          hi = mid - 1;
        }
      }

      if (hiMax > 0 && (lo > 0 || strat !== 'fast')) {
        const st2 = strat === 'fast' ? 'max' : strat;
        const tB = performance.now() + (strat === 'fast' ? 1000 : 3000);
        if (lo > 0) {
          const f = tryN(lo, st2);
          if (f) cur = f;
        }
        let hi2 = hiMax;
        while (lo < hi2 && performance.now() < tB) {
          const mid = Math.ceil((lo + hi2) / 2);
          const o = tryN(mid, st2);
          if (o) {
            lo = mid;
            cur = o;
          } else {
            hi2 = mid - 1;
          }
        }
        if (lo >= MAXA) capped = true;
      }

      ({ res, big } = cur || optimize(items, Bo, gap, rotOn, strat));
      res.capped = capped;
    }

    return { res: spreadPool(res), big, autos };
  };

  let bestO = null;
  const mxRem = r => (r.res.rems && r.res.rems.length ? vol(r.res.rems[0]) : 0);

  for (const Bo of blockOrients) {
    const Bv = Bo.l * Bo.w * Bo.h;
    const r = solveFor(Bo);
    const better = (a, b) =>
      Math.abs(a.res.pv - b.res.pv) > Bv * 0.001 ? a.res.pv > b.res.pv : mxRem(a) > mxRem(b);
    if (!bestO || better(r, bestO)) bestO = { ...r, B: Bo };
  }

  return bestO;
}
