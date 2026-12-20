import { fetchDashboardData, fetchGateOverlay } from './data-feed.js';
import { computeSRBands } from './analytics.js';
import { BtcSRChart } from './chart.js';
import { formatDualClock } from './time.js';

const AUTO_REFRESH_MS = 30_000;

const state = {
  timeframe: '4h',
  limit: 200,
  axisTz: 'SGT',
  selectedBandId: null,
  layers: {
    bands: true,
    volumeProfile: true,
    pocVa: true,
    lvnGaps: true,
    strongOnly: false,
    gateLevels: false,
  },
  candles: [],
  analysis: null,
  gateOverlay: null,
  gateError: null,
  gateLoading: false,
  source: '',
  lastFetchedAt: null,
  abortController: null,
  refreshTimer: null,
};

const els = {
  sourceBadge: document.getElementById('sourceBadge'),
  spotPrice: document.getElementById('spotPrice'),
  spotChange: document.getElementById('spotChange'),
  dualClock: document.getElementById('dualClock'),
  lookbackSelect: document.getElementById('lookbackSelect'),
  refreshBtn: document.getElementById('refreshBtn'),
  guideBtn: document.getElementById('guideBtn'),
  closeGuideBtn: document.getElementById('closeGuideBtn'),
  guideDialog: document.getElementById('guideDialog'),
  errorBanner: document.getElementById('errorBanner'),
  errorText: document.getElementById('errorText'),
  retryBtn: document.getElementById('retryBtn'),
  statusBadge: document.getElementById('statusBadge'),
  statusHeadline: document.getElementById('statusHeadline'),
  statusDetail: document.getElementById('statusDetail'),
  supRange: document.getElementById('supRange'),
  supDistance: document.getElementById('supDistance'),
  supStrength: document.getElementById('supStrength'),
  supDrivers: document.getElementById('supDrivers'),
  resRange: document.getElementById('resRange'),
  resDistance: document.getElementById('resDistance'),
  resStrength: document.getElementById('resStrength'),
  resDrivers: document.getElementById('resDrivers'),
  vpPoc: document.getElementById('vpPoc'),
  vpVah: document.getElementById('vpVah'),
  vpVal: document.getElementById('vpVal'),
  vpPosition: document.getElementById('vpPosition'),
  resetZoomBtn: document.getElementById('resetZoomBtn'),
  ladderBody: document.getElementById('ladderBody'),
  lastUpdated: document.getElementById('lastUpdated'),
  gateStrip: document.getElementById('gateStrip'),
  canvas: document.getElementById('btcChartCanvas'),
  tooltip: document.getElementById('chartTooltip'),
};

const chart = new BtcSRChart(els.canvas, els.tooltip);

function fmtUsd(value, showSign = false) {
  if (!Number.isFinite(value)) return '—';
  const abs = '$' + Math.abs(Math.round(value)).toLocaleString('en-US');
  if (showSign) {
    if (value > 0) return `+${abs}`;
    if (value < 0) return `-${abs}`;
  }
  return value < 0 ? `-${abs}` : abs;
}

function fmtPct(value, showSign = true) {
  if (!Number.isFinite(value)) return '—';
  const sign = showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

function fmtRange(band) {
  if (!band) return 'None in range';
  return `${fmtUsd(band.low)} – ${fmtUsd(band.high)}`;
}

function strengthLabel(band) {
  if (!band) return '—';
  const icon = band.strength === 'Strong' ? '★' : band.strength === 'Medium' ? '●' : '○';
  return `${icon} ${band.strength} · ${band.score}/100`;
}

function applyStrengthClass(el, band) {
  el.classList.remove('is-strong', 'is-medium');
  if (!band) return;
  if (band.strength === 'Strong') el.classList.add('is-strong');
  else if (band.strength === 'Medium') el.classList.add('is-medium');
}

function renderDriverChips(container, drivers) {
  if (!Array.isArray(drivers) || drivers.length === 0) {
    container.replaceChildren();
    return;
  }
  const nodes = drivers.slice(0, 3).map((label) => {
    const span = document.createElement('span');
    span.className = 'driver-chip';
    span.textContent = label;
    return span;
  });
  container.replaceChildren(...nodes);
}

function updateLiveClock() {
  const { sgt, utc } = formatDualClock(Date.now());
  els.dualClock.textContent = `${sgt} · ${utc}`;
}

function renderHeaderAndSummary(analysis) {
  els.sourceBadge.textContent = `● Live · ${state.source}`;
  els.sourceBadge.className = 'pill pill-live';

  els.spotPrice.textContent = fmtUsd(analysis.spot);
  const up = analysis.change24hPct >= 0;
  els.spotChange.textContent = `${up ? '▲' : '▼'} ${fmtPct(analysis.change24hPct)} (24h)`;
  els.spotChange.className = `spot-change ${up ? 'is-up' : 'is-down'}`;

  // Status card
  const st = analysis.marketStatus;
  els.statusBadge.textContent = st.badge;
  els.statusBadge.className = `status-badge tone-${st.tone}`;
  els.statusHeadline.textContent = st.headline;
  els.statusDetail.textContent = st.detail;

  // Support card
  const sup = analysis.nearestSupport;
  if (sup) {
    els.supRange.textContent = fmtRange(sup);
    els.supDistance.textContent = `${fmtPct(sup.distancePct)} (${fmtUsd(sup.distanceUsd, true)})`;
    els.supStrength.textContent = strengthLabel(sup);
    applyStrengthClass(els.supStrength, sup);
    renderDriverChips(els.supDrivers, sup.drivers);
  } else {
    els.supRange.textContent = 'No floor below';
    els.supDistance.textContent = 'Price is near lookback low';
    els.supStrength.textContent = '—';
    applyStrengthClass(els.supStrength, null);
    renderDriverChips(els.supDrivers, []);
  }

  // Resistance card
  const res = analysis.nearestResistance;
  if (res) {
    els.resRange.textContent = fmtRange(res);
    els.resDistance.textContent = `${fmtPct(res.distancePct)} (${fmtUsd(res.distanceUsd, true)})`;
    els.resStrength.textContent = strengthLabel(res);
    applyStrengthClass(els.resStrength, res);
    renderDriverChips(els.resDrivers, res.drivers);
  } else {
    els.resRange.textContent = 'No ceiling above';
    els.resDistance.textContent = 'Price is near lookback high';
    els.resStrength.textContent = '—';
    applyStrengthClass(els.resStrength, null);
    renderDriverChips(els.resDrivers, []);
  }

  // Volume Profile card
  els.vpPoc.textContent = fmtUsd(analysis.profile.poc);
  els.vpVah.textContent = fmtUsd(analysis.profile.vah);
  els.vpVal.textContent = fmtUsd(analysis.profile.val);
  els.vpPosition.textContent = st.valueAreaPosition;

  if (state.lastFetchedAt) {
    const { sgt, utc } = formatDualClock(state.lastFetchedAt);
    els.lastUpdated.textContent = `Updated: ${sgt} · ${utc}`;
  }
}

function createBandRow(band) {
  const tr = document.createElement('tr');
  tr.className = 'band-row';
  tr.tabIndex = 0;
  tr.dataset.bandId = band.id;
  if (band.id === state.selectedBandId) tr.classList.add('is-selected');

  // Role badge
  const tdRole = document.createElement('td');
  const badge = document.createElement('span');
  badge.className = `role-badge role-${band.role}`;
  badge.textContent =
    band.role === 'active'
      ? '● Active Zone'
      : band.role === 'resistance'
        ? '▼ Resistance'
        : '▲ Support';
  tdRole.append(badge);

  // Price range
  const tdRange = document.createElement('td');
  tdRange.className = 'mono-cell';
  tdRange.textContent = fmtRange(band);

  // Distance
  const tdDist = document.createElement('td');
  tdDist.className = 'mono-cell';
  tdDist.textContent =
    band.role === 'active'
      ? 'Inside now'
      : `${fmtPct(band.distancePct)} (${fmtUsd(band.distanceUsd, true)})`;

  // Strength
  const tdStr = document.createElement('td');
  const pill = document.createElement('span');
  pill.className = 'strength-pill';
  applyStrengthClass(pill, band);
  pill.textContent = strengthLabel(band);
  tdStr.append(pill);

  // Drivers
  const tdDrv = document.createElement('td');
  const wrap = document.createElement('div');
  wrap.className = 'driver-row';
  for (const drv of band.drivers) {
    const chip = document.createElement('span');
    chip.className = 'driver-chip';
    chip.textContent = drv;
    wrap.append(chip);
  }
  tdDrv.append(wrap);

  tr.append(tdRole, tdRange, tdDist, tdStr, tdDrv);

  const toggleSelect = () => {
    state.selectedBandId = state.selectedBandId === band.id ? null : band.id;
    chart.setSelectedBand(state.selectedBandId);
    renderLadder(state.analysis);
  };

  tr.addEventListener('click', toggleSelect);
  tr.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleSelect();
    }
  });

  return tr;
}

function createSpotDividerRow(spot) {
  const tr = document.createElement('tr');
  tr.className = 'spot-divider-row';
  const td = document.createElement('td');
  td.colSpan = 5;
  td.textContent = `● Live BTC Price: ${fmtUsd(spot)}  (Red ceilings above · Green floors below)`;
  tr.append(td);
  return tr;
}

function renderLadder(analysis) {
  if (!analysis || !analysis.bands || analysis.bands.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 5;
    td.className = 'empty-cell';
    td.textContent = 'No support or resistance bands detected for the current view.';
    tr.append(td);
    els.ladderBody.replaceChildren(tr);
    return;
  }

  const rows = [];
  let spotInserted = false;
  const sorted = analysis.bands.toSorted((a, b) => b.center - a.center);

  for (const band of sorted) {
    if (!spotInserted && band.role !== 'resistance') {
      if (band.role !== 'active') {
        rows.push(createSpotDividerRow(analysis.spot));
        spotInserted = true;
      } else {
        rows.push(createBandRow(band));
        spotInserted = true;
        continue;
      }
    }
    rows.push(createBandRow(band));
  }
  if (!spotInserted) {
    rows.push(createSpotDividerRow(analysis.spot));
  }

  els.ladderBody.replaceChildren(...rows);
}

function showError(message) {
  els.errorText.textContent = message;
  els.errorBanner.hidden = false;
  if (!state.analysis) {
    els.sourceBadge.textContent = 'Feed unavailable';
    els.sourceBadge.className = 'pill pill-muted';
  }
}

function clearError() {
  els.errorBanner.hidden = true;
}

async function loadData(preserveViewport = false) {
  state.abortController?.abort();
  const controller = new AbortController();
  state.abortController = controller;

  els.refreshBtn.disabled = true;
  els.refreshBtn.textContent = '↻ Syncing…';

  try {
    const { candles, dailyCandles, source, fetchedAt } = await fetchDashboardData(
      state.timeframe,
      state.limit,
      controller.signal,
    );

    if (controller.signal.aborted) return;

    state.candles = candles;
    state.source = source;
    state.lastFetchedAt = fetchedAt;
    state.analysis = computeSRBands(candles, {
      timeframe: state.timeframe,
      dailyCandles,
      numBins: state.limit >= 300 ? 84 : 72,
    });

    if (state.selectedBandId && !state.analysis.bands.some((b) => b.id === state.selectedBandId)) {
      state.selectedBandId = null;
      chart.setSelectedBand(null);
    }

    clearError();
    renderHeaderAndSummary(state.analysis);
    renderLadder(state.analysis);
    renderGateStrip();
    chart.setData(
      { candles: state.candles, analysis: state.analysis, timeframe: state.timeframe },
      preserveViewport,
    );
  } catch (err) {
    if (controller.signal.aborted || err?.name === 'AbortError') return;
    console.error('[BTC S/R Bands] Data fetch failed:', err);
    showError('Could not reach public BTC feeds right now. Check your connection and click Retry.');
  } finally {
    if (state.abortController === controller) {
      els.refreshBtn.disabled = false;
      els.refreshBtn.textContent = '↻ Refresh';
    }
  }
}

function findGateBandMatch(price, bands) {
  if (!Number.isFinite(price) || !Array.isArray(bands)) return null;
  for (const b of bands) {
    const pad = Math.max((b.high - b.low) * 0.25, price * 0.004);
    if (price >= b.low - pad && price <= b.high + pad) return b;
  }
  return null;
}

function renderGateStrip() {
  const el = els.gateStrip;
  if (!el) return;
  if (!state.layers.gateLevels) {
    el.hidden = true;
    return;
  }

  el.hidden = false;
  el.classList.remove('is-alert');

  if (state.gateLoading && !state.gateOverlay) {
    const span = document.createElement('span');
    span.className = 'gate-time';
    span.style.marginLeft = '0';
    span.textContent = 'Loading GATE Protocol daily anchors…';
    el.replaceChildren(span);
    return;
  }

  if (state.gateError && !state.gateOverlay) {
    const span = document.createElement('span');
    span.className = 'gate-badge';
    span.textContent = '⚠ GATE unavailable — live chart unaffected';
    el.replaceChildren(span);
    return;
  }

  const g = state.gateOverlay;
  if (!g?.available) {
    el.hidden = true;
    return;
  }

  if (g.protectiveTrim || g.bandStatus === 'BELOW_INVAL') {
    el.classList.add('is-alert');
  }

  const parts = [];
  const badge = document.createElement('span');
  badge.className = 'gate-badge';
  const ver = g.protocolVersion ? `v${g.protocolVersion} ` : '';
  badge.textContent = `⊕ GATE ${ver}· ${g.bandStatus} · Verdict: ${g.verdict}`;
  parts.push(badge);

  const addKv = (label, anchor, cls) => {
    if (!anchor) return;
    const span = document.createElement('span');
    span.className = `gate-kv ${cls}`;
    span.textContent = `${label} ${fmtUsd(anchor.price)}`;
    parts.push(span);
  };
  addKv('RES', g.resistance, 'gate-res');
  addKv('SUP', g.support, 'gate-sup');
  addKv('INVAL', g.invalidation, 'gate-inval');

  // Check instant confluence with our live S/R bands
  const bands = state.analysis?.bands ?? [];
  const matches = [];
  const supMatch = g.support ? findGateBandMatch(g.support.price, bands) : null;
  const resMatch = g.resistance ? findGateBandMatch(g.resistance.price, bands) : null;
  if (supMatch) matches.push(`SUP aligns w/ ${supMatch.strength} band`);
  if (resMatch) matches.push(`RES aligns w/ ${resMatch.strength} band`);
  if (matches.length > 0) {
    const m = document.createElement('span');
    m.className = 'gate-match';
    m.textContent = `★ ${matches.join(' · ')}`;
    parts.push(m);
  }

  if (g.evaluatedMs) {
    const { sgt, utc } = formatDualClock(g.evaluatedMs);
    const t = document.createElement('span');
    t.className = 'gate-time';
    t.textContent = `GATE eval: ${sgt} · ${utc}`;
    parts.push(t);
  }

  el.replaceChildren(...parts);
}

async function loadGateOverlay() {
  state.gateLoading = true;
  state.gateError = null;
  renderGateStrip();
  try {
    const overlay = await fetchGateOverlay();
    state.gateOverlay = overlay;
    chart.setGateOverlay(overlay);
  } catch (err) {
    console.warn('[BTC S/R Bands] GATE overlay unavailable:', err);
    state.gateError = err.message;
  } finally {
    state.gateLoading = false;
    renderGateStrip();
  }
}

function scheduleAutoRefresh() {
  clearInterval(state.refreshTimer);
  state.refreshTimer = setInterval(() => {
    if (!document.hidden) {
      loadData(true);
      if (state.layers.gateLevels) loadGateOverlay();
    }
  }, AUTO_REFRESH_MS);
}

function wireControls() {
  // Timeframe switcher
  const tfButtons = document.querySelectorAll('[data-tf]');
  for (const btn of tfButtons) {
    btn.addEventListener('click', () => {
      const tf = btn.dataset.tf;
      if (tf === state.timeframe) return;
      state.timeframe = tf;
      state.selectedBandId = null;
      chart.setSelectedBand(null);
      for (const b of tfButtons) {
        const active = b.dataset.tf === tf;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      loadData(false);
    });
  }

  // Axis timezone toggle (SGT / UTC)
  const tzButtons = document.querySelectorAll('[data-tz]');
  for (const btn of tzButtons) {
    btn.addEventListener('click', () => {
      const tz = btn.dataset.tz;
      if (tz === state.axisTz) return;
      state.axisTz = tz;
      for (const b of tzButtons) {
        const active = b.dataset.tz === tz;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      }
      chart.setAxisTimezone(tz);
    });
  }

  // Lookback selector
  els.lookbackSelect.addEventListener('change', () => {
    state.limit = Number(els.lookbackSelect.value) || 200;
    state.selectedBandId = null;
    chart.setSelectedBand(null);
    loadData(false);
  });

  // Layer toggles
  const layerChips = document.querySelectorAll('[data-layer]');
  for (const chip of layerChips) {
    chip.addEventListener('click', () => {
      const key = chip.dataset.layer;
      state.layers[key] = !state.layers[key];
      chip.classList.toggle('is-on', state.layers[key]);
      chip.setAttribute('aria-pressed', String(state.layers[key]));
      chart.setLayers({ [key]: state.layers[key] });
      if (key === 'gateLevels') {
        renderGateStrip();
        if (state.layers.gateLevels && !state.gateOverlay && !state.gateLoading) {
          loadGateOverlay();
        }
      }
    });
  }

  els.refreshBtn.addEventListener('click', () => {
    loadData(true);
    if (state.layers.gateLevels) loadGateOverlay();
  });
  els.retryBtn.addEventListener('click', () => loadData(false));
  els.resetZoomBtn.addEventListener('click', () => chart.resetZoom());

  // Accessible Guide Dialog with light-dismiss fallback
  els.guideBtn.addEventListener('click', () => {
    els.guideDialog.showModal();
  });
  els.closeGuideBtn.addEventListener('click', () => {
    els.guideDialog.close();
  });
  els.guideDialog.addEventListener('click', (e) => {
    if (e.target === els.guideDialog) {
      els.guideDialog.close();
    }
  });

  // Refresh immediately when returning to a hidden tab
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (!state.lastFetchedAt || Date.now() - state.lastFetchedAt > AUTO_REFRESH_MS)) {
      loadData(true);
    }
  });
}

function init() {
  updateLiveClock();
  setInterval(updateLiveClock, 1000);
  wireControls();
  loadData(false);
  scheduleAutoRefresh();
}

init();
