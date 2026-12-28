import { atr, monthKey, pct, resample, rsi, sma, weekKey } from "./indicators.js";
import { failedBreakouts, findFvgs, liquidityPools, structureBias, supportResistance } from "./structure.js";
import { runBacktest, weeklyReview } from "./backtest.js";

function last(arr) {
  return arr[arr.length - 1];
}

function frameState(bars, label) {
  const closes = bars.map((b) => b.c);
  const ma = sma(closes, Math.min(20, Math.max(5, Math.floor(bars.length / 4))));
  const bias = structureBias(bars);
  const c = last(closes);
  const m = last(ma);
  let trend = "走平";
  if (m != null) trend = c > m ? "均线上方" : "均线下方";
  return { label, close: c, ma: m, trend, bias, bars: bars.length };
}

export function analyze(payload, universe, peerQuotes = []) {
  const bars = payload.bars;
  const sector = universe.sectors.find((s) => s.id === payload.meta.sector);
  const weekly = resample(bars, weekKey);
  const monthly = resample(bars, monthKey);
  const closes = bars.map((b) => b.c);
  const ma20 = sma(closes, 20);
  const ma50 = sma(closes, 50);
  const atr14 = atr(bars, 14);
  const rsi14 = rsi(closes, 14);
  const fvgs = findFvgs(bars, 90);
  const openFvgs = fvgs.filter((g) => !g.filled).slice(-6);
  const liq = liquidityPools(bars);
  const sr = supportResistance(bars);
  const fails = failedBreakouts(bars, 80);
  const monthlyF = frameState(monthly, "月线");
  const weeklyF = frameState(weekly, "周线");
  const dailyF = frameState(bars, "日线");
  const playbooks = buildPlaybooks({
    bars, weeklyF, dailyF, openFvgs, sr, liq,
    atr: last(atr14), ma20: last(ma20), ma50: last(ma50),
  });
  const backtest = runBacktest(bars);
  const analogs = findAnalogs(bars);
  const valuation = buildValuation(payload, universe, peerQuotes);
  const review = weeklyReview(backtest.trades);
  return {
    bars, weekly, monthly, ma20, ma50, atr14, rsi14,
    sector, monthlyF, weeklyF, dailyF,
    fvgs: openFvgs, liq, sr, fails,
    playbooks, backtest, analogs, valuation, review,
    last: last(bars),
  };
}

function buildPlaybooks(ctx) {
  const { bars, weeklyF, openFvgs, sr, liq, atr, ma20, ma50 } = ctx;
  const px = last(bars).c;
  const a = atr || px * 0.02;
  const bull = [...openFvgs].reverse().find((g) => g.type === "bull");
  const bear = [...openFvgs].reverse().find((g) => g.type === "bear");
  const support = sr.support[0] || liq.lows.at(-1)?.price || px - 2 * a;
  const resistance = sr.resistance[0] || liq.highs.at(-1)?.price || px + 2 * a;

  // 中线宽止损：结构位外 0.5 ATR，且风险距离至少 1.5 ATR，避免名为宽止损实际仍贴身。
  const longStopRaw = (bull ? bull.bot : support) - 0.5 * a;
  const shortStopRaw = (bear ? bear.top : resistance) + 0.5 * a;
  const longStop = Math.min(longStopRaw, px - 1.5 * a);
  const shortStop = Math.max(shortStopRaw, px + 1.5 * a);
  const longRisk = px - longStop;
  const shortRisk = shortStop - px;
  const longTarget = px + 3 * longRisk;
  const shortTarget = px - 3 * shortRisk;
  const roomLong = resistance > px ? (resistance - px) / longRisk : 3;
  const roomShort = support < px ? (px - support) / shortRisk : 3;

  const dailyUp = ma20 != null && ma50 != null && px > ma50 && ma20 > ma50;
  const dailyDown = ma20 != null && ma50 != null && px < ma50 && ma20 < ma50;
  const extendedLong = ma20 != null && px - ma20 > 3 * a;
  const extendedShort = ma20 != null && ma20 - px > 3 * a;

  const longReady = weeklyF.trend === "均线上方" && dailyUp && !extendedLong && roomLong >= 1.2;
  const shortReady = weeklyF.trend === "均线下方" && dailyDown && !extendedShort && roomShort >= 1.2;
  const horizon = "持仓 5–10 个交易日（1–2 周），趋势未坏最长 15 日。";
  const sizing = (risk) => `单笔风险按本金 0.5%–1% 算，仓位 = 风险金额 ÷ 止损距离（现价的 ${((risk / px) * 100).toFixed(1)}%）。`;

  return {
    long: {
      title: "多头预案",
      ready: longReady,
      thesis: weeklyF.trend === "均线上方"
        ? "中线趋势做多：周线定方向，日线只做回踩收复或突破延续，不做逆势摸顶。"
        : "周线未站上均线，多头只观察，等周线收复后再谈中线。",
      entry: bull
        ? `回踩看涨 FVG ${fmt(bull.bot)}–${fmt(bull.top)} 或 MA20 附近，收盘重新站上 ${fmt(bull.mid)} 后，下一根开盘附近分批执行；或收盘突破阻力 ${fmt(resistance)} 后跟随。`
        : `回踩 MA20/支撑 ${fmt(support)} 收复，或收盘突破阻力 ${fmt(resistance)} 后执行。不在远离 MA20 超过 3 ATR 时追入。`,
      stop: `宽止损 ${fmt(longStop)}（结构位外 0.5 ATR，现价下方 ${((longRisk / px) * 100).toFixed(1)}%）。${sizing(longRisk)}`,
      target: `${resistance > px ? `第一参考阻力 ${fmt(resistance)}（约 ${roomLong.toFixed(1)}R 处，只作观察不急于兑现）` : `已站上近端阻力 ${fmt(resistance)}，上方看下一个流动性位置`}；趋势目标 3R 看 ${fmt(longTarget)}，到 2R 后可把止损移到 1R 锁定。`,
      invalid: `周线跌回均线下方、收盘跌破止损，或持有 10 日仍未走出 1R。${horizon}`,
      rr: 3,
      stopPx: longStop,
      targetPx: longTarget,
    },
    short: {
      title: "空头预案",
      ready: shortReady,
      thesis: weeklyF.trend === "均线下方"
        ? "中线趋势做空：只做反抽后的顺势延续，不在加速下跌末端追空。"
        : "周线仍强，空头只作对冲或回避依据，等周线转弱。",
      entry: bear
        ? `反抽看跌 FVG ${fmt(bear.bot)}–${fmt(bear.top)} 或 MA20 附近，收盘重新落到 ${fmt(bear.mid)} 下方后执行；或收盘跌破支撑 ${fmt(support)} 后跟随。`
        : `反抽 MA20/阻力 ${fmt(resistance)} 受阻，或收盘跌破支撑 ${fmt(support)} 后执行。不在远离 MA20 超过 3 ATR 时追空。`,
      stop: `宽止损 ${fmt(shortStop)}（结构位外 0.5 ATR，现价上方 ${((shortRisk / px) * 100).toFixed(1)}%）。${sizing(shortRisk)}`,
      target: `${support < px ? `第一参考支撑 ${fmt(support)}（约 ${roomShort.toFixed(1)}R 处）` : `已跌破近端支撑 ${fmt(support)}，下方看下一个流动性位置`}；趋势目标 3R 看 ${fmt(shortTarget)}，到 2R 后可移动止损锁定利润。`,
      invalid: `周线站回均线上方、收盘升破止损，或持有 10 日仍未走出 1R。${horizon}`,
      rr: 3,
      stopPx: shortStop,
      targetPx: shortTarget,
    },
    gate: longReady ? "中线趋势：优先做多，持有 1–2 周" : shortReady ? "中线趋势：优先做空，持有 1–2 周" : "中线趋势未确认，空仓等待",
  };
}

function findAnalogs(bars) {
  if (bars.length < 180) return { current: null, matches: [], note: "样本不足，无法做历史类比。" };
  const cur = windowFeat(bars, bars.length - 1);
  const matches = [];
  for (let i = 120; i < bars.length - 65; i += 5) {
    const feat = windowFeat(bars, i);
    const dist = Math.abs(feat.ret60 - cur.ret60) + Math.abs(feat.dd - cur.dd) * 0.8 + Math.abs(feat.vol - cur.vol) * 40;
    matches.push({
      t: bars[i].t,
      dist,
      ret60: feat.ret60,
      dd: feat.dd,
      fwd20: pct(bars[i + 20].c, bars[i].c),
      fwd60: pct(bars[i + 60].c, bars[i].c),
    });
  }
  matches.sort((a, b) => a.dist - b.dist);
  const top = matches.slice(0, 6);
  const avg20 = top.reduce((s, m) => s + m.fwd20, 0) / top.length;
  const avg60 = top.reduce((s, m) => s + m.fwd60, 0) / top.length;
  return {
    current: cur,
    matches: top,
    avg20,
    avg60,
    note: "类比只比较自身历史的涨跌幅、回撤和波动，不保证重复。",
  };
}

function windowFeat(bars, i) {
  const c = bars[i].c;
  const prev = bars[i - 60].c;
  const slice = bars.slice(i - 59, i + 1);
  const high = Math.max(...slice.map((b) => b.h));
  const rets = [];
  for (let k = i - 19; k <= i; k += 1) rets.push(pct(bars[k].c, bars[k - 1].c) / 100);
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const vol = Math.sqrt(rets.reduce((s, r) => s + (r - mean) ** 2, 0) / rets.length);
  return { ret60: pct(c, prev), dd: pct(c, high), vol };
}

function buildValuation(payload, universe, peerQuotes) {
  const peers = universe.tickers.filter((t) => t.sector === payload.meta.sector && t.id !== payload.meta.id && t.id !== "SMH");
  const pes = peerQuotes
    .filter((q) => peers.some((p) => p.id === q.id) && q.pe != null && q.pe > 0)
    .map((q) => q.pe)
    .sort((a, b) => a - b);
  const median = pes.length ? pes[Math.floor(pes.length / 2)] : null;
  const pe = payload.quote.pe != null && payload.quote.pe !== 0 ? payload.quote.pe : null;
  let stance = "倍数缺失，估值只作背景。";
  if (payload.meta.id === "SMH" || payload.meta.id === "BOT") stance = "基金产品不做个股 PE 比较，只作板块温度计。";
  else if (pe != null && pe < 0) stance = "公司仍亏损，PE 无意义，改看收入增速、毛利率和再融资。";
  else if (pe != null && median != null) {
    const prem = ((pe - median) / median) * 100;
    stance = prem > 25
      ? `PE ${pe.toFixed(1)}，高于同组中位数 ${median.toFixed(1)} 约 ${prem.toFixed(0)}%。`
      : prem < -25
        ? `PE ${pe.toFixed(1)}，低于同组中位数 ${median.toFixed(1)} 约 ${Math.abs(prem).toFixed(0)}%。`
        : `PE ${pe.toFixed(1)}，接近同组中位数 ${median.toFixed(1)}。`;
  } else if (pe != null) {
    stance = pe > 150
      ? `当前 PE ${pe.toFixed(1)}，高得失去比较意义，只作背景。`
      : `当前 PE ${pe.toFixed(1)}。`;
  }
  return { pe, median, stance, peers: peers.map((p) => p.id) };
}

function fmt(n) {
  if (n == null || Number.isNaN(n)) return "—";
  if (Math.abs(n) >= 1000) return n.toFixed(0);
  if (Math.abs(n) >= 100) return n.toFixed(2);
  return n.toFixed(2);
}

export { fmt };
