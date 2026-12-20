"""Données de marché (API publique Binance) et actualités (flux RSS)."""
import re
import xml.etree.ElementTree as ET

import pandas as pd
import requests

KLINES = "https://api.binance.com/api/v3/klines"


def fetch_candles(symbol: str, interval: str, limit: int = 250) -> pd.DataFrame:
    r = requests.get(
        KLINES, params={"symbol": symbol, "interval": interval, "limit": limit}, timeout=15
    )
    r.raise_for_status()
    rows = r.json()
    df = pd.DataFrame(
        rows,
        columns=["t", "open", "high", "low", "close", "volume", "ct", "qv", "n", "tb", "tq", "i"],
    )
    for col in ["open", "high", "low", "close", "volume"]:
        df[col] = df[col].astype(float)
    df.index = pd.to_datetime(df["t"], unit="ms")
    df = df[["open", "high", "low", "close", "volume"]]
    # la dernière bougie est encore ouverte : on ne signale que sur bougies clôturées
    return df.iloc[:-1]


def fetch_headlines(feeds: list[str], max_items: int = 40) -> list[str]:
    titles: list[str] = []
    for url in feeds:
        try:
            r = requests.get(url, timeout=15, headers={"User-Agent": "paper-bot/1.0"})
            r.raise_for_status()
            root = ET.fromstring(r.content)
            for item in root.iter("item"):
                t = item.findtext("title")
                if t:
                    titles.append(re.sub(r"\s+", " ", t).strip())
        except Exception as e:  # un flux en panne ne doit pas arrêter le bot
            print(f"[news] flux ignoré ({url}): {e}")
    return titles[:max_items]


COIN_NAMES = {
    "BTC": ["bitcoin", "btc"],
    "ETH": ["ethereum", "ether ", "eth"],
    "SOL": ["solana", "sol "],
    "BNB": ["bnb", "binance coin"],
    "XRP": ["xrp", "ripple"],
    "ADA": ["cardano", "ada "],
    "DOGE": ["dogecoin", "doge"],
    "AVAX": ["avalanche", "avax"],
    "LINK": ["chainlink", "link "],
}

POS = ["surge", "rally", "approve", "adoption", "record", "gain", "bull", "partnership", "upgrade", "inflow"]
NEG = ["hack", "exploit", "ban", "lawsuit", "crash", "plunge", "sues", "bankrupt", "liquidat", "outflow", "fraud", "delist"]


def headlines_for(symbol: str, headlines: list[str]) -> list[str]:
    base = symbol.replace("USDT", "")
    keys = COIN_NAMES.get(base, [base.lower() + " "])
    return [h for h in headlines if any(k in (h.lower() + " ") for k in keys)]


def keyword_sentiment(headlines: list[str]) -> int:
    """Vote -1 / 0 / +1 basé sur des mots-clés (repli si Claude n'est pas utilisé)."""
    pos = sum(any(w in h.lower() for w in POS) for h in headlines)
    neg = sum(any(w in h.lower() for w in NEG) for h in headlines)
    net = pos - neg
    return 1 if net >= 2 else -1 if net <= -1 else 0
