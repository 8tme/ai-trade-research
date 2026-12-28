import { analyze, fmt } from "./decision.js";
import { drawChart } from "./chart.js";
import { fetchClientTicker } from "./data.js";

const state = {
  universe: null,
  cache: new Map(),
  quotes: null,
  selectSeq: 0,
  current: "NVDA",
  planSide: "long",
  tab: "chain",
  analysis: null,
  payload: null,
};

const $ = (id) => document.getElementById(id);

async function getJson(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error || res.statusText);
  return data;
}

function findTicker(id) {
  return [...state.universe.tickers, ...state.universe.benchmarks].find((t) => t.id === id);
}

function loadBars(id) {
  if (state.cache.has(id)) return state.cache.get(id);
  const promise = (async () => {
    try {
      return await getJson(`/api/bars?id=${encodeURIComponent(id)}`);
    } catch {
      // 本地服务不可用时（线上静态部署）改走浏览器直连，失败再用快照。
      return fetchClientTicker(findTicker(id), state.quotes);
    }
  })();
  state.cache.set(id, promise);
  promise.catch(() => state.cache.delete(id));
  return promise;
}

async function loadQuotesSnapshot() {
  try {
    const res = await fetch("data/quotes.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("no snapshot quotes");
    state.quotes = await res.json();
  } catch {
    state.quotes = null;
  }
}

async function loadPeerQuotes(peers) {
  if (state.quotes) {
    return peers.map((p) => ({
      id: p.id,
      pe: state.quotes[p.id]?.pe ?? null,
      price: state.quotes[p.id]?.price ?? null,
    }));
  }
  return Promise.all(peers.map(async (peer) => {
    try {
      const row = await loadBars(peer.id);
      return { id: peer.id, pe: row.quote.pe, price: row.quote.price };
    } catch {
      return { id: peer.id, pe: null, price: null };
    }
  }));
}

function readNotes() {
  try {
    return JSON.parse(localStorage.getItem("tr-notes") || "{}");
  } catch {
    return {};
  }
}

function renderUniverse() {
  const box = $("universe");
  box.innerHTML = "";
  for (const sector of state.universe.sectors) {
    const wrap = document.createElement("section");
    wrap.innerHTML = `<h2>${sector.name}</h2>`;
    for (const ticker of state.universe.tickers.filter((t) => t.sector === sector.id)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = ticker.id === state.current ? "active" : "";
      btn.innerHTML = `<b>${ticker.id}</b><span>${ticker.name}</span>`;
      btn.addEventListener("click", () => selectTicker(ticker.id));
      wrap.appendChild(btn);
    }
    box.appendChild(wrap);
  }
}

async function selectTicker(id) {
  const seq = ++state.selectSeq;
  state.current = id;
  renderUniverse();
  $("status").textContent = `正在读取 ${id} 的历史 K 线…`;
  try {
    const payload = await loadBars(id);
    const peers = state.universe.tickers.filter((t) => t.sector === payload.meta.sector);
    const peerQuotes = await loadPeerQuotes(peers);
    if (seq !== state.selectSeq) return;
    state.payload = payload;
    state.analysis = analyze(payload, state.universe, peerQuotes);
    state.planSide = state.analysis.playbooks.long.ready ? "long" : state.analysis.playbooks.short.ready ? "short" : "long";
    renderAll();
    const mode = payload.dataMode ? ` · ${payload.dataMode}数据` : "";
    $("status").textContent = `${payload.meta.name} · ${payload.bars.length} 根日线 · ${payload.quote.time || payload.fetchedAt}${mode}`;
  } catch (error) {
    if (seq !== state.selectSeq) return;
    $("status").textContent = `读取失败：${error.message}`;
  }
}

function selectPlan(side) {
  state.planSide = side;
  $("long").classList.toggle("picked", side === "long");
  $("short").classList.toggle("picked", side === "short");
  $("long").setAttribute("aria-pressed", String(side === "long"));
  $("short").setAttribute("aria-pressed", String(side === "short"));
  if (state.analysis) drawChart($("chart"), state.analysis, side);
}

function renderAll() {
  const a = state.analysis;
  const p = state.payload;
  $("title").textContent = `${p.meta.name} ${p.meta.id}`;
  $("price").textContent = `${fmt(p.quote.price)} ${p.meta.ccy}`;
  $("chg").textContent = `${p.quote.changePct >= 0 ? "+" : ""}${p.quote.changePct.toFixed(2)}%`;
  $("chg").className = p.quote.changePct >= 0 ? "up" : "down";
  $("gate").textContent = a.playbooks.gate;
  $("mtf").innerHTML = [a.monthlyF, a.weeklyF, a.dailyF].map((f) => (
    `<div><b>${f.label}</b><span>${f.trend} · ${f.bias}</span></div>`
  )).join("");
  renderPlan("long", a.playbooks.long);
  renderPlan("short", a.playbooks.short);
  drawChart($("chart"), a, state.planSide);
  renderTab();
}

function renderPlan(side, plan) {
  const el = $(side);
  el.className = `plan ${plan.ready ? "ready" : ""} ${state.planSide === side ? "picked" : ""}`;
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.setAttribute("aria-pressed", String(state.planSide === side));
  el.setAttribute("aria-label", `${plan.title}，点选后在图上显示止损与目标`);
  el.innerHTML = `
    <header><b>${plan.title}</b><em>${plan.ready ? "条件接近" : "尚未就绪"} · ${plan.rr.toFixed(2)}R</em></header>
    <p>${plan.thesis}</p>
    <p>${plan.entry}</p>
    <p>${plan.stop}</p>
    <p>${plan.target}</p>
    <p>失效：${plan.invalid}</p>
  `;
  el.onclick = () => selectPlan(side);
  el.onkeydown = (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectPlan(side);
    }
  };
}

function renderTab() {
  const a = state.analysis;
  const sector = a.sector;
  if (state.tab === "chain") {
    $("panel").innerHTML = `
      <h3>${sector.name}产业链</h3>
      <p>${sector.chain}</p>
      <p>${sector.cycle}</p>
      <p>${sector.valuationNote}</p>
      <p>${a.valuation.stance}</p>
      <p>同组对照：${a.valuation.peers.join("、") || "无"}</p>
    `;
  } else if (state.tab === "analog") {
    const rows = a.analogs.matches.map((m) => (
      `<tr><td>${m.t}</td><td>${m.ret60.toFixed(1)}%</td><td>${m.dd.toFixed(1)}%</td><td>${m.fwd20.toFixed(1)}%</td><td>${m.fwd60.toFixed(1)}%</td></tr>`
    )).join("");
    $("panel").innerHTML = `
      <h3>历史相似窗口</h3>
      <p>当前 60 日涨跌 ${a.analogs.current?.ret60.toFixed(1) ?? "—"}%，距窗口高点 ${a.analogs.current?.dd.toFixed(1) ?? "—"}%。</p>
      <p>最相近样本随后 20 日平均 ${a.analogs.avg20?.toFixed(1) ?? "—"}%，60 日平均 ${a.analogs.avg60?.toFixed(1) ?? "—"}%。</p>
      <p>${a.analogs.note}</p>
      <table><thead><tr><th>起点</th><th>当时60日</th><th>回撤</th><th>后20日</th><th>后60日</th></tr></thead><tbody>${rows}</tbody></table>
    `;
  } else if (state.tab === "structure") {
    $("panel").innerHTML = `
      <h3>结构清单</h3>
      <p>未回补 FVG：${a.fvgs.map((g) => `${g.type === "bull" ? "看涨" : "看跌"} ${fmt(g.bot)}–${fmt(g.top)}`).join("；") || "无"}</p>
      <p>支撑：${a.sr.support.map(fmt).join(" / ") || "无"}　阻力：${a.sr.resistance.map(fmt).join(" / ") || "无"}</p>
      <p>买方流动性（摆动高点）：${a.liq.buySide.map((s) => fmt(s.price)).join(" / ")}</p>
      <p>卖方流动性（摆动低点）：${a.liq.sellSide.map((s) => fmt(s.price)).join(" / ")}</p>
      <p>近端突破失败：${a.fails.map((f) => `${f.t} ${f.type === "fail-up" ? "上破失败" : "下破失败"} ${fmt(f.level)}`).join("；") || "无"}</p>
    `;
  } else if (state.tab === "test") {
    const s = a.backtest.stats;
    const rows = a.backtest.trades.slice(-12).reverse().map((t) => (
      `<tr><td>${t.entryT}</td><td>${t.side === "long" ? "多" : "空"}</td><td>${t.name}</td><td>${t.r.toFixed(2)}</td><td>${t.reason}</td></tr>`
    )).join("");
    $("panel").innerHTML = `
      <h3>规则回测</h3>
      <p>${a.backtest.note}</p>
      <p>样本 ${s.n} 笔，胜率 ${(s.winRate * 100).toFixed(1)}%，盈亏比 ${s.payoff.toFixed(2)}，期望 ${s.expectancy.toFixed(2)}R，累计 ${s.sumR.toFixed(1)}R，最大回撤 ${s.maxDd.toFixed(1)}R。</p>
      <table><thead><tr><th>入场</th><th>方向</th><th>规则</th><th>R</th><th>离场</th></tr></thead><tbody>${rows}</tbody></table>
    `;
  } else {
    const notes = readNotes();
    const rows = a.review.map((w) => {
      const failText = Object.entries(w.fails).map(([k, v]) => `${k}×${v}`).join("，") || "无亏损";
      return `<tr><td>${w.week}</td><td>${w.stats.n}</td><td>${(w.stats.winRate * 100).toFixed(0)}%</td><td>${w.stats.payoff.toFixed(2)}</td><td>${w.stats.expectancy.toFixed(2)}</td><td>${failText}</td></tr>`;
    }).join("");
    $("panel").innerHTML = `
      <h3>近 12 周复盘</h3>
      <p>按回测成交所在周汇总。失效原因同时统计离场方式和触发规则。</p>
      <table><thead><tr><th>周起始</th><th>笔数</th><th>胜率</th><th>盈亏比</th><th>期望R</th><th>失效</th></tr></thead><tbody>${rows}</tbody></table>
      <label>本周备注<textarea id="note"></textarea></label>
    `;
    $("note").value = notes[state.current] || "";
    $("note").addEventListener("change", (event) => {
      notes[state.current] = event.target.value;
      localStorage.setItem("tr-notes", JSON.stringify(notes));
    });
  }
}

function bindTabs() {
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.tab = btn.dataset.tab;
      document.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("active", b === btn));
      if (state.analysis) renderTab();
    });
  });
  let resizeQueued = false;
  window.addEventListener("resize", () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      if (state.analysis) drawChart($("chart"), state.analysis, state.planSide);
    });
  });
}

async function loadUniverse() {
  try {
    return await getJson("/api/universe");
  } catch {
    const res = await fetch("universe.json", { cache: "no-cache" });
    if (!res.ok) throw new Error("观察池加载失败");
    return res.json();
  }
}

state.universe = await loadUniverse();
await loadQuotesSnapshot();
renderUniverse();
bindTabs();
await selectTicker(state.current);
