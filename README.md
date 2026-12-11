# Egypt & Global Gold Terminal

A single-page financial dashboard tracking **Global Gold (`XAU/USD`)**, **Official `USD/EGP`**, and **live scraped Egyptian gold dealers & certified bullion bars** — hosted free on **GitHub Pages** and updated automatically twice daily via **GitHub Actions**.

## Features
- **Live Egyptian Dealers & Benchmarks (7 Sources):** Scrapes `Golden Circle (GCT)`, `Gold Bullion Egypt`, `Gold Era Egypt`, `iSagha`, `Gold Price Live`, `Gold Price Today EG`, and `Dahab Masr` (both raw spot karat rates and live retail certified bars/coins).
- **1-Year Real Historical Trends (EGP & USD):** 365 days of Global Gold (`XAU/USD`, OHLC candles) & Official `USD/EGP`, overlaid with real daily archived El-Sagha local prices.
- **Egypt-Specific Decision Metrics:**
  - **Implied El-Sagha Dollar (`دولار الصاغة`)** vs. Official `USD/EGP`
  - **Local Egypt Premium (`%` & `EGP/g`)** + Entry Temperature Gauge (`Fair <1.5%`, `Normal 1.5–4%`, `Heated >4%`)
  - **FX vs. Commodity Return Attribution (`1M / 3M / 6M / 1Y`)**
  - **Technicals:** `SMA-30 / 90 / 200`, `RSI-14`, `52-Week Range`, `Drawdown`, and `30-Day Volatility`
  - **Certified Bullion Bars Comparison:** Live checkout prices and implied workmanship (`Masna'eya`) per gram across BTC (`Golden Circle`), El-Galla (`Dahab Masr`), and `Gold Era`
  - **Interactive Physical Bar & Break-Even Calculator:** Supports weight mode or EGP budget mode, 14% VAT on workmanship, and sealed vs. unsealed break-even prices.

## Git-Backed Storage Architecture
No external database required — GitHub Actions appends today's snapshot (`YYYY-MM-DD`) twice daily (`10:00 AM` & `6:00 PM` Cairo) into version-controlled files:
- `data/history_global.json` — 365+ days of Global Gold & Official `USD/EGP`
- `data/history_egypt_daily.json` — Daily archived multi-store Egyptian El-Sagha closes
- `data/history_products.json` — Daily archived certified bullion bar & coin checkout prices
- `data/exports/*.csv` — Auto-generated CSV exports for Excel / spreadsheet analysis
- `docs/data/dashboard.json` — Pre-computed frontend payload served by GitHub Pages

## Local Run
Pure Python 3 standard library — zero external dependencies:
```bash
python3 scraper/run_pipeline.py
python3 -m unittest discover -s tests -v
python3 -m http.server --directory docs 8080
```
