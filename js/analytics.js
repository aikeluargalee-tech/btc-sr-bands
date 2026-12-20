/**
 * Pure, zero-DOM BTC Support/Resistance Band + Volume Profile confluence engine.
 * Designed to run identically in browsers and Node.js unit tests.
 */

/**
 * Computes Average True Range (ATR) across OHLC candles using Wilder smoothing.
 * @param {Array<{high:number, low:number, close:number}>} candles
 * @param {number} period
 * @returns {number}
 */
export function computeATR(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length === 0) return 0;
  if (candles.length === 1) return Math.max(candles[0].high - candles[0].low, candles[0].close * 0.005);

  const trs = [];
  for (let i = 1; i < candles.length; i += 1) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close),
    );
    trs.push(tr);
  }

  const n = Math.min(period, trs.length);
  let atr = trs.slice(0, n).reduce((sum, v) => sum + v, 0) / n;
  for (let i = n; i < trs.length; i += 1) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

function distributeAcrossBins(bins, minPrice, binSize, rangeLow, rangeHigh, total, buy, sell) {
  const numBins = bins.length;
  if (total <= 0 || numBins === 0) return;

  const span = rangeHigh - rangeLow;
  if (span <= 1e-9) {
    const idx = Math.min(numBins - 1, Math.max(0, Math.floor((rangeLow - minPrice) / binSize)));
    bins[idx].total += total;
    bins[idx].buy += buy;
    bins[idx].sell += sell;
    return;
  }

  const startIdx = Math.min(numBins - 1, Math.max(0, Math.floor((rangeLow - minPrice) / binSize)));
  const endIdx = Math.min(numBins - 1, Math.max(0, Math.floor((rangeHigh - minPrice) / binSize)));

  if (startIdx === endIdx) {
    bins[startIdx].total += total;
    bins[startIdx].buy += buy;
    bins[startIdx].sell += sell;
    return;
  }

  for (let b = startIdx; b <= endIdx; b += 1) {
    const bLow = bins[b].low;
    const bHigh = bins[b].high;
    const overlap = Math.max(0, Math.min(bHigh, rangeHigh) - Math.max(bLow, rangeLow));
    if (overlap > 0) {
      const frac = overlap / span;
      bins[b].total += total * frac;
      bins[b].buy += buy * frac;
      bins[b].sell += sell * frac;
    }
  }
}

/**
 * Computes a body-weighted Volume Profile with POC, 70% Value Area (VAH/VAL), HVNs, and LVNs.
 * Conserves total traded volume across bins within floating-point precision.
 * @param {Array<{open:number, high:number, low:number, close:number, volume:number, buyVolume?:number, sellVolume?:number}>} candles
 * @param {number} numBins
 */
export function computeVolumeProfile(candles, numBins = 72) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      bins: [],
      minPrice: 0,
      maxPrice: 0,
      binSize: 0,
      totalVolume: 0,
      meanBinVol: 0,
      poc: 0,
      pocIndex: 0,
      vah: 0,
      val: 0,
      hvns: [],
      lvns: [],
    };
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (const c of candles) {
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
  }

  if (maxPrice - minPrice <= 1e-6) {
    const pad = Math.max(minPrice * 0.005, 1);
    minPrice -= pad;
    maxPrice += pad;
  }

  const binSize = (maxPrice - minPrice) / numBins;
  const bins = Array.from({ length: numBins }, (_, i) => {
    const low = minPrice + i * binSize;
    const high = i === numBins - 1 ? maxPrice : low + binSize;
    return {
      index: i,
      low,
      high,
      center: (low + high) / 2,
      total: 0,
      buy: 0,
      sell: 0,
      smoothed: 0,
      inValueArea: false,
    };
  });

  let totalVolume = 0;
  for (const c of candles) {
    const vol = Math.max(0, c.volume);
    if (vol === 0) continue;
    totalVolume += vol;

    const buy = Number.isFinite(c.buyVolume) ? Math.min(Math.max(c.buyVolume, 0), vol) : vol * 0.5;
    const sell = Math.max(0, vol - buy);
    const bodyLow = Math.min(c.open, c.close);
    const bodyHigh = Math.max(c.open, c.close);
    const fullSpan = c.high - c.low;

    if (fullSpan <= 1e-9 || bodyHigh - bodyLow <= 1e-9) {
      distributeAcrossBins(bins, minPrice, binSize, c.low, c.high, vol, buy, sell);
    } else {
      // 65% of candle volume anchored inside the open-close body, 35% across full high-low range
      distributeAcrossBins(bins, minPrice, binSize, bodyLow, bodyHigh, vol * 0.65, buy * 0.65, sell * 0.65);
      distributeAcrossBins(bins, minPrice, binSize, c.low, c.high, vol * 0.35, buy * 0.35, sell * 0.35);
    }
  }

  // Locate Point of Control (highest-volume bin)
  let pocIndex = 0;
  let maxBinVol = -1;
  for (let i = 0; i < numBins; i += 1) {
    if (bins[i].total > maxBinVol) {
      maxBinVol = bins[i].total;
      pocIndex = i;
    }
  }

  // Expand 70% Value Area greedily from POC
  let vaLowIdx = pocIndex;
  let vaHighIdx = pocIndex;
  let cumVol = bins[pocIndex].total;
  const targetVol = totalVolume * 0.7;

  while (cumVol < targetVol && (vaLowIdx > 0 || vaHighIdx < numBins - 1)) {
    const upVol =
      vaHighIdx < numBins - 1
        ? bins[vaHighIdx + 1].total + (vaHighIdx + 2 < numBins ? bins[vaHighIdx + 2].total : 0)
        : -1;
    const downVol =
      vaLowIdx > 0
        ? bins[vaLowIdx - 1].total + (vaLowIdx - 2 >= 0 ? bins[vaLowIdx - 2].total : 0)
        : -1;

    if (upVol >= downVol && vaHighIdx < numBins - 1) {
      vaHighIdx += 1;
      cumVol += bins[vaHighIdx].total;
      if (cumVol < targetVol && vaHighIdx < numBins - 1 && bins[vaHighIdx + 1].total > 0) {
        vaHighIdx += 1;
        cumVol += bins[vaHighIdx].total;
      }
    } else if (vaLowIdx > 0) {
      vaLowIdx -= 1;
      cumVol += bins[vaLowIdx].total;
      if (cumVol < targetVol && vaLowIdx > 0 && bins[vaLowIdx - 1].total > 0) {
        vaLowIdx -= 1;
        cumVol += bins[vaLowIdx].total;
      }
    } else {
      break;
    }
  }

  for (let i = vaLowIdx; i <= vaHighIdx; i += 1) {
    bins[i].inValueArea = true;
  }

  // [0.25, 0.5, 0.25] smoothing for stable HVN/LVN node extraction
  for (let i = 0; i < numBins; i += 1) {
    const prev = i > 0 ? bins[i - 1].total : bins[i].total;
    const cur = bins[i].total;
    const next = i < numBins - 1 ? bins[i + 1].total : bins[i].total;
    bins[i].smoothed = 0.25 * prev + 0.5 * cur + 0.25 * next;
  }

  const meanBinVol = numBins > 0 ? totalVolume / numBins : 0;

  // High Volume Nodes (local peaks >= 1.15x mean, spaced >= 3 bins apart)
  const rawPeaks = [];
  for (let i = 1; i < numBins - 1; i += 1) {
    const s = bins[i].smoothed;
    if (s >= bins[i - 1].smoothed && s >= bins[i + 1].smoothed && meanBinVol > 0 && s >= meanBinVol * 1.15) {
      rawPeaks.push({
        index: i,
        price: bins[i].center,
        low: bins[i].low,
        high: bins[i].high,
        volume: bins[i].total,
        volRatio: s / meanBinVol,
      });
    }
  }
  const hvns = [];
  for (const peak of rawPeaks.toSorted((a, b) => b.volRatio - a.volRatio)) {
    if (hvns.every((existing) => Math.abs(existing.index - peak.index) >= 3)) {
      hvns.push(peak);
    }
  }

  // Low Volume Nodes / Air Pockets (interior [5%..95%], smoothed <= 0.55x mean, merged contiguous regions)
  const interiorStart = Math.max(1, Math.floor(numBins * 0.05));
  const interiorEnd = Math.min(numBins - 2, Math.ceil(numBins * 0.95));
  const lvns = [];
  let activeStart = -1;
  let minRatio = Infinity;

  for (let i = interiorStart; i <= interiorEnd; i += 1) {
    const ratio = meanBinVol > 0 ? bins[i].smoothed / meanBinVol : 1;
    if (ratio <= 0.55) {
      if (activeStart === -1) {
        activeStart = i;
        minRatio = ratio;
      } else if (ratio < minRatio) {
        minRatio = ratio;
      }
    } else if (activeStart !== -1) {
      lvns.push({
        low: bins[activeStart].low,
        high: bins[i - 1].high,
        center: (bins[activeStart].low + bins[i - 1].high) / 2,
        minVolRatio: minRatio,
        binCount: i - activeStart,
      });
      activeStart = -1;
      minRatio = Infinity;
    }
  }
  if (activeStart !== -1) {
    lvns.push({
      low: bins[activeStart].low,
      high: bins[interiorEnd].high,
      center: (bins[activeStart].low + bins[interiorEnd].high) / 2,
      minVolRatio: minRatio,
      binCount: interiorEnd - activeStart + 1,
    });
  }

  return {
    bins,
    minPrice,
    maxPrice,
    binSize,
    totalVolume,
    meanBinVol,
    poc: bins[pocIndex].center,
    pocIndex,
    vah: bins[vaHighIdx].high,
    val: bins[vaLowIdx].low,
    hvns: hvns.toSorted((a, b) => a.price - b.price),
    lvns,
  };
}

/**
 * Detects minor (k=3) and major (k=7) fractal swing highs and lows with rejection + recency scores.
 */
export function detectSwingPivots(candles, atr) {
  const n = candles.length;
  if (n < 10) return [];
  const safeAtr = Math.max(atr, candles.at(-1).close * 0.004, 1);

  const pivots = [];
  const scales = [
    { k: 7, isMajor: true, baseWeight: 1.45 },
    { k: 3, isMajor: false, baseWeight: 0.9 },
  ];

  const takenHighIdx = new Set();
  const takenLowIdx = new Set();

  for (const { k, isMajor, baseWeight } of scales) {
    for (let i = k; i < n - k; i += 1) {
      const c = candles[i];
      let isHigh = true;
      let isLow = true;

      for (let j = i - k; j <= i + k; j += 1) {
        if (j === i) continue;
        if (candles[j].high >= c.high) isHigh = false;
        if (candles[j].low <= c.low) isLow = false;
        if (!isHigh && !isLow) break;
      }

      const lookAheadEnd = Math.min(n - 1, i + k * 2);
      const recency = 0.45 + 0.55 * (i / Math.max(1, n - 1));

      if (isHigh && !takenHighIdx.has(i)) {
        takenHighIdx.add(i);
        let minAfter = c.high;
        for (let m = i + 1; m <= lookAheadEnd; m += 1) {
          if (candles[m].low < minAfter) minAfter = candles[m].low;
        }
        const rejectionAtr = Math.min(4, Math.max(0, (c.high - minAfter) / safeAtr));
        pivots.push({
          type: 'high',
          index: i,
          time: c.time,
          price: c.high,
          isMajor,
          rejectionAtr,
          recency,
          weight: baseWeight * (0.7 + rejectionAtr * 0.45) * recency,
        });
      }

      if (isLow && !takenLowIdx.has(i)) {
        takenLowIdx.add(i);
        let maxAfter = c.low;
        for (let m = i + 1; m <= lookAheadEnd; m += 1) {
          if (candles[m].high > maxAfter) maxAfter = candles[m].high;
        }
        const rejectionAtr = Math.min(4, Math.max(0, (maxAfter - c.low) / safeAtr));
        pivots.push({
          type: 'low',
          index: i,
          time: c.time,
          price: c.low,
          isMajor,
          rejectionAtr,
          recency,
          weight: baseWeight * (0.7 + rejectionAtr * 0.45) * recency,
        });
      }
    }
  }

  return pivots.toSorted((a, b) => a.price - b.price);
}

function getRoundStep(timeframe) {
  return timeframe === '1h' ? 2500 : 5000;
}

function getChange24hPct(candles, timeframe) {
  if (candles.length < 2) return 0;
  const spot = candles.at(-1).close;
  const barsPerDay = timeframe === '1h' ? 24 : timeframe === '4h' ? 6 : 1;
  const refIdx = Math.max(0, candles.length - 1 - barsPerDay);
  const refPrice = candles[refIdx].close;
  if (refPrice <= 0) return 0;
  return ((spot - refPrice) / refPrice) * 100;
}

function countBandReactions(candles, low, high, atr) {
  const pad = atr * 0.15;
  const zoneLow = low - pad;
  const zoneHigh = high + pad;
  const center = (low + high) / 2;

  let supportTouches = 0;
  let resistanceTouches = 0;
  let lastSupIdx = -10;
  let lastResIdx = -10;
  let lastTouchIdx = -1;
  let rejectionSum = 0;
  let touchEvents = 0;

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const enters = c.low <= zoneHigh && c.high >= zoneLow;
    if (!enters) continue;

    // Support reaction: tested band from above and closed in upper region / above center
    if (c.low <= zoneHigh && c.close >= low && (c.open >= low || c.close >= center)) {
      if (i - lastSupIdx >= 4) {
        supportTouches += 1;
        lastSupIdx = i;
        lastTouchIdx = Math.max(lastTouchIdx, i);
        const bounce = i + 2 < candles.length ? Math.max(candles[i + 1].high, candles[i + 2].high) - c.low : c.close - c.low;
        rejectionSum += Math.min(3, Math.max(0, bounce / Math.max(atr, 1)));
        touchEvents += 1;
      }
      continue;
    }

    // Resistance reaction: tested band from below and closed in lower region / below center
    if (c.high >= zoneLow && c.close <= high && (c.open <= high || c.close <= center)) {
      if (i - lastResIdx >= 4) {
        resistanceTouches += 1;
        lastResIdx = i;
        lastTouchIdx = Math.max(lastTouchIdx, i);
        const drop = i + 2 < candles.length ? c.high - Math.min(candles[i + 1].low, candles[i + 2].low) : c.high - c.close;
        rejectionSum += Math.min(3, Math.max(0, drop / Math.max(atr, 1)));
        touchEvents += 1;
      }
    }
  }

  return {
    supportTouches,
    resistanceTouches,
    totalTouches: supportTouches + resistanceTouches,
    isFlip: supportTouches >= 1 && resistanceTouches >= 1,
    avgRejectionAtr: touchEvents > 0 ? rejectionSum / touchEvents : 0,
    lastTouchRecency: lastTouchIdx >= 0 ? lastTouchIdx / Math.max(1, candles.length - 1) : 0,
  };
}

function buildDailyLevels(dailyCandles) {
  if (!Array.isArray(dailyCandles) || dailyCandles.length < 20) return null;
  const dAtr = computeATR(dailyCandles, 14);
  const dProfile = computeVolumeProfile(dailyCandles, 60);
  const dPivots = detectSwingPivots(dailyCandles, dAtr).filter((p) => p.isMajor);
  const levels = [
    { price: dProfile.poc, kind: 'Daily POC', weight: 1.8 },
    { price: dProfile.vah, kind: 'Daily VAH', weight: 1.2 },
    { price: dProfile.val, kind: 'Daily VAL', weight: 1.2 },
    ...dPivots.map((p) => ({ price: p.price, kind: 'Daily Swing', weight: 1.3 })),
  ];
  return { atr: dAtr, profile: dProfile, levels };
}

function clusterCandidates(candidates, clusterTol) {
  const sorted = candidates.toSorted((a, b) => b.weight - a.weight);
  const clusters = [];

  for (const cand of sorted) {
    let bestCluster = null;
    let bestDist = Infinity;
    for (const cluster of clusters) {
      const dist = Math.abs(cand.price - cluster.anchor);
      if (dist <= clusterTol && dist < bestDist) {
        bestDist = dist;
        bestCluster = cluster;
      }
    }

    if (bestCluster) {
      const totalWeight = bestCluster.totalWeight + cand.weight;
      bestCluster.center = (bestCluster.center * bestCluster.totalWeight + cand.price * cand.weight) / totalWeight;
      bestCluster.totalWeight = totalWeight;
      bestCluster.items.push(cand);
      bestCluster.minCand = Math.min(bestCluster.minCand, cand.price);
      bestCluster.maxCand = Math.max(bestCluster.maxCand, cand.price);
    } else {
      clusters.push({
        anchor: cand.price,
        center: cand.price,
        totalWeight: cand.weight,
        items: [cand],
        minCand: cand.price,
        maxCand: cand.price,
      });
    }
  }
  return clusters.toSorted((a, b) => a.center - b.center);
}

/**
 * Full Support/Resistance Band + Volume Profile analysis pipeline.
 * @param {Array} candles
 * @param {{ timeframe?: '1h'|'4h'|'1d'|'1w', dailyCandles?: Array|null, numBins?: number }} [options]
 */
export function computeSRBands(candles, options = {}) {
  const { timeframe = '4h', dailyCandles = null, numBins = 72 } = options;
  if (!Array.isArray(candles) || candles.length === 0) {
    return {
      spot: 0,
      change24hPct: 0,
      atr: 0,
      profile: computeVolumeProfile([], numBins),
      bands: [],
      allBands: [],
      nearestSupport: null,
      nearestResistance: null,
      activeBand: null,
      marketStatus: {
        badge: 'No Data',
        tone: 'neutral',
        headline: 'Waiting for BTC price data',
        detail: 'Connect to the internet or click Refresh to load live candles.',
        valueAreaPosition: 'Unknown',
      },
    };
  }

  const spot = candles.at(-1).close;
  const change24hPct = getChange24hPct(candles, timeframe);
  const rawAtr = computeATR(candles, 14);
  const atr = Math.max(rawAtr, spot * 0.0045);
  const profile = computeVolumeProfile(candles, numBins);
  const pivots = detectSwingPivots(candles, atr);
  const dailyCtx = timeframe === '1h' || timeframe === '4h' ? buildDailyLevels(dailyCandles) : null;

  // Seed candidate levels from structure + Volume Profile + optional Daily MTF
  const candidates = [];
  for (const p of pivots) {
    candidates.push({ price: p.price, source: p.isMajor ? 'majorPivot' : 'minorPivot', weight: p.weight, ref: p });
  }
  for (const hvn of profile.hvns) {
    candidates.push({
      price: hvn.price,
      source: 'hvn',
      weight: Math.min(3.6, 2.6 + (hvn.volRatio - 1) * 0.9),
      ref: hvn,
    });
  }
  candidates.push({ price: profile.poc, source: 'poc', weight: 4.0 });
  candidates.push({ price: profile.vah, source: 'vah', weight: 1.5 });
  candidates.push({ price: profile.val, source: 'val', weight: 1.5 });

  if (dailyCtx) {
    for (const d of dailyCtx.levels) {
      // Only include Daily levels inside the visible chart price neighborhood
      if (d.price >= profile.minPrice - atr && d.price <= profile.maxPrice + atr) {
        candidates.push({ price: d.price, source: 'daily', weight: d.weight, ref: d });
      }
    }
  }

  const clusterTol = Math.max(0.85 * atr, spot * 0.008);
  const minHalfWidth = 0.18 * atr;
  const maxHalfWidth = 0.48 * atr;
  const roundStep = getRoundStep(timeframe);

  const rawBands = clusterCandidates(candidates, clusterTol).map((cluster, idx) => {
    const spreadHalf = (cluster.maxCand - cluster.minCand) * 0.5;
    const halfWidth = Math.min(maxHalfWidth, Math.max(minHalfWidth, spreadHalf * 0.65 || 0.28 * atr));
    const low = cluster.center - halfWidth;
    const high = cluster.center + halfWidth;
    const center = cluster.center;

    const reactions = countBandReactions(candles, low, high, atr);
    const hasMajorPivot = cluster.items.some((it) => it.source === 'majorPivot');
    const pivotCount = cluster.items.filter((it) => it.source === 'majorPivot' || it.source === 'minorPivot').length;

    // 1. Structure score (0..35)
    let structureScore = 0;
    structureScore += Math.min(18, reactions.totalTouches * 4.2);
    structureScore += hasMajorPivot ? 7 : Math.min(4, pivotCount * 2);
    structureScore += Math.min(6, reactions.avgRejectionAtr * 2.5);
    structureScore += reactions.lastTouchRecency * 4;
    structureScore = Math.min(35, structureScore);

    // 2. Volume Profile score (0..30)
    const vpMatchRadius = Math.max(halfWidth * 1.5, clusterTol * 0.75, profile.binSize * 2);
    const distToPoc = Math.abs(center - profile.poc);
    const matchesPoc = distToPoc <= vpMatchRadius;
    const matchingHvn = profile.hvns.find((h) => Math.abs(center - h.price) <= vpMatchRadius);
    const matchesVah = Math.abs(center - profile.vah) <= Math.max(halfWidth * 1.3, profile.binSize * 1.8);
    const matchesVal = Math.abs(center - profile.val) <= Math.max(halfWidth * 1.3, profile.binSize * 1.8);

    // Local bin volume ratio as baseline
    let localMaxRatio = 0;
    for (const bin of profile.bins) {
      if (bin.high >= low && bin.low <= high && profile.meanBinVol > 0) {
        const r = bin.smoothed / profile.meanBinVol;
        if (r > localMaxRatio) localMaxRatio = r;
      }
    }

    let vpScore = Math.min(14, localMaxRatio * 7.5);
    if (matchesPoc) {
      vpScore = 30;
    } else if (matchingHvn) {
      vpScore = Math.max(vpScore, Math.min(26, 18 + (matchingHvn.volRatio - 1) * 8));
    } else if (matchesVah || matchesVal) {
      vpScore = Math.max(vpScore, 18);
    }
    vpScore = Math.min(30, vpScore);

    // 3. Polarity flip score (0..15)
    let flipScore = 0;
    if (reactions.isFlip) {
      flipScore = reactions.supportTouches >= 2 && reactions.resistanceTouches >= 2 ? 15 : 10;
    }

    // 4. Multi-timeframe Daily score (0..12)
    let mtfScore = 0;
    let mtfLabel = null;
    if (dailyCtx) {
      const matchedDaily = dailyCtx.levels.find(
        (d) => Math.abs(d.price - center) <= Math.max(halfWidth * 1.5, atr * 0.45),
      );
      if (matchedDaily) {
        mtfScore = matchedDaily.kind === 'Daily POC' ? 12 : matchedDaily.kind === 'Daily Swing' ? 10 : 8;
        mtfLabel = matchedDaily.kind;
      }
    }

    // 5. Psychological round-number bonus (0..8)
    const nearestMajorRound = Math.round(center / 10000) * 10000;
    const nearestStepRound = Math.round(center / roundStep) * roundStep;
    const roundPad = Math.max(halfWidth, atr * 0.25);
    let roundScore = 0;
    let roundLabel = null;
    if (Math.abs(center - nearestMajorRound) <= roundPad) {
      roundScore = 8;
      roundLabel = `$${(nearestMajorRound / 1000).toFixed(0)}k Round`;
    } else if (Math.abs(center - nearestStepRound) <= roundPad) {
      roundScore = 5;
      roundLabel = `$${(nearestStepRound / 1000).toFixed(1).replace(/\.0$/, '')}k Round`;
    }

    const score = Math.min(100, Math.round(structureScore + vpScore + flipScore + mtfScore + roundScore));
    const strength = score >= 70 ? 'Strong' : score >= 48 ? 'Medium' : 'Weak';

    const drivers = [];
    if (reactions.totalTouches >= 2) drivers.push(`${reactions.totalTouches} Touches`);
    else if (hasMajorPivot) drivers.push('Major Swing');
    if (matchesPoc) drivers.push('POC Magnet');
    else if (matchingHvn) drivers.push('Volume Peak (HVN)');
    else if (matchesVah) drivers.push('Value Area High');
    else if (matchesVal) drivers.push('Value Area Low');
    if (reactions.isFlip) drivers.push('S/R Flip');
    if (mtfLabel) drivers.push(mtfLabel);
    if (roundLabel) drivers.push(roundLabel);
    if (drivers.length === 0) drivers.push('Price Reaction');

    return {
      id: `band-${idx}`,
      low,
      high,
      center,
      score,
      strength,
      supportTouches: reactions.supportTouches,
      resistanceTouches: reactions.resistanceTouches,
      totalTouches: reactions.totalTouches,
      isFlip: reactions.isFlip,
      matchesPoc,
      hasHvn: Boolean(matchingHvn),
      hasDailyConfluence: Boolean(mtfLabel),
      drivers,
      breakdown: {
        structure: Math.round(structureScore),
        volumeProfile: Math.round(vpScore),
        flip: Math.round(flipScore),
        mtf: Math.round(mtfScore),
        round: Math.round(roundScore),
      },
    };
  });

  // Remove visually overlapping lower-score bands
  const minSeparation = 0.85 * atr;
  const nonOverlapping = [];
  for (const band of rawBands.toSorted((a, b) => b.score - a.score)) {
    const overlaps = nonOverlapping.some(
      (kept) =>
        Math.abs(kept.center - band.center) < minSeparation ||
        (band.low <= kept.high && band.high >= kept.low),
    );
    if (!overlaps) {
      nonOverlapping.push(band);
    }
  }

  // Classify role & distance relative to live spot price
  const allBands = nonOverlapping.map((band) => {
    let role = 'support';
    let distanceUsd = 0;
    let distancePct = 0;

    if (band.low <= spot && spot <= band.high) {
      role = 'active';
      distanceUsd = 0;
      distancePct = 0;
    } else if (band.high < spot) {
      role = 'support';
      distanceUsd = band.high - spot; // negative
      distancePct = (distanceUsd / spot) * 100;
    } else {
      role = 'resistance';
      distanceUsd = band.low - spot; // positive
      distancePct = (distanceUsd / spot) * 100;
    }

    return { ...band, role, distanceUsd, distancePct };
  });

  const activeBands = allBands.filter((b) => b.role === 'active').toSorted((a, b) => b.score - a.score);
  const activeBand = activeBands[0] ?? null;

  const supportsByNearness = allBands
    .filter((b) => b.role === 'support')
    .toSorted((a, b) => b.high - a.high);
  const resistancesByNearness = allBands
    .filter((b) => b.role === 'resistance')
    .toSorted((a, b) => a.low - b.low);

  // Pick top 4 nearest/strongest on each side (prioritize nearby bands with solid score, capped cleanly)
  const keptSupports = supportsByNearness.slice(0, 4);
  const keptResistances = resistancesByNearness.slice(0, 4);
  const kept = [...(activeBand ? [activeBand] : []), ...keptResistances, ...keptSupports]
    .toSorted((a, b) => b.center - a.center);

  const nearestSupport = keptSupports[0] ?? null;
  const nearestResistance = keptResistances[0] ?? null;

  // Value Area position
  const valueAreaPosition =
    spot > profile.vah ? 'Above Value Area' : spot < profile.val ? 'Below Value Area' : 'Inside Value Area';

  // Detect if live price sits inside a Low-Volume Air Pocket
  const insideLvn = profile.lvns.find((gap) => spot >= gap.low && spot <= gap.high) ?? null;
  const distToPocPct = Math.abs((spot - profile.poc) / spot) * 100;

  let marketStatus;
  if (activeBand) {
    marketStatus = {
      badge: `Inside ${activeBand.strength} Zone`,
      tone: 'active',
      headline: `Price is trading inside an active ${activeBand.strength.toLowerCase()} battleground`,
      detail: `Score ${activeBand.score}/100 (${activeBand.drivers.slice(0, 2).join(' · ')}). Watch for a clean break above or below this band.`,
      valueAreaPosition,
    };
  } else if (nearestSupport && Math.abs(nearestSupport.distancePct) <= 1.5 && nearestSupport.score >= 60) {
    marketStatus = {
      badge: `Near ${nearestSupport.strength} Support`,
      tone: 'support',
      headline: `Approaching ${nearestSupport.strength.toLowerCase()} buyer floor (${Math.abs(nearestSupport.distancePct).toFixed(2)}% below)`,
      detail: `Look for signs of holding or bouncing near the floor before acting.`,
      valueAreaPosition,
    };
  } else if (nearestResistance && Math.abs(nearestResistance.distancePct) <= 1.5 && nearestResistance.score >= 60) {
    marketStatus = {
      badge: `Near ${nearestResistance.strength} Resistance`,
      tone: 'resistance',
      headline: `Approaching ${nearestResistance.strength.toLowerCase()} seller ceiling (+${nearestResistance.distancePct.toFixed(2)}% above)`,
      detail: `Sellers have defended this band before — watch for rejection or breakout confirmation.`,
      valueAreaPosition,
    };
  } else if (insideLvn) {
    marketStatus = {
      badge: 'Low-Volume Gap (LVN)',
      tone: 'warning',
      headline: 'In a thin-volume "air pocket" — price can move fast',
      detail: 'Little BTC changed hands here historically, so swings often travel quickly toward the nearest strong band.',
      valueAreaPosition,
    };
  } else if (distToPocPct <= 0.6) {
    marketStatus = {
      badge: 'Balanced at POC',
      tone: 'poc',
      headline: 'Trading right near the Point of Control (heavy volume magnet)',
      detail: `BTC is hovering around the busiest price level (${valueAreaPosition.toLowerCase()}).`,
      valueAreaPosition,
    };
  } else {
    const supDist = nearestSupport ? `${Math.abs(nearestSupport.distancePct).toFixed(2)}%` : '—';
    const resDist = nearestResistance ? `+${nearestResistance.distancePct.toFixed(2)}%` : '—';
    marketStatus = {
      badge: 'Between Bands',
      tone: 'neutral',
      headline: `Clear room between floor (${supDist} below) and ceiling (${resDist} above)`,
      detail: `${valueAreaPosition} · Watch the nearest green floor and red ceiling for reactions.`,
      valueAreaPosition,
    };
  }

  return {
    spot,
    change24hPct,
    atr,
    profile,
    bands: kept,
    allBands: allBands.toSorted((a, b) => b.center - a.center),
    nearestSupport,
    nearestResistance,
    activeBand,
    marketStatus,
  };
}
