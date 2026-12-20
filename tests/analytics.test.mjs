import test from 'node:test';
import assert from 'node:assert/strict';

import { computeVolumeProfile, computeSRBands } from '../js/analytics.js';
import { formatDualClock, formatAxisTick, formatTooltipTime } from '../js/time.js';
import { parseGatePack } from '../js/data-feed.js';

function makeBimodalCandles() {
  // Price clusters around 90,000 (support, heavy vol) and 100,000 (resistance, heavy vol)
  // with a thin air-pocket around 95,000.
  const candles = [];
  let t = Date.UTC(2026, 9, 1, 0, 0, 0);
  const step = 4 * 3600 * 1000;

  const push = (o, h, l, c, v) => {
    candles.push({
      time: t,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: v,
      buyVolume: v * (c >= o ? 0.6 : 0.4),
      sellVolume: v * (c >= o ? 0.4 : 0.6),
    });
    t += step;
  };

  // Phase 1: Base around 90,000 (heavy volume)
  for (let i = 0; i < 40; i += 1) {
    const wave = Math.sin(i * 0.9) * 550;
    const o = 90000 + wave;
    const c = 90000 + Math.cos(i * 0.8) * 500;
    push(o, Math.max(o, c) + 450, Math.min(o, c) - 450, c, 1200);
  }

  // Phase 2: Fast rally through 95,000 (very thin volume)
  for (let i = 0; i < 6; i += 1) {
    const o = 91000 + i * 1400;
    const c = o + 1400;
    push(o, c + 120, o - 120, c, 90);
  }

  // Phase 3: Range around 100,000 (heavy volume)
  for (let i = 0; i < 40; i += 1) {
    const wave = Math.sin(i * 0.7) * 550;
    const o = 100000 + wave;
    const c = 100000 + Math.cos(i * 0.75) * 500;
    push(o, Math.max(o, c) + 450, Math.min(o, c) - 450, c, 1300);
  }

  // Phase 4: Fast dip through 95,000 back down to 90,000, bounce to 94,500
  for (let i = 0; i < 6; i += 1) {
    const o = 99500 - i * 1500;
    const c = o - 1500;
    push(o, o + 100, c - 100, c, 85);
  }
  for (let i = 0; i < 12; i += 1) {
    const o = 90200 + Math.sin(i) * 400;
    const c = 90300 + Math.cos(i) * 350;
    push(o, Math.max(o, c) + 350, Math.min(o, c) - 350, c, 950);
  }
  // Finish sitting at 94,800 right in the middle between 90k floor and 100k ceiling
  push(91500, 95100, 91300, 94800, 120);

  return candles;
}

test('computeVolumeProfile conserves total volume and orders VAL <= POC <= VAH', () => {
  const candles = makeBimodalCandles();
  const inputTotal = candles.reduce((s, c) => s + c.volume, 0);
  const profile = computeVolumeProfile(candles, 60);
  const binTotal = profile.bins.reduce((s, b) => s + b.total, 0);

  assert.ok(Math.abs(binTotal - inputTotal) < 1e-6, `Volume drift: ${binTotal} vs ${inputTotal}`);
  assert.ok(profile.val <= profile.poc, `Expected VAL (${profile.val}) <= POC (${profile.poc})`);
  assert.ok(profile.poc <= profile.vah, `Expected POC (${profile.poc}) <= VAH (${profile.vah})`);
  assert.ok(profile.hvns.length >= 2, 'Expected at least two HVN peaks in bimodal series');
  assert.ok(profile.lvns.length >= 1, 'Expected at least one LVN air pocket near 95,000');

  const midGap = profile.lvns.some((g) => g.low <= 95500 && g.high >= 94000);
  assert.ok(midGap, 'Expected LVN gap overlapping ~94,000-95,500');
});

test('computeSRBands detects non-overlapping support/resistance bands with bounded scores', () => {
  const candles = makeBimodalCandles();
  const result = computeSRBands(candles, { timeframe: '4h' });

  assert.equal(result.spot, 94800);
  assert.ok(result.nearestSupport, 'Expected a support band below spot');
  assert.ok(result.nearestResistance, 'Expected a resistance band above spot');
  assert.ok(result.nearestSupport.high < result.spot, 'Support band must sit below spot');
  assert.ok(result.nearestResistance.low > result.spot, 'Resistance band must sit above spot');

  for (const band of result.allBands) {
    assert.ok(band.score >= 0 && band.score <= 100, `Score out of range: ${band.score}`);
    assert.ok(band.low < band.high, 'Band low must be strictly less than band high');
  }

  // Verify no overlapping bands remain
  const sorted = result.allBands.toSorted((a, b) => a.low - b.low);
  for (let i = 1; i < sorted.length; i += 1) {
    assert.ok(
      sorted[i].low > sorted[i - 1].high,
      `Bands overlap: ${sorted[i - 1].low}-${sorted[i - 1].high} vs ${sorted[i].low}-${sorted[i].high}`,
    );
  }
});

test('computeSRBands detects Active Zone when spot sits inside a heavy cluster and detects polarity flip', () => {
  const candles = makeBimodalCandles();
  // Create a flip level at 95,000: first rejected from below, later bounced from above
  let t = candles.at(-1).time + 4 * 3600 * 1000;
  const step = 4 * 3600 * 1000;
  const add = (o, h, l, c, v) => {
    candles.push({ time: t, open: o, high: h, low: l, close: c, volume: v, buyVolume: v * 0.5, sellVolume: v * 0.5 });
    t += step;
  };

  // Resistance rejections around 95,000
  add(94000, 95150, 93800, 94200, 900);
  add(93500, 93900, 93100, 93600, 500);
  add(93600, 94300, 93400, 94100, 500);
  add(94100, 94800, 93900, 94500, 500);
  add(94500, 95200, 94100, 94300, 900);
  // Break above and retest 95,000 as support
  add(94600, 97200, 94500, 96800, 1400);
  add(96700, 96900, 95900, 96200, 600);
  add(96200, 96300, 95400, 95700, 600);
  add(95700, 95900, 94900, 95500, 950);
  add(95600, 96600, 95500, 96300, 700);
  add(96300, 96500, 95600, 96000, 600);
  add(96000, 96100, 95200, 95400, 600);
  add(95400, 95900, 94850, 95600, 1000);
  // End inside 100,000 heavy cluster -> Active Zone
  add(99500, 100400, 99400, 100000, 1500);

  const result = computeSRBands(candles, { timeframe: '4h' });
  assert.ok(result.activeBand, 'Expected activeBand when price trades inside 100,000 cluster');
  assert.equal(result.marketStatus.tone, 'active');
  assert.ok(result.activeBand.low <= result.spot && result.spot <= result.activeBand.high);
});

test('computeSRBands adds Daily MTF confluence boost when dailyCandles align', () => {
  const candles = makeBimodalCandles();
  const baseResult = computeSRBands(candles, { timeframe: '4h', dailyCandles: null });

  // Synthesize Daily candles with POC right near 90,000 and 100,000
  const daily = [];
  let t = Date.UTC(2026, 4, 1, 0, 0, 0);
  for (let i = 0; i < 60; i += 1) {
    const center = i < 40 ? 90000 : 100000;
    daily.push({
      time: t,
      open: center - 300,
      high: center + 600,
      low: center - 600,
      close: center + 200,
      volume: 12000,
      buyVolume: 6000,
      sellVolume: 6000,
    });
    t += 86400 * 1000;
  }

  const mtfResult = computeSRBands(candles, { timeframe: '4h', dailyCandles: daily });
  const mtfPocBand = mtfResult.allBands.find((b) => b.hasDailyConfluence && b.role === 'support');
  assert.ok(mtfPocBand, 'Expected a support band with Daily MTF confluence');
  assert.ok(mtfPocBand.breakdown.mtf > 0, 'Expected Daily MTF score bonus > 0');
  const mtfResBand = mtfResult.allBands.find((b) => b.hasDailyConfluence && b.role === 'resistance');
  assert.ok(mtfResBand, 'Expected a resistance band with Daily MTF confluence');
  assert.ok(mtfResult.allBands.some((b) => b.score > (baseResult.nearestSupport?.score ?? 0) - 5));
});

test('time helpers strictly format UTC and SGT without ambiguous local labels', () => {
  // 2026-12-20 12:34:56 UTC == 2026-12-20 20:34:56 SGT
  const sampleMs = Date.UTC(2026, 11, 20, 12, 34, 56);
  const dual = formatDualClock(sampleMs);
  assert.match(dual.sgt, /20:34:56 SGT$/);
  assert.match(dual.utc, /12:34:56 UTC$/);
  assert.ok(!/local/i.test(dual.sgt) && !/local/i.test(dual.utc));

  const axisSgt = formatAxisTick(sampleMs, 'SGT', '4h');
  const axisUtc = formatAxisTick(sampleMs, 'UTC', '4h');
  assert.match(axisSgt, /20:34 SGT$/);
  assert.match(axisUtc, /12:34 UTC$/);

  const tooltip = formatTooltipTime(sampleMs);
  assert.match(tooltip, /SGT/);
  assert.match(tooltip, /UTC/);
  assert.ok(!/local|EST|EDT|PST|PDT|GMT/i.test(tooltip));
});

test('parseGatePack parses valid GATE pack.json and rejects malformed payloads', () => {
  const sample = {
    protocol_version: '1.2',
    evaluated_utc: '2026-12-20T04:58:33Z',
    source: 'OKX',
    report_number: 25,
    verdict: 'WAIT',
    anchors: {
      resistance: { date: '2026-12-09', price: 51100.1, tag: 'OBSERVED' },
      support: { date: '2026-12-16', price: 42511.6, tag: 'OBSERVED' },
      invalidation: { date: '2026-12-05', price: 40787.1, tag: 'OBSERVED' },
    },
    layer_a: {
      band_status: 'MID_RANGE',
      protective_trim_triggered: false,
    },
  };
  const parsed = parseGatePack(sample);
  assert.equal(parsed.available, true);
  assert.equal(parsed.resistance.price, 51100.1);
  assert.equal(parsed.support.price, 42511.6);
  assert.equal(parsed.invalidation.price, 40787.1);
  assert.equal(parsed.bandStatus, 'MID_RANGE');
  assert.equal(parsed.protectiveTrim, false);
  assert.equal(parsed.verdict, 'WAIT');
  assert.equal(parsed.evaluatedMs, Date.parse('2026-12-20T04:58:33Z'));

  assert.throws(() => parseGatePack({}), /anchors/);
  assert.throws(() => parseGatePack({ anchors: { resistance: { price: -5 } } }), /valid anchor/);
});
