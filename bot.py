"""Bot de paper trading crypto : règles + TradingView + Claude, risque strict.

Modes :
  python bot.py                 boucle live en paper trading (aucun argent réel)
  python bot.py --once          un seul passage
  python bot.py --backtest      rejoue l'historique réel Binance (règles seules) et mesure la rentabilité
  python bot.py --demo          rejoue des données synthétiques (test hors ligne)
"""
import argparse
import json
import os
import time
from datetime import datetime, timezone

import numpy as np
import pandas as pd

import data_feed
import indicators
import risk
import tv
from ai_analyst import Analyst
from paper_broker import PaperBroker


def process(sym: str, df: pd.DataFrame, ctx: dict):
    cfg, b = ctx["cfg"], ctx["broker"]
    if len(df) < 60:
        return
    snap = indicators.snapshot(df)
    ts = str(df.index[-1])
    ctx["prices"][sym] = snap["close"]
    b.roll_day(ts[:10], ctx["prices"])

    # 1) gestion d'une position ouverte
    if sym in b.s["positions"]:
        if b.check_exits(sym, df):
            return
        score, _ = risk.rule_score(snap)
        if score <= cfg["exit_score"]:
            b.close(sym, snap["close"], f"sortie signal (score {score})", ts)
        return

    # 2) nouvelle entrée ?
    ok, _ = risk.entries_allowed(b, ctx["prices"], cfg)
    if not ok:
        return
    score, reasons = risk.rule_score(snap)
    note = ", ".join(reasons)

    if not ctx["services"]:
        if score < cfg["min_score"]:
            return
    else:
        if score < cfg["min_score"] - 1:
            return
        summary = tv.tv_summary(sym, cfg["interval"]) if cfg["use_tradingview"] else None
        votes = tv.tv_vote(summary)
        heads = data_feed.headlines_for(sym, ctx["headlines"])
        news_vote = data_feed.keyword_sentiment(heads)
        analyst = ctx["analyst"]
        if analyst.enabled:
            ai = analyst.analyze(sym, snap, summary, heads, score)
            if ai is None:
                print(f"[{ts}] {sym}: réponse Claude indisponible -> pas d'entrée")
                return
            news_vote = int(ai.get("news_sentiment", news_vote) or 0)
            if ai.get("action") != "BUY" or float(ai.get("confidence", 0)) < cfg["min_ai_confidence"]:
                print(f"[{ts}] {sym}: Claude dit {ai.get('action')} ({ai.get('confidence')}) -> {ai.get('reason')}")
                return
            note += f" | Claude: {ai.get('reason')}"
        total = score + votes + news_vote
        print(f"[{ts}] {sym}: score règles={score} TV={votes} news={news_vote} total={total}")
        if total < cfg["min_score"]:
            return
        note += f" | TV={summary['recommendation'] if summary else 'n/a'}"

    equity = b.equity(ctx["prices"])
    order, why = risk.size_position(equity, b.s["cash"], snap["close"], snap["atr"], cfg)
    if order is None:
        print(f"[{ts}] {sym}: entrée refusée par le risque ({why})")
        return
    b.open(sym, snap["close"], order, ts, note)


# ---------------------------------------------------------------- relecture (backtest / démo)
def synthetic(seed: int, n: int = 1500) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    drift = np.repeat(rng.choice([-0.0004, 0.0, 0.0006], size=n // 150 + 1), 150)[:n]
    close = 100 * np.exp(np.cumsum(drift + rng.normal(0, 0.004, n)))
    open_ = np.concatenate([[100.0], close[:-1]])
    high = np.maximum(open_, close) * (1 + np.abs(rng.normal(0, 0.002, n)))
    low = np.minimum(open_, close) * (1 - np.abs(rng.normal(0, 0.002, n)))
    idx = pd.date_range("2026-01-01", periods=n, freq="15min")
    return pd.DataFrame(
        {"open": open_, "high": high, "low": low, "close": close, "volume": rng.uniform(100, 1000, n)}, index=idx
    )


def replay(data: dict, cfg: dict, tag: str):
    state, log = f"{tag}_state.json", f"{tag}_trades.csv"
    for p in (state, log):
        if os.path.exists(p):
            os.remove(p)
    broker = PaperBroker(cfg, state, log)
    ctx = {"cfg": cfg, "broker": broker, "prices": {}, "services": False}
    pos = {s: {t: i for i, t in enumerate(df.index)} for s, df in data.items()}
    timeline = sorted(set().union(*[set(df.index) for df in data.values()]))
    curve = []
    for ts in timeline:
        for sym, df in data.items():
            i = pos[sym].get(ts)
            if i is not None:
                process(sym, df.iloc[max(0, i - 249): i + 1], ctx)
        curve.append(broker.equity(ctx["prices"]))
    for sym in list(broker.s["positions"]):
        broker.close(sym, ctx["prices"][sym], "fin de test", str(timeline[-1]))
    report(broker, log, curve, data, cfg)


def report(broker, log, curve, data, cfg):
    start = cfg["starting_cash"]
    end = broker.s["cash"]
    eq = np.array(curve)
    dd = ((eq - np.maximum.accumulate(eq)) / np.maximum.accumulate(eq)).min() * 100
    bh = np.mean([(d["close"].iloc[-1] / d["close"].iloc[0] - 1) * 100 for d in data.values()])
    print("\n========== RÉSULTAT ==========")
    print(f"Capital : {start:.2f}$ -> {end:.2f}$  ({(end / start - 1) * 100:+.2f}%)")
    print(f"Buy & hold moyen des paires : {bh:+.2f}%")
    print(f"Drawdown max : {dd:.2f}%")
    if os.path.exists(log):
        t = pd.read_csv(log)
        wins, losses = t[t.pnl > 0].pnl.sum(), -t[t.pnl <= 0].pnl.sum()
        print(f"Trades : {len(t)} | gagnants : {(t.pnl > 0).mean() * 100:.0f}% | "
              f"profit factor : {wins / losses if losses else float('inf'):.2f}")
        worst = (t.pnl / t.planned_max_loss).min()
        print(f"Pire trade : {t.pnl.min():+.2f}$ ({worst:.2f}x la perte max prévue)")
    else:
        print("Aucun trade.")
    print("Attention : un passé favorable ne garantit rien pour le futur.")


# ---------------------------------------------------------------- live
def select_universe(cfg: dict, analyst: Analyst) -> list[str]:
    cands = tv.screen_crypto(cfg)
    if not cands:
        return list(cfg["symbols"])
    picks = analyst.select(cands, cfg["pick_count"]) if analyst.enabled else None
    if not picks:
        picks = tv.heuristic_rank(cands, cfg["pick_count"])
    print("[sélection] cryptos retenues :")
    for p in picks:
        print(f"   - {p['symbol']}: {p.get('reason', '')}")
    return [p["symbol"] for p in picks]


def live(cfg: dict, once: bool):
    broker, analyst = PaperBroker(cfg), Analyst(cfg)
    ctx = {"cfg": cfg, "broker": broker, "prices": {}, "services": True, "analyst": analyst, "headlines": []}
    universe, loop = list(cfg["symbols"]), 0
    while True:
        if cfg["auto_select"] and loop % cfg["reselect_every_loops"] == 0:
            universe = select_universe(cfg, analyst)
        ctx["headlines"] = data_feed.fetch_headlines(cfg["news_feeds"])
        for sym in dict.fromkeys(universe + list(broker.s["positions"])):
            try:
                process(sym, data_feed.fetch_candles(sym, cfg["interval"]), ctx)
            except Exception as e:
                print(f"[erreur] {sym}: {e}")
        eq = broker.equity(ctx["prices"])
        print(f"[{datetime.now(timezone.utc):%H:%M}] équité={eq:.2f}$ cash={broker.s['cash']:.2f}$ "
              f"positions={list(broker.s['positions'])} jour={broker.daily_pnl_pct(ctx['prices']):+.2f}%")
        if once:
            break
        loop += 1
        time.sleep(cfg["loop_seconds"])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--config", default="config.json")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--demo", action="store_true")
    ap.add_argument("--backtest", action="store_true")
    ap.add_argument("--bars", type=int, default=1000)
    a = ap.parse_args()
    with open(a.config) as f:
        cfg = json.load(f)
    if a.demo:
        replay({s: synthetic(i) for i, s in enumerate(cfg["symbols"])}, cfg, "demo")
    elif a.backtest:
        data = {s: data_feed.fetch_candles(s, cfg["interval"], min(a.bars, 1000)) for s in cfg["symbols"]}
        replay(data, cfg, "backtest")
    else:
        live(cfg, a.once)


if __name__ == "__main__":
    main()
