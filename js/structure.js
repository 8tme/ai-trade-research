import { swings } from "./indicators.js";

export function findFvgs(bars, lookback = 80) {
  const start = Math.max(2, bars.length - lookback);
  const fvgs = [];
  for (let i = start; i < bars.length; i += 1) {
    const left = bars[i - 2];
    const right = bars[i];
    if (right.l > left.h) {
      fvgs.push({
        type: "bull",
        i,
        t: right.t,
        top: right.l,
        bot: left.h,
        mid: (right.l + left.h) / 2,
      });
    } else if (right.h < left.l) {
      fvgs.push({
        type: "bear",
        i,
        t: right.t,
        top: left.l,
        bot: right.h,
        mid: (left.l + right.h) / 2,
      });
    }
  }
  return fvgs.map((gap) => ({ ...gap, filled: mitigated(bars, gap) }));
}

function mitigated(bars, gap) {
  for (let i = gap.i + 1; i < bars.length; i += 1) {
    if (gap.type === "bull" && bars[i].l <= gap.bot) return true;
    if (gap.type === "bear" && bars[i].h >= gap.top) return true;
  }
  return false;
}

export function liquidityPools(bars) {
  const { highs, lows } = swings(bars, 2, 2);
  const last = bars.at(-1);
  const buySide = highs.slice(-6).map((s) => ({ ...s, side: "buy", dist: (s.price - last.c) / last.c }));
  const sellSide = lows.slice(-6).map((s) => ({ ...s, side: "sell", dist: (last.c - s.price) / last.c }));
  const eqHighs = equalLevels(highs, 0.0025);
  const eqLows = equalLevels(lows, 0.0025);
  return { buySide, sellSide, eqHighs, eqLows, highs, lows };
}

function equalLevels(points, tol) {
  const out = [];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (Math.abs(a.price - b.price) / b.price <= tol) {
      out.push({ price: (a.price + b.price) / 2, a: a.t, b: b.t });
    }
  }
  return out.slice(-4);
}

export function supportResistance(bars) {
  const { highs, lows } = swings(bars, 3, 3);
  const last = bars.at(-1).c;
  const resistance = cluster(highs.map((s) => s.price)).filter((p) => p >= last * 0.995).slice(0, 3);
  const support = cluster(lows.map((s) => s.price)).filter((p) => p <= last * 1.005).slice(-3).reverse();
  return { support, resistance };
}

function cluster(prices) {
  const sorted = [...prices].sort((a, b) => a - b);
  const groups = [];
  for (const price of sorted) {
    const last = groups.at(-1);
    if (!last || Math.abs(price - last.avg) / last.avg > 0.012) {
      groups.push({ avg: price, n: 1 });
    } else {
      last.avg = (last.avg * last.n + price) / (last.n + 1);
      last.n += 1;
    }
  }
  return groups.filter((g) => g.n >= 1).map((g) => g.avg);
}

export function failedBreakouts(bars, lookback = 60) {
  const events = [];
  const { highs, lows } = swings(bars.slice(0, -1), 2, 2);
  const start = Math.max(5, bars.length - lookback);
  for (let i = start; i < bars.length; i += 1) {
    const res = nearestAbove(highs, bars[i - 1].c, i);
    const sup = nearestBelow(lows, bars[i - 1].c, i);
    if (res && bars[i].h > res.price && bars[i].c < res.price) {
      events.push({ type: "fail-up", t: bars[i].t, level: res.price, i });
    }
    if (sup && bars[i].l < sup.price && bars[i].c > sup.price) {
      events.push({ type: "fail-down", t: bars[i].t, level: sup.price, i });
    }
  }
  return events.slice(-8);
}

function nearestAbove(highs, price, before) {
  const cands = highs.filter((s) => s.i < before && s.price > price);
  return cands.sort((a, b) => a.price - b.price)[0] || null;
}

function nearestBelow(lows, price, before) {
  const cands = lows.filter((s) => s.i < before && s.price < price);
  return cands.sort((a, b) => b.price - a.price)[0] || null;
}

export function structureBias(bars) {
  const { highs, lows } = swings(bars, 2, 2);
  const h = highs.slice(-3);
  const l = lows.slice(-3);
  if (h.length >= 2 && l.length >= 2) {
    const hh = h.at(-1).price > h.at(-2).price;
    const hl = l.at(-1).price > l.at(-2).price;
    const lh = h.at(-1).price < h.at(-2).price;
    const ll = l.at(-1).price < l.at(-2).price;
    if (hh && hl) return "上升结构";
    if (lh && ll) return "下降结构";
  }
  return "震荡结构";
}
