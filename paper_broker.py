"""Courtier simulé : aucun argent réel, aucune clé de courtier."""
import csv
import json
import os

import pandas as pd


class PaperBroker:
    def __init__(self, cfg: dict, path: str = "state.json", log_path: str = "trades.csv"):
        self.cfg, self.path, self.log_path = cfg, path, log_path
        self.s = {
            "cash": float(cfg["starting_cash"]),
            "positions": {},
            "day": None,
            "day_start_equity": float(cfg["starting_cash"]),
        }
        if os.path.exists(path):
            with open(path) as f:
                self.s = json.load(f)

    def save(self):
        with open(self.path, "w") as f:
            json.dump(self.s, f, indent=2)

    def equity(self, prices: dict) -> float:
        return self.s["cash"] + sum(
            p["qty"] * prices.get(sym, p["entry"]) for sym, p in self.s["positions"].items()
        )

    def roll_day(self, day: str, prices: dict):
        if self.s["day"] != day:
            self.s["day"] = day
            self.s["day_start_equity"] = self.equity(prices)

    def daily_pnl_pct(self, prices: dict) -> float:
        start = self.s["day_start_equity"]
        return (self.equity(prices) - start) / start * 100 if start else 0.0

    def _log(self, row: dict):
        new = not os.path.exists(self.log_path)
        with open(self.log_path, "a", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(row.keys()))
            if new:
                w.writeheader()
            w.writerow(row)

    def open(self, sym: str, price: float, order: dict, ts: str, note: str):
        qty, fee = order["qty"], order["qty"] * price * self.cfg["fee_pct"] / 100
        self.s["cash"] -= qty * price + fee
        self.s["positions"][sym] = {
            "qty": qty, "entry": price, "stop": order["stop"], "target": order["target"],
            "entry_fee": fee, "opened": ts, "max_loss": order["max_loss"],
        }
        print(f"[{ts}] ACHAT  {sym} qty={qty:.6f} @ {price:.4f} stop={order['stop']:.4f} "
              f"cible={order['target']:.4f} perte_max={order['max_loss']:.2f}$  ({note})")
        self.save()

    def close(self, sym: str, price: float, reason: str, ts: str):
        p = self.s["positions"].pop(sym)
        proceeds = p["qty"] * price
        fee = proceeds * self.cfg["fee_pct"] / 100
        self.s["cash"] += proceeds - fee
        pnl = proceeds - fee - p["qty"] * p["entry"] - p["entry_fee"]
        print(f"[{ts}] VENTE  {sym} @ {price:.4f} ({reason}) P&L={pnl:+.2f}$")
        self._log({
            "opened": p["opened"], "closed": ts, "symbol": sym, "qty": round(p["qty"], 8),
            "entry": p["entry"], "exit": price, "reason": reason, "pnl": round(pnl, 2),
            "planned_max_loss": round(p["max_loss"], 2),
        })
        self.save()

    def check_exits(self, sym: str, df: pd.DataFrame) -> bool:
        """Teste stop/cible sur les bougies postérieures à l'entrée. Stop prioritaire (prudence)."""
        p = self.s["positions"][sym]
        later = df[df.index > pd.Timestamp(p["opened"])]
        for ts, c in later.iterrows():
            if c["low"] <= p["stop"]:
                self.close(sym, p["stop"], "stop", str(ts))
                return True
            if c["high"] >= p["target"]:
                self.close(sym, p["target"], "cible", str(ts))
                return True
        return False
