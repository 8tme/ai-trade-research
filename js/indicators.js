export function sma(values, n) {
  const out = Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

export function atr(bars, n = 14) {
  const out = Array(bars.length).fill(null);
  let prev = null;
  const trs = bars.map((bar, i) => {
    if (i === 0) return bar.h - bar.l;
    return Math.max(bar.h - bar.l, Math.abs(bar.h - bars[i - 1].c), Math.abs(bar.l - bars[i - 1].c));
  });
  for (let i = 0; i < bars.length; i += 1) {
    if (i === n - 1) {
      prev = trs.slice(0, n).reduce((a, b) => a + b, 0) / n;
      out[i] = prev;
    } else if (i >= n) {
      prev = (prev * (n - 1) + trs[i]) / n;
      out[i] = prev;
    }
  }
  return out;
}

export function rsi(closes, n = 14) {
  const out = Array(closes.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const up = Math.max(diff, 0);
    const dn = Math.max(-diff, 0);
    if (i <= n) {
      gain += up;
      loss += dn;
      if (i === n) {
        gain /= n;
        loss /= n;
        out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
      }
    } else {
      gain = (gain * (n - 1) + up) / n;
      loss = (loss * (n - 1) + dn) / n;
      out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
    }
  }
  return out;
}

export function resample(bars, keyFn) {
  const groups = [];
  let current = null;
  for (const bar of bars) {
    const key = keyFn(bar.t);
    if (!current || current.key !== key) {
      current = { key, t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v };
      groups.push(current);
    } else {
      current.h = Math.max(current.h, bar.h);
      current.l = Math.min(current.l, bar.l);
      current.c = bar.c;
      current.v += bar.v;
      current.t = bar.t;
    }
  }
  return groups.map(({ key, ...bar }) => bar);
}

export function weekKey(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() - day + 1);
  return d.toISOString().slice(0, 10);
}

export function monthKey(date) {
  return date.slice(0, 7);
}

export function swings(bars, left = 2, right = 2) {
  const highs = [];
  const lows = [];
  for (let i = left; i < bars.length - right; i += 1) {
    const h = bars[i].h;
    const l = bars[i].l;
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j += 1) {
      if (j === i) continue;
      if (bars[j].h >= h) isHigh = false;
      if (bars[j].l <= l) isLow = false;
    }
    if (isHigh) highs.push({ i, t: bars[i].t, price: h });
    if (isLow) lows.push({ i, t: bars[i].t, price: l });
  }
  return { highs, lows };
}

export function pct(a, b) {
  if (!b) return 0;
  return ((a - b) / b) * 100;
}
