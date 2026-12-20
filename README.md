# Bot de paper trading crypto : Claude + TradingView

Simulation uniquement : aucun argent réel, aucune clé de courtier.

## Installation
```
pip install -r requirements.txt
export ANTHROPIC_API_KEY="sk-ant-..."   # optionnel : sans clé, le bot tourne avec les règles + TradingView
```

## Utilisation
| Commande | Effet |
|---|---|
| `python bot.py --demo` | Test hors ligne sur données synthétiques |
| `python bot.py --backtest` | Rejoue ~1000 bougies réelles Binance (règles seules) |
| `python bot.py --once` | Un seul passage live en paper trading |
| `python bot.py` | Boucle live (toutes les 5 min) |

## Fonctionnement
1. **Sélection** : le screener TradingView liste les cryptos Binance/USDT liquides, Claude en choisit 5 (repli : classement par règles).
2. **Signal** : score technique (EMA, MACD, RSI, cassure) + recommandation TradingView + actualités RSS + avis de Claude (BUY/HOLD/AVOID, confiance).
3. **Risque (dernier mot)** : stop ATR obligatoire, perte max 1 % du capital par trade, 3 % par jour, 3 positions max, 25 % max par position. Claude ne peut jamais outrepasser ces limites.
4. **Journal** : `trades.csv` et `state.json`.

Tous les réglages sont dans `config.json`.

## Important
- Aucun bot ne garantit un profit. Le résultat de `--demo` vient de données inventées et ne prouve rien.
- Valide avec `--backtest`, puis plusieurs semaines de paper trading, avant toute réflexion sur de l'argent réel.
- Les bibliothèques TradingView sont non officielles et peuvent cesser de fonctionner ; le bot a un repli.
