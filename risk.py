"""Gestionnaire de risque : stop obligatoire, taille selon la perte max, limites journalières."""


def rule_score(snap: dict) -> tuple[int, list[str]]:
    """Score technique (long uniquement). Positif = haussier."""
    s, why = 0, []
    if snap["ema20"] > snap["ema50"]:
        s += 1; why.append("EMA20>EMA50")
    else:
        s -= 1; why.append("EMA20<EMA50")
    if snap["close"] > snap["ema50"]:
        s += 1; why.append("prix>EMA50")
    else:
        s -= 1; why.append("prix<EMA50")
    if snap["macd_hist"] > 0 and snap["macd_hist"] > snap["macd_hist_prev"]:
        s += 1; why.append("MACD haussier")
    elif snap["macd_hist"] < 0:
        s -= 1; why.append("MACD baissier")
    if snap["close"] > snap["high20_prev"]:
        s += 1; why.append("cassure plus haut 20")
    if snap["rsi"] > 75:
        s -= 1; why.append("RSI surachat")
    elif snap["rsi"] < 35:
        s += 1; why.append("RSI survente")
    return s, why


def size_position(equity: float, cash: float, entry: float, atr: float, cfg: dict):
    """Retourne (ordre, None) ou (None, raison du refus)."""
    stop = entry - cfg["atr_stop_mult"] * atr
    if stop <= 0 or stop >= entry:
        return None, "stop invalide"
    risk_per_unit = entry - stop
    fee = cfg["fee_pct"] / 100
    # perte max = écart au stop + frais d'entrée et de sortie
    loss_per_unit = risk_per_unit + entry * fee + stop * fee
    qty = (equity * cfg["max_loss_per_trade_pct"] / 100) / loss_per_unit
    qty = min(qty, equity * cfg["max_position_pct"] / 100 / entry)
    qty = min(qty, cash * 0.98 / (entry * (1 + fee)))
    if qty * entry < cfg["min_order_usd"]:
        return None, "ordre trop petit (cash ou risque insuffisant)"
    return {
        "qty": qty,
        "stop": stop,
        "target": entry + cfg["reward_risk"] * risk_per_unit,
        "max_loss": qty * loss_per_unit,
    }, None


def entries_allowed(broker, prices: dict, cfg: dict) -> tuple[bool, str]:
    if len(broker.s["positions"]) >= cfg["max_open_positions"]:
        return False, "max positions ouvertes"
    if broker.daily_pnl_pct(prices) <= -cfg["max_daily_loss_pct"]:
        return False, "limite de perte journalière atteinte"
    return True, ""
