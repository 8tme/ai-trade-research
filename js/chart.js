export function drawChart(canvas, analysis, planSide) {
  const ctx = canvas.getContext("2d");
  const dpr = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const bars = analysis.bars.slice(-120);
  if (!bars.length) return;
  const pad = { l: 12, r: 64, t: 16, b: 22 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const highs = bars.map((b) => b.h);
  const lows = bars.map((b) => b.l);
  const plan = analysis.playbooks[planSide];
  let min = Math.min(...lows, plan?.stopPx ?? Infinity);
  let max = Math.max(...highs, plan?.targetPx ?? -Infinity);
  const span = max - min || 1;
  min -= span * 0.04;
  max += span * 0.04;

  const x = (i) => pad.l + (i + 0.5) * (plotW / bars.length);
  const y = (price) => pad.t + ((max - price) / (max - min)) * plotH;
  const candleW = Math.max(2, (plotW / bars.length) * 0.62);

  ctx.fillStyle = "#17202b";
  ctx.fillRect(0, 0, width, height);

  for (const gap of analysis.fvgs) {
    const idx = bars.findIndex((b) => b.t === gap.t);
    if (idx < 0) continue;
    ctx.fillStyle = gap.type === "bull" ? "rgba(62, 140, 104, 0.18)" : "rgba(176, 78, 68, 0.18)";
    const top = y(gap.top);
    const bot = y(gap.bot);
    ctx.fillRect(x(idx) - candleW, Math.min(top, bot), plotW - (x(idx) - candleW) + pad.l, Math.abs(bot - top));
  }

  const offset = analysis.bars.length - bars.length;
  drawLine(ctx, analysis.ma20.slice(offset), x, y, "#d7b56d");
  drawLine(ctx, analysis.ma50.slice(offset), x, y, "#7ea0c4");

  bars.forEach((bar, i) => {
    const up = bar.c >= bar.o;
    ctx.strokeStyle = up ? "#3e8c68" : "#c45b50";
    ctx.fillStyle = ctx.strokeStyle;
    ctx.beginPath();
    ctx.moveTo(x(i), y(bar.h));
    ctx.lineTo(x(i), y(bar.l));
    ctx.stroke();
    const top = y(Math.max(bar.o, bar.c));
    const bot = y(Math.min(bar.o, bar.c));
    ctx.fillRect(x(i) - candleW / 2, top, candleW, Math.max(1, bot - top));
  });

  if (plan) {
    mark(ctx, y(plan.stopPx), width, pad, "#c45b50", "止损");
    mark(ctx, y(plan.targetPx), width, pad, "#3e8c68", "目标");
  }

  ctx.fillStyle = "#9aa8b8";
  ctx.font = "11px IBM Plex Mono, monospace";
  ctx.fillText(max.toFixed(2), width - pad.r + 8, pad.t + 8);
  ctx.fillText(min.toFixed(2), width - pad.r + 8, height - pad.b);
  ctx.fillText(bars[0].t, pad.l, height - 6);
  ctx.fillText(bars.at(-1).t, width - pad.r - 70, height - 6);
}

function drawLine(ctx, series, x, y, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  let started = false;
  series.forEach((value, i) => {
    if (value == null) return;
    if (!started) {
      ctx.moveTo(x(i), y(value));
      started = true;
    } else ctx.lineTo(x(i), y(value));
  });
  ctx.stroke();
}

function mark(ctx, yy, width, pad, color, label) {
  ctx.strokeStyle = color;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(pad.l, yy);
  ctx.lineTo(width - pad.r, yy);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = color;
  ctx.fillText(label, width - pad.r + 8, yy + 3);
}
