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

---

## Application mobile et web (PWA)

Le dossier `docs/` contient une application de signaux installable sur **Android, iPhone et web** (une seule base de code).
Elle lit les prix publics de Binance, applique les mêmes règles que le bot, et affiche pour chaque signal l'entrée, le stop, la cible (2R), la confiance et le statut (actif, cible atteinte, stop touché).

**Mettre en ligne (gratuit)** : GitHub, onglet *Settings > Pages > Build and deployment* : Source `Deploy from a branch`, Branch `main`, dossier `/docs`, puis Save.
Le site sera à `https://TON-USER.github.io/Trading-Bot-Crypto-IA-/`.

**Installer sur le téléphone**
- Android (Chrome) : ouvre le lien, bouton *Installer* ou menu > *Installer l'application*.
- iPhone (Safari) : ouvre le lien, *Partager* > *Sur l'écran d'accueil*.

Pour tester en local : `cd docs && python -m http.server 8000`, puis ouvre http://localhost:8000.
