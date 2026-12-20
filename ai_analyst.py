"""Claude : sélection des cryptos et analyse des signaux.

Claude conseille, il ne décide jamais seul : le gestionnaire de risque garde la main.
Nécessite la variable d'environnement ANTHROPIC_API_KEY.
"""
import json
import os
import re


class Analyst:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.client = None
        if cfg.get("use_claude") and os.environ.get("ANTHROPIC_API_KEY"):
            try:
                import anthropic

                self.client = anthropic.Anthropic()
            except Exception as e:
                print(f"[claude] désactivé : {e}")
        elif cfg.get("use_claude"):
            print("[claude] ANTHROPIC_API_KEY absente -> mode règles uniquement")

    @property
    def enabled(self) -> bool:
        return self.client is not None

    def _ask_json(self, system: str, prompt: str) -> dict | None:
        try:
            msg = self.client.messages.create(
                model=self.cfg["claude_model"],
                max_tokens=700,
                system=system,
                messages=[{"role": "user", "content": prompt}],
            )
            text = "".join(b.text for b in msg.content if b.type == "text")
            m = re.search(r"\{.*\}", text, re.S)
            return json.loads(m.group(0)) if m else None
        except Exception as e:
            print(f"[claude] erreur : {e}")
            return None

    def select(self, cands: list[dict], n: int) -> list[dict] | None:
        system = (
            "Tu es un analyste crypto prudent. Tu choisis des paires pour du trading spot long uniquement. "
            "Réponds uniquement en JSON."
        )
        prompt = (
            f"Voici {len(cands)} paires Binance/USDT (volume 24h, variation %, RSI, recommandation TradingView "
            f"de -1 à +1).\n{json.dumps(cands, ensure_ascii=False)}\n\n"
            f"Choisis les {n} plus intéressantes pour un trade court terme : liquides, tendance saine, "
            "évite le surachat extrême (RSI>78) et les pumps parabolique. "
            'Format : {"picks":[{"symbol":"BTCUSDT","reason":"..."}]}'
        )
        res = self._ask_json(system, prompt)
        if not res or "picks" not in res:
            return None
        valid = {c["symbol"] for c in cands}
        return [p for p in res["picks"] if p.get("symbol") in valid][:n]

    def analyze(self, symbol: str, snap: dict, tv: dict | None, headlines: list[str], score: int) -> dict | None:
        system = (
            "Tu es un trader crypto discipliné. Tu évalues un setup LONG spot. Tu es sceptique par défaut : "
            "en cas de doute, réponds HOLD. Réponds uniquement en JSON."
        )
        prompt = (
            f"Paire : {symbol}\nIndicateurs (dernière bougie clôturée) : {json.dumps(snap)}\n"
            f"Résumé TradingView : {json.dumps(tv)}\nScore des règles : {score}\n"
            f"Titres d'actualité récents : {json.dumps(headlines[:8], ensure_ascii=False)}\n\n"
            'Format : {"action":"BUY|HOLD|AVOID","confidence":0-100,"news_sentiment":-1|0|1,'
            '"reason":"une phrase"}'
        )
        return self._ask_json(system, prompt)
