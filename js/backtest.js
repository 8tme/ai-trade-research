import { atr, resample, sma, weekKey } from "./indicators.js";

// 中线趋势规则（持仓 1–2 周）：
// 周线 SMA20 定方向，日线只做顺势回踩收复或 20 日突破延续；
// 宽止损 = 10 日结构位外 0.5 ATR，且风险距离至少 1.5 ATR，超过现价 10% 跳过；
// 目标 3R，最长持有 10 个交易日，信号收盘确认、下一根开盘入场。

function weeklyBiasSeries(daily, weekly, wSma) {
  const out = Array(daily.length).fill("flat");
  let w = -1;
  for (let i = 0; i < daily.length; i += 1) {
    while (w + 1 < weekly.length && weekly[w + 1].t <= daily[i].t) w += 1;
    if (w < 21 || wSma[w] == null || wSma[w - 1] == null) continue;
    if (weekly[w].c > wSma[w] && wSma[w] > wSma[w - 1]) out[i] = "long";
    else if (weekly[w].c < wSma[w] && wSma[w] < wSma[w - 1]) out[i] = "short";
  }
  return out;
}

function recentOpenFvgs(bars, end, lookback = 18) {
  const start = Math.max(2, end - lookback + 1);
  const gaps = [];
  for (let i = start; i <= end; i += 1) {
    const left = bars[i - 2];
    const right = bars[i];
    let gap = null;
    if (right.l > left.h) {
      gap = { type: "bull", i, top: right.l, bot: left.h, mid: (right.l + left.h) / 2 };
    } else if (right.h < left.l) {
      gap = { type: "bear", i, top: left.l, bot: right.h, mid: (left.l + right.h) / 2 };
    }
    if (!gap) continue;
    let filled = false;
    for (let j = i + 1; j <= end; j += 1) {
      if (gap.type === "bull" && bars[j].l <= gap.bot) filled = true;
      if (gap.type === "bear" && bars[j].h >= gap.top) filled = true;
    }
    if (!filled) gaps.push(gap);
  }
  return gaps;
}

function resolveTrade(bars, entryIndex, side, entry, stop, target, maxBars) {
  for (let i = entryIndex; i < Math.min(bars.length, entryIndex + maxBars); i += 1) {
    const bar = bars[i];
    if (side === "long") {
      if (bar.l <= stop && bar.h >= target) return { exit: stop, exitI: i, reason: "同日先止损" };
      if (bar.l <= stop) return { exit: stop, exitI: i, reason: "止损" };
      if (bar.h >= target) return { exit: target, exitI: i, reason: "止盈" };
    } else {
      if (bar.h >= stop && bar.l <= target) return { exit: stop, exitI: i, reason: "同日先止损" };
      if (bar.h >= stop) return { exit: stop, exitI: i, reason: "止损" };
      if (bar.l <= target) return { exit: target, exitI: i, reason: "止盈" };
    }
  }
  const lastI = Math.min(bars.length - 1, entryIndex + maxBars - 1);
  return { exit: bars[lastI].c, exitI: lastI, reason: "时间止损" };
}

function rMultiple(side, entry, exit, stop) {
  const risk = Math.abs(entry - stop);
  if (!risk) return 0;
  return side === "long" ? (exit - entry) / risk : (entry - exit) / risk;
}

export function runBacktest(bars, opts = {}) {
  const targetR = opts.targetR ?? 3;
  const maxHold = opts.maxHold ?? 10;
  if (bars.length < 180) {
    return { trades: [], stats: emptyStats(), note: "K 线不足 180 根，中线回测跳过。" };
  }
  const weekly = resample(bars, weekKey);
  const wSma = sma(weekly.map((b) => b.c), 20);
  const biasByDay = weeklyBiasSeries(bars, weekly, wSma);
  const closes = bars.map((b) => b.c);
  const ma20 = sma(closes, 20);
  const ma50 = sma(closes, 50);
  const atr14 = atr(bars, 14);
  const trades = [];
  let cursor = 80;

  while (cursor < bars.length - 2) {
    const bar = bars[cursor];
    const a = atr14[cursor];
    const bias = biasByDay[cursor];
    if (!a || ma20[cursor] == null || ma50[cursor] == null || bias === "flat") {
      cursor += 1;
      continue;
    }
    const dailyUp = bar.c > ma50[cursor] && ma20[cursor] > ma50[cursor];
    const dailyDown = bar.c < ma50[cursor] && ma20[cursor] < ma50[cursor];
    let setup = null;

    if (bias === "long" && dailyUp) {
      const bull = [...recentOpenFvgs(bars, cursor)].reverse().find((g) => g.type === "bull");
      const prevHigh = Math.max(...bars.slice(cursor - 20, cursor).map((b) => b.h));
      if (bull && bar.l <= bull.top && bar.c >= bull.mid) {
        setup = { side: "long", name: "顺势回踩FVG收复" };
      } else if (bar.c > prevHigh && bar.c - ma20[cursor] <= 3 * a) {
        setup = { side: "long", name: "顺势20日突破延续" };
      }
    } else if (bias === "short" && dailyDown) {
      const bear = [...recentOpenFvgs(bars, cursor)].reverse().find((g) => g.type === "bear");
      const prevLow = Math.min(...bars.slice(cursor - 20, cursor).map((b) => b.l));
      if (bear && bar.h >= bear.bot && bar.c <= bear.mid) {
        setup = { side: "short", name: "顺势反抽FVG跌回" };
      } else if (bar.c < prevLow && ma20[cursor] - bar.c <= 3 * a) {
        setup = { side: "short", name: "顺势20日跌破延续" };
      }
    }

    if (!setup) {
      cursor += 1;
      continue;
    }

    const entryI = cursor + 1;
    const entry = bars[entryI].o;
    let stop;
    if (setup.side === "long") {
      const low10 = Math.min(...bars.slice(cursor - 9, cursor + 1).map((b) => b.l));
      stop = entry - Math.max(entry - (low10 - 0.5 * a), 1.5 * a);
    } else {
      const high10 = Math.max(...bars.slice(cursor - 9, cursor + 1).map((b) => b.h));
      stop = entry + Math.max(high10 + 0.5 * a - entry, 1.5 * a);
    }
    const risk = Math.abs(entry - stop);
    if (risk / entry > 0.1 || risk / entry < 0.005) {
      cursor += 1;
      continue;
    }
    const target = setup.side === "long" ? entry + targetR * risk : entry - targetR * risk;
    const result = resolveTrade(bars, entryI, setup.side, entry, stop, target, maxHold);
    trades.push({
      side: setup.side,
      name: setup.name,
      entryT: bars[entryI].t,
      exitT: bars[result.exitI].t,
      entry,
      stop,
      target,
      exit: result.exit,
      r: rMultiple(setup.side, entry, result.exit, stop),
      reason: result.reason,
      week: weekKey(bars[entryI].t),
    });
    cursor = result.exitI + 1;
  }

  return {
    trades,
    stats: summarize(trades),
    note: `中线趋势规则：周线定方向，日线顺势回踩/突破，宽止损（结构外 0.5 ATR 且至少 1.5 ATR），目标 ${targetR}R，最长持有 ${maxHold} 个交易日；同日先止损。`,
  };
}

function summarize(trades) {
  if (!trades.length) return emptyStats();
  const wins = trades.filter((t) => t.r > 0);
  const losses = trades.filter((t) => t.r <= 0);
  const avgWin = wins.length ? wins.reduce((s, t) => s + t.r, 0) / wins.length : 0;
  const avgLoss = losses.length ? Math.abs(losses.reduce((s, t) => s + t.r, 0) / losses.length) : 0;
  const sumR = trades.reduce((s, t) => s + t.r, 0);
  let equity = 0;
  let peak = 0;
  let maxDd = 0;
  for (const t of trades) {
    equity += t.r;
    peak = Math.max(peak, equity);
    maxDd = Math.min(maxDd, equity - peak);
  }
  return {
    n: trades.length,
    winRate: wins.length / trades.length,
    avgWin,
    avgLoss,
    payoff: avgLoss ? avgWin / avgLoss : avgWin,
    expectancy: sumR / trades.length,
    sumR,
    maxDd,
  };
}

function emptyStats() {
  return { n: 0, winRate: 0, avgWin: 0, avgLoss: 0, payoff: 0, expectancy: 0, sumR: 0, maxDd: 0 };
}

export function weeklyReview(trades) {
  const map = new Map();
  for (const trade of trades) {
    if (!map.has(trade.week)) map.set(trade.week, []);
    map.get(trade.week).push(trade);
  }
  return [...map.entries()].slice(-12).map(([week, rows]) => {
    const stats = summarize(rows);
    const fails = {};
    for (const row of rows.filter((t) => t.r <= 0)) {
      fails[row.reason] = (fails[row.reason] || 0) + 1;
      fails[row.name] = (fails[row.name] || 0) + 1;
    }
    return { week, stats, fails, trades: rows };
  });
}
