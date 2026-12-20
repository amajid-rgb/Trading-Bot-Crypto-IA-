"""Indicateurs techniques (pandas/numpy uniquement)."""
import numpy as np
import pandas as pd


def ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False).mean()


def rsi(close: pd.Series, n: int = 14) -> pd.Series:
    d = close.diff()
    up = d.clip(lower=0)
    dn = -d.clip(upper=0)
    ru = up.ewm(alpha=1 / n, adjust=False).mean()
    rd = dn.ewm(alpha=1 / n, adjust=False).mean()
    rs = ru / rd.replace(0, np.nan)
    return (100 - 100 / (1 + rs)).fillna(50)


def atr(df: pd.DataFrame, n: int = 14) -> pd.Series:
    pc = df["close"].shift()
    tr = pd.concat(
        [df["high"] - df["low"], (df["high"] - pc).abs(), (df["low"] - pc).abs()],
        axis=1,
    ).max(axis=1)
    return tr.ewm(alpha=1 / n, adjust=False).mean()


def macd_hist(close: pd.Series) -> pd.Series:
    m = ema(close, 12) - ema(close, 26)
    return m - ema(m, 9)


def snapshot(df: pd.DataFrame) -> dict:
    """Valeurs de la dernière bougie CLÔTURÉE."""
    c = df["close"]
    mh = macd_hist(c)
    vol_avg = df["volume"].rolling(20).mean().iloc[-1]
    return {
        "close": float(c.iloc[-1]),
        "ema20": float(ema(c, 20).iloc[-1]),
        "ema50": float(ema(c, 50).iloc[-1]),
        "rsi": float(rsi(c).iloc[-1]),
        "macd_hist": float(mh.iloc[-1]),
        "macd_hist_prev": float(mh.iloc[-2]),
        "atr": float(atr(df).iloc[-1]),
        "high20_prev": float(df["high"].iloc[-21:-1].max()),
        "vol_ratio": float(df["volume"].iloc[-1] / vol_avg) if vol_avg else 1.0,
    }
