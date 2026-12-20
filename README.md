# BTC Support & Resistance Bands + Volume Profile

A clean, glanceable Bitcoin dashboard that combines **Support/Resistance bands** with an integrated **Volume Profile**. Built with zero external dependencies, free live public exchange data, and ready to host free on **GitHub Pages**.

---

## 1. Open It on Your Computer (1 Click)

Double-click **`preview.bat`** inside this folder.
- A small black window will start the local preview server.
- Your web browser will automatically open **`http://localhost:8766`**.
- Close the black window whenever you are done.

*(If you ever have Python unavailable, you can also open the folder with VS Code Live Server or `npx serve .`.)*

---

## 2. How to Read the Dashboard at a Glance

- **Top Summary Strip (4 Cards):**
  1. **Where BTC Is Now:** Tells you in plain English if BTC is near a floor, near a ceiling, inside an active battleground, near the POC magnet, or inside a fast-moving thin-volume air pocket.
  2. **Nearest Support (Floor):** Green price zone below BTC, distance away, strength rating (`★ Strong` = 70+, `● Medium` = 48–69), and why it matters.
  3. **Nearest Resistance (Ceiling):** Red price zone above BTC, distance away, strength rating, and confluence drivers.
  4. **Volume Profile Key Levels:**
     - **POC (Gold dashed line):** Single price with the most trading volume — BTC often drifts back toward it like a magnet.
     - **VAH / VAL (Blue dashed lines):** Top and bottom edges of the range where **70%** of recent volume traded.
- **Interactive Chart:**
  - Scroll to **zoom**, drag left/right to **pan**, **double-click** (or press **Reset Zoom**) to reset.
  - Use the pill buttons above the chart to toggle **S/R Bands**, **Volume Profile**, **POC & Value Area**, **Low-Vol Gaps**, or **★ Strong Only**.
  - Switch timeframes (`1H`, **`4H` default**, `1D`, `1W`), lookback bars (`120`, `200`, `350`), and chart time axis (`SGT` or `UTC`).
- **Price Ladder:**
  - Lists every detected band from highest ceiling down to lowest floor, separated by the **Live BTC Price** row.
  - Click any row to highlight that exact band on the chart (click again to clear).
- **Click `? How to Read`** at the top right anytime for a quick plain-English refresher.

All times are displayed strictly in **SGT (UTC+8)** and **UTC**.

---

## 3. GitHub Repository, Actions & Live Page

This project is set up for **GitHub Pages** with a built-in **GitHub Actions** workflow ([`.github/workflows/pages.yml`](.github/workflows/pages.yml)):

- **Repository:** `https://github.com/aikeluargalee-tech/btc-sr-bands`
- **White Paper:** [`WHITE_PAPER.md`](WHITE_PAPER.md) — Full methodology, formulas, architecture, test verification, and limitations.
- **Live Website (GitHub Pages):** `https://aikeluargalee-tech.github.io/btc-sr-bands/`
- **Run Workflow (Manual Deploy):** Go to the **Actions** tab → **Deploy BTC S/R Bands to GitHub Pages** → **Run workflow**. Every deploy runs the automated unit tests (`node --test tests/analytics.test.mjs`) before publishing the site.
- **Auto-updates:** Once published, you do not need to run workflows to refresh prices — the page fetches live BTC candles directly from public exchanges every 30 seconds in your browser.

---

## 4. Data Sources & Accuracy Notes

- Fetches live spot BTC candles directly from your browser with automatic failover:
  1. Binance Vision Spot (`data-api.binance.vision`)
  2. Binance.US Spot (`api.binance.us`)
  3. Coinbase Exchange Spot (`api.exchange.coinbase.com`)
- **Confluence Score (0–100):** Combines Price Structure (up to 35 pts), Volume Profile match (up to 30 pts), S/R Polarity Flips (up to 15 pts), Daily Multi-Timeframe alignment on `1H`/`4H` (up to 12 pts), and key round numbers (up to 8 pts).
- For educational chart reading only — not financial advice.
