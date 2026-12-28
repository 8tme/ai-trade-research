// 静态部署时的数据层：优先浏览器直连行情，失败或韩股时用站点内快照。
// 快照由 build-site.mjs 从本地缓存生成，日期标注在 payload.fetchedAt。

async function fetchWithTimeout(url, ms = 7000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-cache" });
    if (!res.ok) throw new Error(`行情 ${res.status}`);
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSnapshot(id) {
  const res = await fetchWithTimeout(`data/${encodeURIComponent(id)}.json`, 5000);
  const payload = await res.json();
  return { ...payload, dataMode: "快照" };
}

function parseQq(text, symbol) {
  const json = JSON.parse(text);
  const block = json?.data?.[symbol];
  if (!block) throw new Error(`行情无K线 ${symbol}`);
  const rows = block.qfqday || block.day || [];
  const bars = rows.map((row) => ({
    t: String(row[0]).slice(0, 10),
    o: Number(row[1]),
    c: Number(row[2]),
    h: Number(row[3]),
    l: Number(row[4]),
    v: Number(row[5]),
  })).filter((bar) => bar.o > 0 && bar.h >= bar.l);
  if (!bars.length) throw new Error(`K线为空 ${symbol}`);
  return bars;
}

async function fetchLive(ticker, quotes) {
  const url = `https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param=${ticker.symbol},day,,,2000,qfq`;
  const bars = parseQq(await (await fetchWithTimeout(url)).text(), ticker.symbol);
  const last = bars.at(-1);
  const prev = bars.at(-2);
  return {
    bars,
    quote: {
      name: ticker.name,
      price: last?.c || 0,
      prev: prev?.c || 0,
      changePct: last && prev ? ((last.c - prev.c) / prev.c) * 100 : 0,
      pe: quotes?.[ticker.id]?.pe ?? null,
      time: last?.t || "",
    },
    meta: ticker,
    fetchedAt: new Date().toISOString(),
    dataMode: "直连",
  };
}

export async function fetchClientTicker(ticker, quotes) {
  if (!ticker) throw new Error("未知标的");
  if (ticker.source === "naver") return fetchSnapshot(ticker.id);
  try {
    return await fetchLive(ticker, quotes);
  } catch {
    return fetchSnapshot(ticker.id);
  }
}
