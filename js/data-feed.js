/**
 * Live multi-exchange BTC OHLCV provider with CORS-safe automatic failover.
 * 1. Binance Vision public spot data (CORS *)
 * 2. Binance.US public spot data (CORS *)
 * 3. Coinbase Exchange BTC-USD candles (CORS *) with UTC-aligned bucket aggregation
 */

const FETCH_TIMEOUT_MS = 7000;

function createTimeoutSignal(userSignal, timeoutMs = FETCH_TIMEOUT_MS) {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return userSignal ? AbortSignal.any([userSignal, timeoutSignal]) : timeoutSignal;
}

function normalizeBinanceKlines(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Exchange returned empty candle data');
  }
  return rows
    .map((row) => {
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5]);
      const rawBuy = Number(row[9]);
      const buyVolume = Number.isFinite(rawBuy)
        ? Math.min(Math.max(rawBuy, 0), volume)
        : estimateBuyVolume(open, high, low, close, volume);
      return {
        time: Number(row[0]),
        open,
        high,
        low,
        close,
        volume,
        buyVolume,
        sellVolume: Math.max(0, volume - buyVolume),
      };
    })
    .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close) && c.high >= c.low && c.volume >= 0)
    .toSorted((a, b) => a.time - b.time);
}

function estimateBuyVolume(open, high, low, close, volume) {
  const range = high - low;
  if (range <= 1e-9) {
    return close >= open ? volume * 0.55 : volume * 0.45;
  }
  const ratio = Math.min(Math.max((close - low) / range, 0), 1);
  return volume * ratio;
}

async function fetchJson(url, userSignal) {
  const signal = createTimeoutSignal(userSignal, FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${url}`);
    }
    return await response.json();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new Error(`Timed out after ${FETCH_TIMEOUT_MS}ms fetching ${url}`, { cause: err });
    }
    throw new Error(`Network error fetching ${url}: ${err.message}`, { cause: err });
  }
}

async function fetchFromBinanceEndpoint(baseUrl, sourceLabel, timeframe, limit, userSignal) {
  const url = `${baseUrl}?symbol=BTCUSDT&interval=${encodeURIComponent(timeframe)}&limit=${encodeURIComponent(limit)}`;
  const raw = await fetchJson(url, userSignal);
  const candles = normalizeBinanceKlines(raw);
  return { candles, source: sourceLabel };
}

function floorToUtcMonday(ms) {
  const d = new Date(ms);
  const day = d.getUTCDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diffToMonday);
}

function aggregateCandles(candles, bucketFn) {
  const groups = new Map();
  for (const c of candles) {
    const key = bucketFn(c.time);
    const list = groups.get(key);
    if (list) {
      list.push(c);
    } else {
      groups.set(key, [c]);
    }
  }

  const out = [];
  for (const [bucketTime, list] of groups.entries()) {
    const sorted = list.toSorted((a, b) => a.time - b.time);
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    let buyVolume = 0;
    let sellVolume = 0;
    for (const item of sorted) {
      if (item.high > high) high = item.high;
      if (item.low < low) low = item.low;
      volume += item.volume;
      buyVolume += item.buyVolume;
      sellVolume += item.sellVolume;
    }
    out.push({
      time: bucketTime,
      open: sorted[0].open,
      high,
      low,
      close: sorted[sorted.length - 1].close,
      volume,
      buyVolume,
      sellVolume,
    });
  }
  return out.toSorted((a, b) => a.time - b.time);
}

async function fetchCoinbasePages(granularitySec, maxPages, userSignal) {
  const all = [];
  const windowMs = granularitySec * 300 * 1000;
  let endMs = Date.now();

  for (let page = 0; page < maxPages; page += 1) {
    const startMs = endMs - windowMs;
    const params = new URLSearchParams({
      granularity: String(granularitySec),
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
    });
    const url = `https://api.exchange.coinbase.com/products/BTC-USD/candles?${params.toString()}`;
    const rows = await fetchJson(url, userSignal);
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const row of rows) {
      // Coinbase schema: [time_sec, low, high, open, close, volume]
      const time = Number(row[0]) * 1000;
      const low = Number(row[1]);
      const high = Number(row[2]);
      const open = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5]);
      if (!Number.isFinite(time) || !Number.isFinite(close) || high < low || volume < 0) continue;
      const buyVolume = estimateBuyVolume(open, high, low, close, volume);
      all.push({
        time,
        open,
        high,
        low,
        close,
        volume,
        buyVolume,
        sellVolume: Math.max(0, volume - buyVolume),
      });
    }
    endMs = startMs;
  }

  // Deduplicate by timestamp
  const byTime = new Map();
  for (const c of all) byTime.set(c.time, c);
  return [...byTime.values()].toSorted((a, b) => a.time - b.time);
}

async function fetchFromCoinbase(timeframe, limit, userSignal) {
  let candles;
  if (timeframe === '1h') {
    const pages = Math.min(2, Math.ceil(limit / 300));
    candles = await fetchCoinbasePages(3600, pages, userSignal);
  } else if (timeframe === '4h') {
    const neededHours = limit * 4;
    const pages = Math.min(4, Math.ceil(neededHours / 300));
    const hourly = await fetchCoinbasePages(3600, pages, userSignal);
    const FOUR_HOURS_MS = 4 * 3600 * 1000;
    candles = aggregateCandles(hourly, (t) => Math.floor(t / FOUR_HOURS_MS) * FOUR_HOURS_MS);
  } else if (timeframe === '1d') {
    const pages = Math.min(2, Math.ceil(limit / 300));
    candles = await fetchCoinbasePages(86400, pages, userSignal);
  } else {
    // 1w aggregated from daily candles
    const pages = Math.min(4, Math.ceil((limit * 7) / 300));
    const daily = await fetchCoinbasePages(86400, pages, userSignal);
    candles = aggregateCandles(daily, floorToUtcMonday);
  }

  if (candles.length === 0) {
    throw new Error('Coinbase returned empty candle data');
  }
  return {
    candles: candles.slice(-limit),
    source: 'Coinbase Spot',
  };
}

/**
 * Fetches BTC OHLCV candles with automatic multi-exchange failover.
 * @param {'1h'|'4h'|'1d'|'1w'} timeframe
 * @param {number} limit
 * @param {AbortSignal} [userSignal]
 */
export async function fetchCandles(timeframe, limit = 200, userSignal) {
  const providers = [
    () =>
      fetchFromBinanceEndpoint(
        'https://data-api.binance.vision/api/v3/klines',
        'Binance Spot',
        timeframe,
        limit,
        userSignal,
      ),
    () =>
      fetchFromBinanceEndpoint(
        'https://api.binance.us/api/v3/klines',
        'Binance.US Spot',
        timeframe,
        limit,
        userSignal,
      ),
    () => fetchFromCoinbase(timeframe, limit, userSignal),
  ];

  const errors = [];
  for (const runProvider of providers) {
    if (userSignal?.aborted) {
      throw userSignal.reason ?? new DOMException('Aborted', 'AbortError');
    }
    try {
      return await runProvider();
    } catch (err) {
      if (userSignal?.aborted) {
        throw userSignal.reason ?? err;
      }
      errors.push(err);
    }
  }

  const summary = errors.map((e) => e.message).join(' | ');
  throw new Error(`All BTC market feeds failed: ${summary}`, { cause: errors.at(-1) });
}

/**
 * Fetches active timeframe candles plus optional Daily candles for MTF confluence on 1H/4H.
 * @param {'1h'|'4h'|'1d'|'1w'} timeframe
 * @param {number} limit
 * @param {AbortSignal} [userSignal]
 */
export async function fetchDashboardData(timeframe, limit = 200, userSignal) {
  const needsDailyMtf = timeframe === '1h' || timeframe === '4h';
  const primaryPromise = fetchCandles(timeframe, limit, userSignal);
  const dailyPromise = needsDailyMtf ? fetchCandles('1d', 180, userSignal) : Promise.resolve(null);

  const [primaryResult, dailyResult] = await Promise.allSettled([primaryPromise, dailyPromise]);

  if (primaryResult.status === 'rejected') {
    throw primaryResult.reason;
  }

  const primary = primaryResult.value;
  const dailyCandles =
    dailyResult.status === 'fulfilled' && dailyResult.value ? dailyResult.value.candles : null;

  return {
    candles: primary.candles,
    dailyCandles,
    source: primary.source,
    fetchedAt: Date.now(),
  };
}

export const GATE_PACK_URL = 'https://aikeluargalee-tech.github.io/BTC-GATE-Protocol/pack.json';

function normalizeGateAnchor(anchor) {
  const price = Number(anchor?.price);
  if (!Number.isFinite(price) || price <= 0) return null;
  return {
    price,
    date: typeof anchor?.date === 'string' ? anchor.date : null,
    tag: typeof anchor?.tag === 'string' ? anchor.tag : 'OBSERVED',
  };
}

/**
 * Pure parser for BTC-GATE-Protocol pack.json payload.
 * Returns normalized read-only anchor levels and decision context.
 * @param {object} raw
 */
export function parseGatePack(raw) {
  if (!raw || typeof raw !== 'object' || !raw.anchors) {
    throw new Error('Invalid GATE pack.json format (missing anchors)');
  }
  const resistance = normalizeGateAnchor(raw.anchors.resistance);
  const support = normalizeGateAnchor(raw.anchors.support);
  const invalidation = normalizeGateAnchor(raw.anchors.invalidation);
  if (!resistance && !support && !invalidation) {
    throw new Error('GATE pack.json contains no valid anchor prices');
  }
  const parsedTime = typeof raw.evaluated_utc === 'string' ? Date.parse(raw.evaluated_utc) : NaN;
  return {
    available: true,
    resistance,
    support,
    invalidation,
    bandStatus: typeof raw.layer_a?.band_status === 'string' ? raw.layer_a.band_status : 'UNKNOWN',
    protectiveTrim: Boolean(raw.layer_a?.protective_trim_triggered),
    verdict: typeof raw.verdict === 'string' ? raw.verdict : '—',
    protocolVersion: typeof raw.protocol_version === 'string' ? raw.protocol_version : '',
    reportNumber: Number.isFinite(Number(raw.report_number)) ? Number(raw.report_number) : null,
    evaluatedMs: Number.isFinite(parsedTime) ? parsedTime : null,
    source: typeof raw.source === 'string' ? raw.source : 'GATE',
  };
}

/**
 * Fetches read-only GATE Protocol daily anchors overlay.
 * Never throws in a way that blocks the standalone BTC chart if caller handles errors.
 * @param {AbortSignal} [userSignal]
 */
export async function fetchGateOverlay(userSignal) {
  const raw = await fetchJson(GATE_PACK_URL, userSignal);
  return parseGatePack(raw);
}
