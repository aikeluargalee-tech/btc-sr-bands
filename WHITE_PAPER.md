# BTC Support/Resistance Bands & Volume Profile (BTC S/R VP)
## Technical & Methodology White Paper

- **Version:** 1.1
- **Published:** 21 Dec 2026 (`00:26 SGT` / `20 Dec 2026, 16:26 UTC`)
- **Repository:** `https://github.com/aikeluargalee-tech/btc-sr-bands`
- **Live Deployment:** `https://aikeluargalee-tech.github.io/btc-sr-bands/`
- **Disclaimer:** This document and the accompanying software are for **educational market-structure analysis only** and do not constitute financial, investment, or trading advice.

---

## Abstract

Single-line Support and Resistance (S/R) drawings fail frequently in Bitcoin (`BTC`) markets because high volatility, liquidation wicks, and cross-exchange liquidity dispersion cause reversals inside **price zones** rather than exact dollar prices. **BTC S/R VP** is a zero-dependency, browser-native dashboard that fuses classical **fractal market structure** with an adaptive **body-weighted Volume Profile**, **polarity flip detection**, **Daily multi-timeframe (MTF) alignment**, and **psychological round-number context** into a unified, 0–100 confluence-scored price map. Designed for swing traders (`4H` and `1D` focus, with `1H` and `1W` switching) and accessible to non-technical users, the system runs entirely client-side with multi-exchange failover, zero API keys, strict `SGT (UTC+8)` / `UTC` dual-timezone attribution, automated unit testing via GitHub Actions, and free static hosting on GitHub Pages.

---

## 1. Executive Summary (Plain English)

Most retail indicators clutter a chart with dozens of conflicting lines drawn from a single formula. **BTC S/R VP** solves this with three core principles:

1. **Bands instead of thin lines:** Every floor (Support) and ceiling (Resistance) is drawn as a shaded range sized automatically to Bitcoin's current volatility (`ATR`). This reduces false "broke by \$50" head-fakes.
2. **Follow where real money traded (Volume Profile):** Traditional charts show volume by *time* along the bottom. BTC S/R VP plots volume by *price* along the right edge so you immediately see heavy battlegrounds (**High-Volume Nodes**), the busiest price magnet (**Point of Control / POC**), the 70% fair-value range (**Value Area**), and thin "air pockets" (**Low-Volume Nodes / LVNs**) where price tends to travel quickly.
3. **One-glance clarity:** Instead of forcing you to interpret raw charts, four summary cards at the top translate the entire engine into plain English: *Where BTC Is Now*, *Nearest Support*, *Nearest Resistance*, and *Volume Profile Key Levels*.

---

## 2. System Architecture

The application is intentionally architected as a **pure static ES-module web app** with zero build step, zero npm runtime dependencies, and zero backend servers. All market fetching, quantitative calculation, and rendering execute locally in the user's browser.

```mermaid
flowchart LR
    subgraph Feeds["Public Spot Feeds (CORS *, 7s Deadline)"]
        B1["Binance Vision (BTCUSDT)"]
        B2["Binance.US (BTCUSDT)"]
        CB["Coinbase Spot (BTC-USD)"]
    end

    subgraph Core["Browser Runtime (ES Modules)"]
        DF["js/data-feed.js (Failover + UTC Aggregation)"]
        AN["js/analytics.js (ATR + VP + Pivots + Confluence)"]
        TM["js/time.js (Strict SGT & UTC Formatters)"]
        CH["js/chart.js (High-DPI Canvas Renderer)"]
        UI["js/app.js + index.html + styles.css"]
    end

    subgraph CI["GitHub Repo & Actions"]
        UT["tests/analytics.test.mjs (node --test)"]
        GP["GitHub Pages (HTTPS Live Site)"]
    end

    B1 --> DF
    B2 -.->|fallback 1| DF
    CB -.->|fallback 2| DF
    DF --> AN
    DF -->|1D MTF Context on 1H/4H| AN
    AN --> UI
    AN --> CH
    TM --> UI
    TM --> CH
    UT --> GP
```

### Module Inventory

| File | Responsibility | Dependencies |
| :--- | :--- | :--- |
| `js/time.js` | Explicit `UTC` and `SGT` (`Asia/Singapore`, `UTC+8`) formatting via `Intl.DateTimeFormat` | None (Web Standard) |
| `js/data-feed.js` | Multi-exchange OHLCV loader with timeout/abort handling, UTC bucket aggregation, and optional read-only `GATE` `pack.json` parser (`parseGatePack`) | None (`fetch`, `AbortSignal`) |
| `js/analytics.js` | Pure, zero-DOM quantitative engine (`ATR`, Volume Profile, swing pivots, clustering, scoring) | None |
| `js/chart.js` | High-DPI interactive `<canvas>` renderer with zoom, pan, crosshair, right-docked VP, and collision-free labels | `js/time.js` |
| `js/app.js` | State controller, auto-refresh loop, safe DOM rendering (`replaceChildren()`), and `<dialog>` guide | All `js/*` modules |
| `index.html`, `styles.css` | Accessible dark-mode responsive UI (`forced-colors`, WCAG contrast tokens, `dvh`, `clamp()`) | None |
| `tests/analytics.test.mjs` | Automated Node.js unit tests verifying conservation, ordering, clustering, MTF boost, and timezone rules | `node:test`, `node:assert` |
| `.github/workflows/pages.yml` | CI gate running unit tests on push or manual **Run workflow**, staging `_site/`, and deploying to GitHub Pages | GitHub Actions |

---

## 3. Data Ingestion & Failover Design

To operate reliably from any browser without paid subscriptions or API keys, `js/data-feed.js` queries three CORS-enabled public spot feeds in priority order, enforcing a strict **7,000 ms timeout** per request via `AbortSignal.timeout(7000)` composed with user cancellation via `AbortSignal.any(...)`:

1. **Primary — Binance Vision Spot (`data-api.binance.vision/api/v3/klines`, `BTCUSDT`):** Preferred for deep global spot liquidity and native taker-buy base asset volume (field index `9`), yielding exact aggressive buy vs. sell volume splits.
2. **Fallback 1 — Binance.US Spot (`api.binance.us/api/v3/klines`, `BTCUSDT`):** Identical schema and native taker-buy volume split if the primary endpoint is unreachable or blocked regionally.
3. **Fallback 2 — Coinbase Exchange Spot (`api.exchange.coinbase.com/products/BTC-USD/candles`, `BTC-USD`):** Uses paginated `3600s` (`1H`) or `86400s` (`1D`) windows, aggregated into UTC-aligned `4H` buckets and Monday-UTC `1W` buckets. Because Coinbase's candle endpoint omits taker-buy breakdown, buy volume is estimated from the candle's close-location ratio:

$$V_{\text{buy}} = V \cdot \operatorname{clamp}\!\left(\frac{C - L}{\max(H - L,\; 10^{-9})},\; 0,\; 1\right), \qquad V_{\text{sell}} = V - V_{\text{buy}}$$

For flat candles ($H - L \le 10^{-9}$), volume splits `55% / 45%` toward the open-to-close direction.

### Multi-Timeframe (MTF) Fetching
When viewing `1H` or `4H` charts, `fetchDashboardData()` issues a parallel `Promise.allSettled()` request for **180 Daily (`1D`) candles**. If the secondary daily fetch fails, the primary chart still renders gracefully without blocking the user.

### Optional Read-Only GATE Protocol Overlay (`⊕ GATE Levels`)
When toggled ON by the user (default OFF so the standalone dashboard stays independent), `js/data-feed.js` fetches `https://aikeluargalee-tech.github.io/BTC-GATE-Protocol/pack.json` (CORS `*`, read-only) and parses its three daily closed-candle decision anchors (`anchors.resistance`, `anchors.support`, `anchors.invalidation`), `layer_a.band_status`, `layer_a.protective_trim_triggered`, `verdict`, `protocol_version`, and `evaluated_utc` (displayed strictly in `SGT` and `UTC`). Left-edge chart pills keep zero collision with right-edge S/R band pills, and the `#gateStrip` bar automatically flags when GATE `SUP` or `RES` aligns with a detected live S/R band (within the band padded by `max(0.25 × width, 0.4%)`). If `pack.json` is unreachable, the standalone chart remains unaffected.

### Refresh Lifecycle
- Auto-refreshes every **30 seconds** while the browser tab is visible.
- Automatically pauses background polling when the tab is hidden (`visibilitychange`) and refreshes immediately upon return if data is older than 30 seconds.
- Rapid timeframe switches abort superseded in-flight fetches using `AbortController`.

---

## 4. Quantitative Methodology

### 4.1 Volatility Normalization (Adaptive ATR)
All distance thresholds, cluster tolerances, and band widths scale dynamically with Bitcoin's **14-period Wilder-smoothed Average True Range (`ATR`)**, floored against ultra-quiet regimes:

$$\text{TR}_i = \max\!\left(H_i - L_i,\; |H_i - C_{i-1}|,\; |L_i - C_{i-1}|\right), \qquad \text{ATR}_{\text{eff}} = \max(\text{ATR}_{14},\; 0.0045 \cdot S)$$

where $S$ is the live closing price (`spot`).

### 4.2 Body-Weighted Volume Profile
Traditional naive Volume Profiles spread each candle's volume uniformly from `low` to `high`, over-crediting long thin liquidation wicks. **BTC S/R VP** divides the visible price span into $B$ equal bins ($B = 72$ for `120`/`200` bars, $B = 84$ for `350` bars, $B = 60$ for Daily MTF context) and distributes each candle's `total`, `buy`, and `sell` volume proportionally by overlap using a **body-weighted kernel**:

- **65%** anchored across the open-to-close body $[\min(O, C),\; \max(O, C)]$.
- **35%** distributed across the full high-to-low range $[L,\; H]$.
- Flat dojis distribute uniformly across their price point/span.

Total traded volume is strictly conserved across bins ($\left|\sum_b V_b - \sum_i V_i\right| < 10^{-6}$ in unit tests).

#### Key Profile Structures
1. **Point of Control (`POC`):** The center price of the single bin with maximum traded volume $V_{\text{POC}}$. Acts as a statistical balance magnet.
2. **70% Value Area (`VAL` / `VAH`):** Starting from the POC bin index, the algorithm expands outward to the higher-volume adjacent side (using a **2-bin lookahead** on each boundary) until cumulative volume reaches $\ge 0.70 \times V_{\text{total}}$.
3. **Smoothed Node Profile:** A symmetric three-tap filter $[0.25,\; 0.50,\; 0.25]$ stabilizes peak/valley extraction:
   $$\tilde{V}_b = 0.25\,V_{b-1} + 0.50\,V_b + 0.25\,V_{b+1}$$
   - **High-Volume Nodes (`HVN`):** Local maxima with $\tilde{V}_b \ge 1.15\,\bar{V}$ (where $\bar{V} = V_{\text{total}} / B$), separated by at least **3 bins**.
   - **Low-Volume Nodes (`LVN` / Air Pockets):** Contiguous interior regions (excluding the outer `5%` price tails) where $\tilde{V}_b \le 0.55\,\bar{V}$.

### 4.3 Dual-Scale Fractal Swing Pivots
Candidate structural levels are extracted using **two fractal scales**:
- **Major Pivots ($k = 7$):** Strict local high or low across a 15-bar window (`baseWeight = 1.45`).
- **Minor Pivots ($k = 3$):** Strict local high or low across a 7-bar window (`baseWeight = 0.90`).

Each pivot is scored by its **forward rejection magnitude** over the subsequent $2k$ bars (clamped to $[0, 4]$ ATR) and a linear **recency factor**:

$$w_{\text{pivot}} = w_{\text{base}} \cdot \left(0.70 + 0.45 \cdot \min\!\left(4,\; \frac{\text{MFE}_{2k}}{\text{ATR}_{\text{eff}}}\right)\right) \cdot \left(0.45 + 0.55 \cdot \frac{i}{n - 1}\right)$$

### 4.4 Weight-First (Anchor-First) Clustering
Early linear price-sweep clustering can drift a zone away from a high-volume node when outlying wicks chain into a cluster. **BTC S/R VP** solves this with **weight-first anchor clustering**:

1. Seed candidates from all swing pivots, HVNs, `POC`, `VAH`, `VAL`, and (for `1H`/`4H`) Daily MTF levels inside the visible range $\pm 1\,\text{ATR}_{\text{eff}}$.
2. Assign anchor priority weights so real traded volume anchors zones ahead of isolated wicks:
   - `POC`: `4.0`
   - `HVN`: $\min\!\left(3.6,\; 2.6 + 0.9\,(\tilde{V}/\bar{V} - 1)\right)$
   - `Daily POC`: `1.8`, `VAH` / `VAL`: `1.5`, `Daily Swing`: `1.3`, `Daily VAH` / `VAL`: `1.2`
3. Sort all candidates descending by weight. Each candidate joins the nearest existing cluster whose fixed **`anchor`** lies within:
   $$\tau_{\text{cluster}} = \max(0.85 \cdot \text{ATR}_{\text{eff}},\; 0.008 \cdot S)$$
4. Compute each band's weighted center $\bar{p}$ and clamp its half-width $h$ strictly inside:
   $$h \in [0.18 \cdot \text{ATR}_{\text{eff}},\; 0.48 \cdot \text{ATR}_{\text{eff}}]$$
   keeping total band thickness between `0.36` and `0.96` ATR so bands absorb normal noise without becoming bloated.

### 4.5 The 0–100 Confluence Scoring Model
Every clustered band is evaluated independently across **five orthogonal dimensions**, capped at `100`:

| Factor | Max Pts | Signal & Calculation |
| :--- | :---: | :--- |
| **1. Price Structure** | **35** | Distinct reactions ($\ge 4$ bars apart, `0.15 × ATR` pad): $\min(18, 4.2 \cdot N_{\text{touch}})$ + major pivot (`7`) or minor count ($\min(4, 2 \cdot N_{\text{piv}})$) + avg rejection ($\min(6, 2.5 \cdot R_{\text{avg}})$) + latest touch recency ($4 \cdot r_{\text{last}}$) |
| **2. Volume Profile** | **30** | Within $R_{\text{VP}} = \max(1.5h,\; 0.75\tau_{\text{cluster}},\; 2\Delta b)$: `POC` match = **30**; `HVN` match = $\min(26, 18 + 8(\text{ratio}-1))$; `VAH`/`VAL` match = **18**; baseline = $\min(14, 7.5 \cdot \text{localRatio})$ |
| **3. Polarity Flip** | **15** | Band acted as **both** Support and Resistance: **15** if $\ge 2$ touches on each side; **10** if $\ge 1$ on each side; **0** otherwise |
| **4. Daily MTF** | **12** | On `1H`/`4H` only — aligns with `Daily POC` (**12**), `Daily Swing` (**10**), or `Daily VAH`/`VAL` (**8**) |
| **5. Round Numbers** | **8** | Psychological price magnet: `$10,000` multiples (**8**); step multiples (`$2,500` on `1H`, `$5,000` on `4H`/`1D`/`1W`) (**5**) |

#### Strength Tiers
- **`★ Strong`** (`70–100`): High multi-factor agreement; primary decision zones.
- **`● Medium`** (`48–69`): Valid structural or volume zones; watch reaction confirmation.
- **`○ Weak`** (`0–47`): Minor reference levels (can be hidden with the **`★ Strong Only`** toggle).

### 4.6 Overlap Resolution & Market Status Classification
Bands are ranked descending by confluence score; any lower-scoring band whose center lies within `0.85 × ATR` of, or physically overlaps, a higher-scoring retained band is discarded. Retained bands are classified relative to live spot $S$ as **`active`** ($L \le S \le H$), **`support`** ($H < S$), or **`resistance`** ($L > S$). To maintain clean glanceability, the UI displays up to **1 Active Zone**, **4 nearest Support bands**, and **4 nearest Resistance bands**.

The **Where BTC Is Now** status badge evaluates in strict priority order:
1. **Inside Active Zone** (price sits directly inside a band)
2. **Near Strong/Medium Support** (`<= 1.5%` above a floor scoring `>= 60`)
3. **Near Strong/Medium Resistance** (`<= 1.5%` below a ceiling scoring `>= 60`)
4. **Low-Volume Gap (`LVN`)** (price inside an air pocket — elevated fast-move risk)
5. **Balanced at `POC`** (within `0.6%` of the Point of Control magnet)
6. **Between Bands** (standard neutral range readout)

---

## 5. Visualization, Accessibility & Timezone Governance

- **Layered High-DPI Canvas (`js/chart.js`):** Renders via `ResizeObserver` and `devicePixelRatio` (capped at `2×`) back-to-front: gridlines → LVN air pockets → S/R bands → split buy/sell Volume Profile → POC/VAH/VAL reference lines → candlesticks → foreground collision-free band label pills → live spot line & right-axis tags (full-width cleared backing so digits never bleed through).
- **Accessible by Design:** Follows Modern Web Guidance standards — dark `color-scheme`, WCAG contrast tokens, **never color alone** (every direction/tier pairs color with shape icons and text such as `▲ SUP ★ 77`, `▼ RES ● 55`, `● ACTIVE`), `@media (forced-colors: active)` fallback outlines, dynamic viewport heights (`dvh`), `clamp()` typography, keyboard-focusable Price Ladder rows, and a native light-dismiss `<dialog>` guide.
- **Strict Timezone Rule:** Every clock, tooltip, update stamp, and X-axis label explicitly pins to **`SGT` (`Asia/Singapore`, `UTC+8`)** and **`UTC`**. Browser-default `"local"` labels and unrelated timezone abbreviations are strictly excluded and enforced by automated unit tests.

---

## 6. Verification & Quality Assurance

### Automated Test Suite (`tests/analytics.test.mjs`)
Executed both locally and on every GitHub Actions deploy (`node --test tests/analytics.test.mjs`):
1. **Volume conservation & Value Area ordering:** Confirms exact bin sum conservation (`< 1e-6` drift), `VAL <= POC <= VAH`, bimodal HVN extraction, and interior LVN air-pocket detection.
2. **Non-overlapping bounded S/R bands:** Verifies floors sit strictly below spot, ceilings sit strictly above spot, all scores lie in `[0, 100]`, and zero bands overlap.
3. **Active Zone & polarity flip detection:** Confirms weight-first anchoring keeps high-volume clusters centered on the true volume peak and flags S/R flips accurately.
4. **Daily MTF confluence boost:** Verifies aligned Daily POC/VAH levels grant positive `mtf` score credit and set `hasDailyConfluence = true`.
5. **Timezone compliance:** Verifies dual-clock, axis ticks, and tooltips output strictly `SGT` and `UTC` with no `"local"` or foreign timezone labels.
6. **GATE `pack.json` parser (`parseGatePack`):** Verifies valid anchor prices, `band_status`, `protective_trim_triggered`, `verdict`, and `evaluatedMs` parsing, and confirms malformed/missing payloads reject cleanly.

### Live Verification Summary
- **GitHub Actions CI/CD:** Initial push workflow (`50648456613`) passed `test-and-build` in `7s` and `deploy` in `9s` with HTTPS enforced on GitHub Pages.
- **Live Browser QA:** Verified desktop (`1280×900`) and mobile (`390×844`) viewports against live Binance Spot feeds (`0` console errors, `0` failed network requests, zero horizontal overflow, clean timeframe switching `1H`/`4H`/`1D`, layer toggling, ladder selection, and `<dialog>` interaction).

---

## 7. Honest Limitations & Risk Considerations

Understanding what a tool *cannot* see is essential to using it responsibly:

- **Spot OHLCV Only (No Futures Order Book / Liquidations):** Volume Profile is reconstructed from spot candle volume and price action — it does not see resting limit walls, hidden iceberg orders, perpetual funding rates, open interest, or leveraged liquidation clusters.
- **Lookback Window Sensitivity:** Bands and `POC`/`VAH`/`VAL` reflect only the selected lookback (`120`, `200`, or `350` bars). Shifting from `1H` to `1D` intentionally changes the battlefield; always cross-check `4H` against `1D` context.
- **Coinbase Volume Split Approximation:** When Binance Vision and Binance.US are unavailable and Coinbase fallback activates, buy/sell Volume Profile colors are estimated from candle close position rather than true aggressive taker-buy trades. (Total volume and S/R band structure remain unaffected.)
- **Regime Changes & News Shocks:** Macroeconomic news, ETF flows, or sudden regulatory/security events can slice straight through even `★ Strong (85+)` bands without respecting historical memory.
- **Static Visualization Only:** The dashboard highlights *where* historical buyers and sellers fought — it never issues automatic buy/sell signals, position sizing, or stop-loss orders.

---

## 8. Roadmap & Possible Future Enhancements

- **Scheduled Alerts (GitHub Actions / Worker):** Optional background monitor sending Telegram or Discord notifications when BTC enters a `★ Strong` band or flips a key level even while the browser is closed.
- **TradingView Pine Script Companion:** Mirroring the exact weight-first S/R + VP logic inside TradingView for native mobile push alerts.
- **Historical Band Backtest Report:** Measuring historical bounce vs. breakout rates across score tiers (`< 48`, `48–69`, `70+`) over multi-year BTC data to calibrate weights empirically.
- **Order-Flow / Futures Overlay:** Optional toggle to overlay Binance Futures Open Interest or liquidation heatzones alongside spot Volume Profile.

---

## 9. Deployment & Recovery Reference

- **GitHub Repository:** `https://github.com/aikeluargalee-tech/btc-sr-bands`
- **GitHub Actions (`Run workflow`):** `https://github.com/aikeluargalee-tech/btc-sr-bands/actions`
- **Live Site:** `https://aikeluargalee-tech.github.io/btc-sr-bands/`
- **Local 1-Click Launch (Windows):** Double-click `preview.bat` → opens `http://localhost:8766`
- **Offline Recovery:** Restore from the companion Full Recovery Backup Package (`.zip` + `.sha256` checksum), which includes the full working source, `.github/workflows/pages.yml`, automated tests, this white paper, a portable `.git` bundle, and a standalone `RECOVERY_README.md`.
