"""Intégration TradingView (bibliothèques non officielles, avec repli propre).

- tradingview-screener : filtre les cryptos (volume, variation, RSI, recommandation).
- tradingview-ta       : résumé technique TradingView (STRONG_BUY ... STRONG_SELL).
"""

VOTES = {"STRONG_BUY": 2, "BUY": 1, "NEUTRAL": 0, "SELL": -1, "STRONG_SELL": -2}
LEVERAGED = ("UPUSDT", "DOWNUSDT", "BULLUSDT", "BEARUSDT")


def screen_crypto(cfg: dict) -> list[dict]:
    """Retourne les candidats Binance/USDT les plus liquides, ou [] si indisponible."""
    try:
        from tradingview_screener import Column, Query

        _, df = (
            Query()
            .set_markets("crypto")
            .select("name", "close", "volume", "change", "RSI", "Recommend.All")
            .where(Column("exchange") == "BINANCE")
            .order_by("volume", ascending=False)
            .limit(300)
            .get_scanner_data()
        )
    except Exception as e:
        print(f"[tradingview] screener indisponible : {e}")
        return []

    out = []
    for _, r in df.iterrows():
        name = str(r["name"])
        if not name.endswith("USDT") or name.endswith(LEVERAGED):
            continue
        qv = float(r["close"]) * float(r["volume"])
        if qv < cfg["min_quote_volume"]:
            continue
        out.append(
            {
                "symbol": name,
                "close": float(r["close"]),
                "quote_volume": qv,
                "change_pct": float(r["change"]),
                "rsi": float(r["RSI"]) if r["RSI"] == r["RSI"] else 50.0,
                "tv_rec": float(r["Recommend.All"]) if r["Recommend.All"] == r["Recommend.All"] else 0.0,
            }
        )
    out.sort(key=lambda x: x["quote_volume"], reverse=True)
    return out[: cfg["universe_size"]]


def tv_summary(symbol: str, interval: str) -> dict | None:
    """Recommandation TradingView pour un symbole, ou None."""
    try:
        from tradingview_ta import Interval, TA_Handler

        iv = {
            "1m": Interval.INTERVAL_1_MINUTE,
            "5m": Interval.INTERVAL_5_MINUTES,
            "15m": Interval.INTERVAL_15_MINUTES,
            "1h": Interval.INTERVAL_1_HOUR,
            "4h": Interval.INTERVAL_4_HOURS,
            "1d": Interval.INTERVAL_1_DAY,
        }[interval]
        s = TA_Handler(symbol=symbol, screener="crypto", exchange="BINANCE", interval=iv).get_analysis().summary
        return {"recommendation": s["RECOMMENDATION"], "buy": s["BUY"], "sell": s["SELL"], "neutral": s["NEUTRAL"]}
    except Exception as e:
        print(f"[tradingview] analyse {symbol} indisponible : {e}")
        return None


def tv_vote(summary: dict | None) -> int:
    return VOTES.get(summary["recommendation"], 0) if summary else 0


def heuristic_rank(cands: list[dict], n: int) -> list[dict]:
    """Repli sans IA : momentum + recommandation TV + liquidité, en évitant le surachat."""
    def score(c):
        s = c["tv_rec"] * 2 + max(min(c["change_pct"], 8), -8) / 8
        if c["rsi"] > 78:
            s -= 1.5
        return s

    ranked = sorted(cands, key=score, reverse=True)
    return [{"symbol": c["symbol"], "reason": "classement heuristique (momentum + TradingView)"} for c in ranked[:n]]
