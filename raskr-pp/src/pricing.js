import { m3 } from './config.js';

export function pricing(res, parts, price, Bvol, spread) {
  const pp = Bvol > 0 ? price / m3(Bvol) : 0;
  const kpi = Bvol > 0 ? res.pv / Bvol : 0;
  const rows = new Map();

  for (const p of res.placed) {
    const v = m3(p.it.l * p.it.w * p.it.h);
    // Отходы «размазываются» на детали: цена / КПИ
    p.price = kpi > 0 ? (v * pp) / (spread ? kpi : 1) : 0;
    let r = rows.get(p.it.row);
    if (!r) {
      const src = parts[p.it.row];
      r = {
        part: src,
        snap: { name: src.name, l: src.l, w: src.w, h: src.h },
        count: 0,
        v,
        each: p.price
      };
      rows.set(p.it.row, r);
    }
    r.count++;
  }

  const total = [...rows.values()].reduce((a, r) => a + r.count * r.each, 0);
  const remVol = Math.max(0, Bvol - res.pv);
  const remCost = spread && kpi > 0 ? 0 : m3(remVol) * pp;
  const rawBalance = price - total - remCost;
  const balance = Math.abs(rawBalance) < 1e-6 ? 0 : rawBalance;

  return { pp, kpi, rows, total, remVol, remCost, balance };
}
