"use strict";
/* ============ outils ============ */
const API = "https://api.binance.com/api/v3";
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
const fmt = v => !isFinite(v) ? "–" : v >= 1000 ? v.toFixed(2) : v >= 1 ? v.toFixed(3) : v >= 0.01 ? v.toFixed(4) : v.toFixed(7);
const usd = v => (v < 0 ? "-" : "") + "$" + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const pct = v => (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
const short = s => s.replace(/USDT$/, "");
function ago(t) { const m = Math.max(1, Math.round((Date.now() - t) / 60000)); return m < 60 ? m + " min" : m < 2880 ? Math.round(m / 60) + " h" : Math.round(m / 1440) + " j"; }
let toastT; function toast(msg) { const t = $("#toast"); t.textContent = msg; t.style.display = "block"; clearTimeout(toastT); toastT = setTimeout(() => t.style.display = "none", 3500); }

const S = {
  watch: store.get("watch", ["BTCUSDT", "ETHUSDT", "SOLUSDT"]),
  pf: store.get("pf", { cash: 10000, start: 10000, pos: [], hist: [] }),
  alerts: store.get("alerts", []),
  key: store.get("akey", ""),
  tf: store.get("tf", "1h"),
  tickers: [], tickT: 0
};
const FEE = 0.001;
const savePF = () => store.set("pf", S.pf);

/* ============ données ============ */
async function getTickers(force) {
  if (!force && S.tickers.length && Date.now() - S.tickT < 20000) return S.tickers;
  const r = await fetch(API + "/ticker/24hr");
  if (!r.ok) throw new Error("ticker " + r.status);
  const j = await r.json();
  S.tickers = j.filter(x => x.symbol.endsWith("USDT") && !/(UP|DOWN|BULL|BEAR)USDT$/.test(x.symbol) && +x.quoteVolume > 5e6)
    .map(x => ({ s: x.symbol, p: +x.lastPrice, ch: +x.priceChangePercent, v: +x.quoteVolume }))
    .sort((a, b) => b.v - a.v).slice(0, 80);
  S.tickT = Date.now();
  store.set("tickCache", S.tickers);
  afterPrices();
  return S.tickers;
}
async function getKlines(sym, tf, limit = 500) {
  const r = await fetch(`${API}/klines?symbol=${sym}&interval=${tf}&limit=${limit}`);
  if (!r.ok) throw new Error(sym + " " + r.status);
  const j = await r.json();
  return j.slice(0, -1).map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4] }));
}
const priceOf = s => { const t = S.tickers.find(x => x.s === s); return t ? t.p : null; };

/* ============ indicateurs (même logique que le bot Python) ============ */
function ema(a, n) { const k = 2 / (n + 1), o = new Array(a.length); o[0] = a[0]; for (let i = 1; i < a.length; i++) o[i] = a[i] * k + o[i - 1] * (1 - k); return o; }
function rsi(c, n = 14) {
  const o = new Array(c.length).fill(50); let u = 0, d = 0;
  for (let i = 1; i < c.length; i++) {
    const ch = c[i] - c[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
    u = i === 1 ? up : u + (up - u) / n; d = i === 1 ? dn : d + (dn - d) / n;
    o[i] = d === 0 ? 100 : 100 - 100 / (1 + u / d);
  } return o;
}
function atr(h, l, c, n = 14) {
  const o = new Array(c.length).fill(0); let a = 0;
  for (let i = 0; i < c.length; i++) {
    const tr = i === 0 ? h[i] - l[i] : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    a = i === 0 ? tr : a + (tr - a) / n; o[i] = a;
  } return o;
}
function macdHist(c) { const a = ema(c, 12), b = ema(c, 26), m = a.map((v, i) => v - b[i]), s = ema(m, 9); return m.map((v, i) => v - s[i]); }
function indic(rows) {
  const c = rows.map(r => r.c), h = rows.map(r => r.h), l = rows.map(r => r.l);
  return { c, h, l, e20: ema(c, 20), e50: ema(c, 50), e200: ema(c, 200), r: rsi(c), a: atr(h, l, c), mh: macdHist(c) };
}
function scoreAt(i, X) {
  let s = 0; const why = [];
  if (X.e20[i] > X.e50[i]) { s++; why.push("EMA20>EMA50"); } else { s--; why.push("EMA20<EMA50"); }
  if (X.c[i] > X.e50[i]) { s++; why.push("prix>EMA50"); } else { s--; why.push("prix<EMA50"); }
  if (X.mh[i] > 0 && X.mh[i] > X.mh[i - 1]) { s++; why.push("MACD haussier"); } else if (X.mh[i] < 0) { s--; why.push("MACD baissier"); }
  let hi = -Infinity; for (let j = i - 20; j < i; j++) hi = Math.max(hi, X.h[j]);
  if (X.c[i] > hi) { s++; why.push("cassure plus haut 20"); }
  if (X.r[i] > 75) { s--; why.push("RSI surachat"); } else if (X.r[i] < 35) { s++; why.push("RSI survente"); }
  return [s, why];
}

/* ============ signaux ============ */
const SIG_PAIRS = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "DOGEUSDT", "AVAXUSDT", "LINKUSDT", "TONUSDT"];
function buildSignals(pair, rows) {
  const X = indic(rows), out = []; let busy = -1, prev = 0;
  for (let i = 60; i < rows.length; i++) {
    const [s, why] = scoreAt(i, X);
    const fresh = s >= 3 && prev < 3; prev = s;
    if (!fresh || i <= busy) continue;
    const entry = X.c[i], risk = 1.5 * X.a[i], stop = entry - risk, target = entry + 2 * risk;
    if (!(stop > 0)) continue;
    let status = "active", ex = rows.length - 1, exP = X.c[X.c.length - 1];
    for (let j = i + 1; j < rows.length; j++) {
      if (X.l[j] <= stop) { status = "sl"; ex = j; exP = stop; break; }
      if (X.h[j] >= target) { status = "tp"; ex = j; exP = target; break; }
    }
    busy = status === "active" ? Infinity : ex;
    out.push({ pair, t: rows[i].t, entry, stop, target, status, R: (exP - entry) / risk, rsi: X.r[i], score: s,
      conf: Math.max(35, Math.min(92, 40 + s * 10 + (X.r[i] > 50 && X.r[i] < 70 ? 8 : 0))), why, bars: rows.length - 1 - i });
  }
  return out;
}
let sigState = { f: "all", list: null, updated: null, tf: null };
async function viewSignals(el) {
  el.innerHTML = `<h2>Signaux</h2><p class="sub" id="sup">Chargement…</p>
    <div class="stats"><div class="stat"><b id="s1">–</b><span>Signaux</span></div><div class="stat"><b id="s2">–</b><span>Réussite</span></div><div class="stat"><b id="s3">–</b><span>R cumulé</span></div><div class="stat"><b id="s4">–</b><span>Actifs</span></div></div>
    <div class="row" id="tfr">${["15m", "1h", "4h"].map(t => `<button class="chip" data-tf="${t}" aria-pressed="${t === S.tf}">${t}</button>`).join("")}</div>
    <div class="row" id="flr">${[["all", "Tous"], ["active", "Actifs"], ["tp", "Cible atteinte"], ["sl", "Stop touché"]].map(([k, v]) => `<button class="chip" data-f="${k}" aria-pressed="${k === sigState.f}">${v}</button>`).join("")}</div>
    <div class="list" id="sl"><div class="skel"></div><div class="skel"></div></div>`;
  const draw = () => {
    const all = sigState.list || [], closed = all.filter(s => s.status !== "active"), w = closed.filter(s => s.status === "tp").length;
    $("#s1").textContent = all.length; $("#s4").textContent = all.length - closed.length;
    $("#s2").textContent = closed.length ? Math.round(w / closed.length * 100) + "%" : "–";
    const R = closed.reduce((a, s) => a + s.R, 0); $("#s3").textContent = closed.length ? (R >= 0 ? "+" : "") + R.toFixed(1) + "R" : "–";
    $("#sup").textContent = sigState.updated ? "Mis à jour : " + new Date(sigState.updated).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "Aucune donnée";
    const list = all.filter(s => sigState.f === "all" || s.status === sigState.f);
    $("#sl").innerHTML = !sigState.updated ? '<div class="err">Impossible de charger les prix. Vérifie ta connexion.</div>' : !list.length ? '<div class="empty">Aucun signal pour ce filtre.</div>' :
      list.map(s => {
        const lb = s.status === "tp" ? "Cible atteinte" : s.status === "sl" ? "Stop touché" : "Actif", cl = s.status === "tp" ? "b-tp" : s.status === "sl" ? "b-sl" : "b-active";
        const pn = s.status === "active" ? "" : `<b class="${s.R >= 0 ? "up" : "down"}">${s.R >= 0 ? "+" : ""}${s.R.toFixed(1)}R</b>`;
        return `<article class="card" style="margin:0"><div class="top"><div class="pair">${esc(short(s.pair))}<small>/USDT · LONG</small></div><span class="badge ${cl}">${lb}</span></div>
        <div class="meta">il y a ${ago(s.t)} · ${esc(S.tf)} ${pn}</div>
        <div class="grid"><div class="cell"><span>Entrée</span><b>${fmt(s.entry)}</b></div><div class="cell s"><span>Stop</span><b>${fmt(s.stop)}</b></div><div class="cell t"><span>Cible (2R)</span><b>${fmt(s.target)}</b></div></div>
        <div class="conf"><span>Confiance</span><div class="bar"><i style="width:${s.conf}%"></i></div><b>${Math.round(s.conf)}%</b></div>
        <div class="why">RSI ${s.rsi.toFixed(0)} · ${esc(s.why.join(", "))} · <a href="#/analysis/${esc(s.pair)}" style="color:var(--acc)">Analyser</a></div></article>`;
      }).join("");
  };
  const load = async () => {
    const res = await Promise.allSettled(SIG_PAIRS.map(p => getKlines(p, S.tf)));
    const sigs = []; let ok = 0;
    res.forEach((r, i) => { if (r.status === "fulfilled" && r.value.length > 80) { ok++; sigs.push(...buildSignals(SIG_PAIRS[i], r.value)); } });
    if (ok) { sigs.sort((a, b) => b.t - a.t); sigState.list = sigs.filter(s => s.bars <= 160 || s.status === "active"); sigState.updated = Date.now(); }
    else { sigState.list = []; sigState.updated = null; }
    if ($("#sl")) draw();
  };
  $("#tfr").onclick = e => { const b = e.target.closest("button"); if (!b) return; S.tf = b.dataset.tf; store.set("tf", S.tf); viewSignals(el); };
  $("#flr").onclick = e => { const b = e.target.closest("button"); if (!b) return; sigState.f = b.dataset.f; document.querySelectorAll("#flr .chip").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(); };
  await load();
}

/* ============ marchés ============ */
let mk = { f: "all", q: "" };
async function viewMarkets(el) {
  el.innerHTML = `<h2>Marchés crypto</h2><input class="inp" id="q" placeholder="Rechercher (BTC, ETH, SOL…)" value="${esc(mk.q)}" aria-label="Rechercher">
    <div class="row" id="mf" style="margin-top:10px">${[["all", "Tous"], ["fav", "★ Favoris"], ["up", "Hausse"], ["down", "Baisse"]].map(([k, v]) => `<button class="chip" data-f="${k}" aria-pressed="${k === mk.f}">${v}</button>`).join("")}</div>
    <div class="list" id="ml"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>`;
  const draw = () => {
    let l = S.tickers;
    if (mk.q) l = l.filter(t => t.s.includes(mk.q.toUpperCase()));
    if (mk.f === "fav") l = l.filter(t => S.watch.includes(t.s));
    if (mk.f === "up") l = l.filter(t => t.ch > 0).sort((a, b) => b.ch - a.ch);
    if (mk.f === "down") l = l.filter(t => t.ch < 0).sort((a, b) => a.ch - b.ch);
    $("#ml").innerHTML = l.length ? l.map(t => `<div class="mk" data-s="${esc(t.s)}"><button class="star ${S.watch.includes(t.s) ? "on" : ""}" data-star="${esc(t.s)}" aria-label="Favori">★</button>
      <div class="nm"><b>${esc(short(t.s))}</b><small>Vol. ${(t.v / 1e6).toFixed(0)} M$</small></div>
      <div class="pr"><b>${fmt(t.p)}</b><br><span class="pill ${t.ch >= 0 ? "up" : "down"}">${pct(t.ch)}</span></div></div>`).join("") : '<div class="empty">Rien à afficher.</div>';
  };
  $("#q").oninput = e => { mk.q = e.target.value.trim(); draw(); };
  $("#mf").onclick = e => { const b = e.target.closest("button"); if (!b) return; mk.f = b.dataset.f; document.querySelectorAll("#mf .chip").forEach(x => x.setAttribute("aria-pressed", x === b)); draw(); };
  $("#ml").onclick = e => {
    const st = e.target.closest("[data-star]");
    if (st) { const s = st.dataset.star; S.watch = S.watch.includes(s) ? S.watch.filter(x => x !== s) : [...S.watch, s]; store.set("watch", S.watch); draw(); return; }
    const row = e.target.closest(".mk"); if (row) location.hash = "#/analysis/" + row.dataset.s;
  };
  try { await getTickers(true); }
  catch (e) { S.tickers = store.get("tickCache", []); if (!S.tickers.length) { $("#ml").innerHTML = '<div class="err">Impossible de charger les marchés. Vérifie ta connexion.</div>'; return; } toast("Hors ligne : derniers prix connus"); }
  if ($("#ml")) draw();
}

/* ============ graphique ============ */
function drawChart(cv, rows, X) {
  const n = Math.min(110, rows.length), off = rows.length - n, dpr = devicePixelRatio || 1;
  const W = cv.clientWidth, H = cv.clientHeight; cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr);
  const css = getComputedStyle(document.documentElement), up = css.getPropertyValue("--up"), dn = css.getPropertyValue("--down"), mut = css.getPropertyValue("--mut");
  let hi = -Infinity, lo = Infinity;
  for (let i = off; i < rows.length; i++) { hi = Math.max(hi, rows[i].h); lo = Math.min(lo, rows[i].l); }
  const pad = (hi - lo) * 0.06; hi += pad; lo -= pad;
  const Y = v => 6 + (hi - v) / (hi - lo) * (H - 12), cw = (W - 56) / n;
  g.font = "10px system-ui"; g.fillStyle = mut; g.strokeStyle = css.getPropertyValue("--line"); g.lineWidth = 1;
  for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4, y = Y(v); g.beginPath(); g.moveTo(0, y); g.lineTo(W - 52, y); g.stroke(); g.fillText(fmt(v), W - 50, y + 3); }
  for (let i = off; i < rows.length; i++) {
    const r = rows[i], x = (i - off) * cw + cw / 2, col = r.c >= r.o ? up : dn;
    g.strokeStyle = g.fillStyle = col; g.beginPath(); g.moveTo(x, Y(r.h)); g.lineTo(x, Y(r.l)); g.stroke();
    const y1 = Y(Math.max(r.o, r.c)), y2 = Y(Math.min(r.o, r.c)); g.fillRect(x - cw * 0.35, y1, cw * 0.7, Math.max(1, y2 - y1));
  }
  const line = (arr, col) => { g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); for (let i = off; i < rows.length; i++) { const x = (i - off) * cw + cw / 2; i === off ? g.moveTo(x, Y(arr[i])) : g.lineTo(x, Y(arr[i])); } g.stroke(); };
  line(X.e20, "#4f8cff"); line(X.e50, "#f5b942");
}

/* ============ analyse IA ============ */
function analyse(rows) {
  const X = indic(rows), i = rows.length - 1, last = X.c[i];
  const [score, why] = scoreAt(i, X);
  let sup = Infinity, res = -Infinity; for (let j = i - 50; j <= i; j++) { sup = Math.min(sup, X.l[j]); res = Math.max(res, X.h[j]); }
  const trend = X.e20[i] > X.e50[i] && last > X.e50[i] ? "haussière" : X.e20[i] < X.e50[i] && last < X.e50[i] ? "baissière" : "neutre";
  const verdict = score >= 3 ? "ACHAT" : score <= -2 ? "ÉVITER" : "ATTENDRE";
  const risk = 1.5 * X.a[i];
  return { X, last, score, why, sup, res, trend, verdict, rsi: X.r[i], atrPct: X.a[i] / last * 100, mh: X.mh[i],
    e20: X.e20[i], e50: X.e50[i], e200: X.e200[i], plan: { entry: last, stop: last - risk, target: last + 2 * risk, risk } };
}
function equity() { return S.pf.cash + S.pf.pos.reduce((a, p) => a + p.qty * (priceOf(p.s) ?? p.entry), 0); }
function openPaper(sym, entry, stop, target, riskPct) {
  const eq = equity(), rpu = entry - stop; if (!(rpu > 0)) return toast("Stop invalide");
  let qty = (eq * riskPct / 100) / (rpu + entry * FEE * 2);
  qty = Math.min(qty, eq * 0.25 / entry, S.pf.cash * 0.98 / (entry * (1 + FEE)));
  if (qty * entry < 10) return toast("Cash insuffisant pour cet ordre");
  if (S.pf.pos.length >= 5) return toast("Maximum 5 positions ouvertes");
  S.pf.cash -= qty * entry * (1 + FEE);
  S.pf.pos.push({ id: Date.now(), s: sym, qty, entry, stop, target, t: Date.now(), maxLoss: qty * (rpu + entry * FEE * 2) });
  savePF(); toast(`Position papier ouverte : ${short(sym)}, perte max ${usd(S.pf.pos[S.pf.pos.length - 1].maxLoss)}`);
}
async function askClaude(sym, tf, a) {
  const snap = { paire: sym, periode: tf, prix: a.last, ema20: a.e20, ema50: a.e50, ema200: a.e200, rsi: a.rsi, macd_hist: a.mh, atr_pct: a.atrPct, support: a.sup, resistance: a.res, score_regles: a.score };
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": S.key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({
      model: "claude-sonnet-5-5", max_tokens: 700,
      system: "Tu es un analyste crypto prudent et pédagogue. Réponds en français, en 6 à 8 lignes : tendance, niveaux clés, scénario haussier, scénario baissier, risque principal, et un plan avec stop obligatoire. Aucune promesse de gain.",
      messages: [{ role: "user", content: "Analyse ces données (dernière bougie clôturée) : " + JSON.stringify(snap) }]
    })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error && j.error.message ? j.error.message : "Erreur " + r.status);
  return j.content.filter(b => b.type === "text").map(b => b.text).join("");
}
async function viewAnalysis(el, sym) {
  if (!S.tickers.length) { try { await getTickers(); } catch (e) { S.tickers = store.get("tickCache", []); } }
  sym = sym || "BTCUSDT";
  const opts = [...new Set([sym, ...S.tickers.map(t => t.s)])];
  el.innerHTML = `<h2>Analyse IA</h2>
    <div class="frm"><div><label for="as">Crypto</label><select class="inp" id="as">${opts.map(o => `<option ${o === sym ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></div>
    <div><label for="at">Période</label><select class="inp" id="at">${["15m", "1h", "4h", "1d"].map(t => `<option ${t === S.tf ? "selected" : ""}>${t}</option>`).join("")}</select></div></div>
    <div id="ab"><div class="skel" style="height:240px"></div></div>`;
  $("#as").onchange = e => location.hash = "#/analysis/" + e.target.value;
  $("#at").onchange = e => { S.tf = e.target.value; store.set("tf", S.tf); viewAnalysis(el, sym); };
  let rows; try { rows = await getKlines(sym, S.tf); } catch (e) { $("#ab").innerHTML = '<div class="err">Impossible de charger ' + esc(sym) + '.</div>'; return; }
  if (rows.length < 210) { $("#ab").innerHTML = '<div class="err">Pas assez d\'historique pour cette paire.</div>'; return; }
  const a = analyse(rows), vc = a.verdict === "ACHAT" ? "up" : a.verdict === "ÉVITER" ? "down" : "";
  const p = a.plan;
  $("#ab").innerHTML = `<canvas id="cv" aria-label="Graphique en chandeliers"></canvas>
    <p class="sub" style="margin-top:6px"><span style="color:#4f8cff">━</span> EMA20 &nbsp;<span style="color:#f5b942">━</span> EMA50</p>
    <div class="card"><div class="meta">Verdict des règles · ${esc(S.tf)}</div><div class="verdict ${vc}">${a.verdict}</div>
      <div class="meta">Tendance ${a.trend} · score ${a.score} · ${esc(a.why.join(", "))}</div>
      <div class="grid"><div class="cell"><span>Prix</span><b>${fmt(a.last)}</b></div><div class="cell"><span>RSI 14</span><b>${a.rsi.toFixed(0)}</b></div><div class="cell"><span>Volatilité (ATR)</span><b>${a.atrPct.toFixed(2)}%</b></div>
      <div class="cell"><span>Support (50 b.)</span><b>${fmt(a.sup)}</b></div><div class="cell"><span>Résistance</span><b>${fmt(a.res)}</b></div><div class="cell"><span>EMA200</span><b>${fmt(a.e200)}</b></div></div>
      <div class="meta">Plan de trade (long) avec stop 1,5 ATR et cible 2R</div>
      <div class="grid"><div class="cell"><span>Entrée</span><b>${fmt(p.entry)}</b></div><div class="cell s"><span>Stop</span><b>${fmt(p.stop)}</b></div><div class="cell t"><span>Cible</span><b>${fmt(p.target)}</b></div></div>
      <div class="frm"><div><label for="rk">Risque max par trade (%)</label><input class="inp" id="rk" type="number" min="0.1" max="3" step="0.1" value="1"></div>
      <div style="align-self:end"><button class="hbtn pri" id="op" style="width:100%">Ouvrir en papier</button></div></div></div>
    <div class="card"><div class="top"><b>Avis de Claude</b><button class="hbtn" id="cl">Demander</button></div>
      <p class="sub" style="margin-top:6px">${S.key ? "Utilise ta clé API enregistrée sur cet appareil." : 'Ajoute ta clé API dans <a href="#/more" style="color:var(--acc)">Plus > Réglages</a> pour activer.'}</p><div class="ai" id="ao"></div></div>`;
  drawChart($("#cv"), rows, a.X);
  $("#op").onclick = () => { const rk = Math.min(3, Math.max(0.1, +$("#rk").value || 1)); const live = priceOf(sym) ?? p.entry, d = live - p.entry; openPaper(sym, live, p.stop + d, p.target + d, rk); };
  $("#cl").onclick = async () => {
    if (!S.key) { toast("Ajoute d'abord ta clé API dans Plus > Réglages"); return; }
    const b = $("#cl"); b.disabled = true; b.textContent = "Analyse…"; $("#ao").textContent = "";
    try { $("#ao").textContent = await askClaude(sym, S.tf, a); } catch (e) { $("#ao").innerHTML = '<span class="down">' + esc(e.message) + "</span>"; }
    b.disabled = false; b.textContent = "Redemander";
  };
}

/* ============ portefeuille papier ============ */
function checkPositions() {
  let changed = false;
  for (const p of [...S.pf.pos]) {
    const px = priceOf(p.s); if (px == null) continue;
    if (px <= p.stop) { closePos(p, px, "stop"); changed = true; }
    else if (px >= p.target) { closePos(p, px, "cible"); changed = true; }
  }
  return changed;
}
function closePos(p, px, why) {
  const proceeds = p.qty * px, fee = proceeds * FEE, pnl = proceeds - fee - p.qty * p.entry * (1 + FEE);
  S.pf.cash += proceeds - fee; S.pf.pos = S.pf.pos.filter(x => x.id !== p.id);
  S.pf.hist.unshift({ s: p.s, entry: p.entry, exit: px, pnl, why, t: Date.now(), maxLoss: p.maxLoss });
  S.pf.hist = S.pf.hist.slice(0, 100); savePF();
  toast(`${short(p.s)} fermée (${why}) : ${usd(pnl)}`);
}
async function viewPortfolio(el) {
  try { await getTickers(); } catch (e) { if (!S.tickers.length) S.tickers = store.get("tickCache", []); }
  checkPositions();
  const eq = equity(), tot = eq - S.pf.start, wins = S.pf.hist.filter(h => h.pnl > 0).length;
  el.innerHTML = `<h2>Portefeuille d'entraînement</h2><p class="sub">Argent fictif. Chaque ordre a un stop et une perte maximale.</p>
    <div class="stats"><div class="stat"><b>${usd(eq)}</b><span>Équité</span></div><div class="stat"><b class="${tot >= 0 ? "up" : "down"}">${usd(tot)}</b><span>Résultat</span></div><div class="stat"><b>${usd(S.pf.cash)}</b><span>Cash</span></div><div class="stat"><b>${S.pf.hist.length ? Math.round(wins / S.pf.hist.length * 100) + "%" : "–"}</b><span>Réussite</span></div></div>
    <h2>Positions ouvertes</h2><div class="list">${S.pf.pos.length ? S.pf.pos.map(p => {
      const px = priceOf(p.s) ?? p.entry, pnl = p.qty * px - p.qty * p.entry * (1 + FEE) - p.qty * px * FEE;
      return `<div class="card" style="margin:0"><div class="top"><div class="pair">${esc(short(p.s))}<small>LONG</small></div><b class="${pnl >= 0 ? "up" : "down"}">${usd(pnl)}</b></div>
      <div class="grid"><div class="cell"><span>Entrée</span><b>${fmt(p.entry)}</b></div><div class="cell s"><span>Stop</span><b>${fmt(p.stop)}</b></div><div class="cell t"><span>Cible</span><b>${fmt(p.target)}</b></div></div>
      <div class="top"><span class="meta">Prix ${fmt(px)} · perte max ${usd(p.maxLoss)}</span><button class="hbtn dan" data-close="${p.id}">Fermer</button></div></div>`;
    }).join("") : '<div class="empty">Aucune position. Ouvre-en une depuis l\'écran Analyse IA.</div>'}</div>
    <h2>Historique</h2><div class="list">${S.pf.hist.length ? S.pf.hist.slice(0, 20).map(h => `<div class="mk" style="cursor:default"><div class="nm"><b>${esc(short(h.s))}</b><small>${esc(h.why)} · il y a ${ago(h.t)}</small></div><b class="${h.pnl >= 0 ? "up" : "down"}">${usd(h.pnl)}</b></div>`).join("") : '<div class="empty">Pas encore de trade fermé.</div>'}</div>
    <p style="margin-top:14px"><button class="hbtn dan" id="rs">Réinitialiser à 10 000 $</button></p>`;
  el.onclick = e => {
    const c = e.target.closest("[data-close]");
    if (c) { const p = S.pf.pos.find(x => x.id === +c.dataset.close); if (p) { closePos(p, priceOf(p.s) ?? p.entry, "manuel"); viewPortfolio(el); } }
    if (e.target.id === "rs" && confirm("Effacer le portefeuille d'entraînement ?")) { S.pf = { cash: 10000, start: 10000, pos: [], hist: [] }; savePF(); viewPortfolio(el); }
  };
}

/* ============ plus : alertes, actualités, réglages ============ */
async function viewMore(el) {
  if (!S.tickers.length) { try { await getTickers(); } catch (e) { S.tickers = store.get("tickCache", []); } }
  const names = S.tickers.map(t => t.s);
  el.innerHTML = `<h2>Alertes de prix</h2>
    <div class="card"><div class="frm"><div><label for="al-s">Crypto</label><select class="inp" id="al-s">${names.map(n => `<option>${esc(n)}</option>`).join("")}</select></div>
    <div><label for="al-d">Condition</label><select class="inp" id="al-d"><option value="above">Passe au-dessus de</option><option value="below">Passe en dessous de</option></select></div>
    <div class="full"><label for="al-p">Prix (USDT)</label><input class="inp" id="al-p" type="number" step="any" min="0"></div>
    <div class="full"><button class="hbtn pri" id="al-add" style="width:100%">Créer l'alerte</button></div></div>
    <p class="sub">Les alertes sont vérifiées quand l'application est ouverte.</p>
    <div class="list" id="al-l"></div></div>
    <h2>Actualités</h2><div class="list news" id="nw"><div class="skel"></div></div>
    <h2>Réglages</h2>
    <div class="card"><label for="ky">Clé API Anthropic (pour l'avis de Claude)</label><input class="inp" id="ky" type="password" autocomplete="off" placeholder="sk-ant-…" value="${esc(S.key)}">
    <p class="sub" style="margin-top:8px">La clé reste sur cet appareil (stockage du navigateur) et n'est envoyée qu'à Anthropic. N'utilise jamais une clé à fort plafond sur un appareil partagé.</p>
    <div class="top"><button class="hbtn pri" id="ky-s">Enregistrer</button><button class="hbtn" id="ky-d">Effacer</button></div></div>`;
  const drawAl = () => {
    $("#al-l").innerHTML = S.alerts.length ? S.alerts.map((a, i) => `<div class="mk" style="cursor:default"><div class="nm"><b>${esc(short(a.s))}</b><small>${a.d === "above" ? "au-dessus de" : "en dessous de"} ${fmt(a.p)}${a.done ? " · déclenchée" : ""}</small></div><button class="hbtn dan" data-del="${i}">Suppr.</button></div>`).join("") : '<div class="empty">Aucune alerte.</div>';
  };
  drawAl();
  $("#al-add").onclick = async () => {
    const p = +$("#al-p").value; if (!(p > 0)) return toast("Entre un prix valide");
    if ("Notification" in window && Notification.permission === "default") { try { await Notification.requestPermission(); } catch (e) {} }
    S.alerts.push({ s: $("#al-s").value, d: $("#al-d").value, p, done: false }); store.set("alerts", S.alerts); drawAl(); toast("Alerte créée");
  };
  $("#al-l").onclick = e => { const b = e.target.closest("[data-del]"); if (b) { S.alerts.splice(+b.dataset.del, 1); store.set("alerts", S.alerts); drawAl(); } };
  $("#ky-s").onclick = () => { S.key = $("#ky").value.trim(); store.set("akey", S.key); toast("Clé enregistrée"); };
  $("#ky-d").onclick = () => { S.key = ""; store.set("akey", ""); $("#ky").value = ""; toast("Clé effacée"); };
  try {
    const r = await fetch("https://min-api.cryptocompare.com/data/v2/news/?lang=EN"); const j = await r.json();
    const items = (j.Data || []).slice(0, 12);
    $("#nw").innerHTML = items.length ? items.map(n => `<div class="card" style="margin:0"><a href="${/^https?:\/\//.test(n.url) ? esc(n.url) : "#"}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a><div class="meta">${esc(n.source_info && n.source_info.name || "")} · il y a ${ago(n.published_on * 1000)}</div></div>`).join("") : '<div class="empty">Pas d\'actualités.</div>';
  } catch (e) { if ($("#nw")) $("#nw").innerHTML = '<div class="empty">Actualités indisponibles pour le moment.</div>'; }
}
function checkAlerts() {
  let ch = false;
  for (const a of S.alerts) {
    if (a.done) continue; const px = priceOf(a.s); if (px == null) continue;
    if ((a.d === "above" && px >= a.p) || (a.d === "below" && px <= a.p)) {
      a.done = true; ch = true; const msg = `${short(a.s)} ${a.d === "above" ? "a dépassé" : "est passé sous"} ${fmt(a.p)} (prix ${fmt(px)})`;
      toast("Alerte : " + msg);
      try { if ("Notification" in window && Notification.permission === "granted") new Notification("Alerte prix", { body: msg, icon: "icon-192.png" }); } catch (e) {}
    }
  }
  if (ch) store.set("alerts", S.alerts);
}
function afterPrices() { checkAlerts(); checkPositions(); }

/* ============ routeur ============ */
async function route() {
  const [, tab = "markets", arg] = (location.hash || "#/markets").split("/");
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("on", a.dataset.t === tab));
  const el = $("#view"); el.onclick = null; window.scrollTo(0, 0);
  const v = { markets: viewMarkets, signals: viewSignals, analysis: x => viewAnalysis(x, arg && decodeURIComponent(arg)), portfolio: viewPortfolio, more: viewMore }[tab] || viewMarkets;
  try { await v(el); } catch (e) { el.innerHTML = '<div class="err">Une erreur est survenue : ' + esc(e.message) + "</div>"; }
}
addEventListener("hashchange", route);
setInterval(() => { if (document.visibilityState === "visible" && S.alerts.some(a => !a.done) || S.pf.pos.length) getTickers(true).catch(() => {}); }, 30000);

/* thème + installation */
$("#theme").onclick = () => {
  const cur = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  const nx = cur === "dark" ? "light" : "dark"; document.documentElement.dataset.theme = nx; store.set("theme", nx); route();
};
const th = store.get("theme", null); if (th) document.documentElement.dataset.theme = th;
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
const ib = $("#install");
if (!standalone && !store.get("hideInstall", false) && /iphone|ipad|ipod/i.test(navigator.userAgent)) {
  ib.style.display = "block"; ib.innerHTML = 'Pour installer sur iPhone : touche <b>Partager</b> puis <b>Sur l\'écran d\'accueil</b>. <button class="hbtn" id="ix">OK</button>';
  $("#ix").onclick = () => { ib.style.display = "none"; store.set("hideInstall", true); };
}
let deferred = null;
addEventListener("beforeinstallprompt", e => {
  e.preventDefault(); deferred = e; if (standalone || store.get("hideInstall", false)) return;
  ib.style.display = "block"; ib.innerHTML = 'Installer l\'application. <button class="hbtn pri" id="ig">Installer</button> <button class="hbtn" id="ix">Plus tard</button>';
  $("#ig").onclick = async () => { deferred.prompt(); await deferred.userChoice; ib.style.display = "none"; };
  $("#ix").onclick = () => { ib.style.display = "none"; store.set("hideInstall", true); };
});
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
route();
