import { formatAxisTick, formatTooltipTime } from './time.js';

const FONT_MONO = '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';
const FONT_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const COLORS = {
  bg: '#0c111b',
  grid: 'rgba(148, 163, 184, 0.11)',
  axisText: '#9fb0c7',
  axisBorder: 'rgba(148, 163, 184, 0.25)',
  bull: '#22c55e',
  bullWick: '#4ade80',
  bear: '#f43f5e',
  bearWick: '#fb7185',
  spotLine: '#e2e8f0',
  spotBg: '#1e293b',
  spotText: '#f8fafc',
  poc: '#f59e0b',
  va: '#38bdf8',
  lvnFill: 'rgba(251, 191, 36, 0.055)',
  lvnBorder: 'rgba(251, 191, 36, 0.26)',
  lvnText: '#fcd34d',
  supFillStrong: 'rgba(34, 197, 94, 0.19)',
  supFillMed: 'rgba(34, 197, 94, 0.12)',
  supFillWeak: 'rgba(34, 197, 94, 0.07)',
  supBorder: 'rgba(74, 222, 128, 0.68)',
  supText: '#bbf7d0',
  supBadgeBg: 'rgba(20, 83, 45, 0.88)',
  resFillStrong: 'rgba(244, 63, 94, 0.19)',
  resFillMed: 'rgba(244, 63, 94, 0.12)',
  resFillWeak: 'rgba(244, 63, 94, 0.07)',
  resBorder: 'rgba(251, 113, 133, 0.68)',
  resText: '#fecdd3',
  resBadgeBg: 'rgba(136, 19, 55, 0.88)',
  actFill: 'rgba(245, 158, 11, 0.20)',
  actBorder: 'rgba(251, 191, 36, 0.85)',
  actText: '#fef3c7',
  actBadgeBg: 'rgba(120, 53, 15, 0.92)',
  vpBuyIn: 'rgba(45, 212, 191, 0.56)',
  vpSellIn: 'rgba(251, 113, 133, 0.52)',
  vpBuyOut: 'rgba(45, 212, 191, 0.22)',
  vpSellOut: 'rgba(251, 113, 133, 0.20)',
  crosshair: 'rgba(226, 232, 240, 0.35)',
};

function fmtPrice(value) {
  if (!Number.isFinite(value)) return '—';
  return '$' + Math.round(value).toLocaleString('en-US');
}

function fmtVol(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1000) return `${(value / 1000).toFixed(2)}k BTC`;
  return `${value.toFixed(1)} BTC`;
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export class BtcSRChart {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {HTMLElement} tooltipEl
   */
  constructor(canvas, tooltipEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tooltipEl = tooltipEl;

    this.candles = [];
    this.analysis = null;
    this.gateOverlay = null;
    this.timeframe = '4h';
    this.axisTz = 'SGT';
    this.selectedBandId = null;
    this.layers = {
      bands: true,
      volumeProfile: true,
      pocVa: true,
      lvnGaps: true,
      strongOnly: false,
      gateLevels: false,
    };

    // Viewport indices into this.candles
    this.viewStart = 0;
    this.viewEnd = 0;

    // Layout measurements
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.plot = { left: 12, top: 18, right: 0, bottom: 0, width: 0, height: 0 };

    // Interaction state
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartViewStart = 0;
    this.dragStartViewEnd = 0;
    this.pointerX = null;
    this.pointerY = null;
    this.rafId = 0;

    this._bindEvents();
    this._setupResizeObserver();
  }

  _setupResizeObserver() {
    this.resizeObserver = new ResizeObserver(() => {
      this._measure();
      this.scheduleRender();
    });
    this.resizeObserver.observe(this.canvas.parentElement ?? this.canvas);
    this._measure();
  }

  _measure() {
    const parent = this.canvas.parentElement ?? this.canvas;
    const rect = parent.getBoundingClientRect();
    this.width = Math.max(260, Math.floor(rect.width));
    this.height = Math.max(260, Math.floor(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    const axisRightWidth = this.width < 520 ? 68 : 82;
    const axisBottomHeight = 30;
    this.plot = {
      left: 10,
      top: 16,
      right: this.width - axisRightWidth,
      bottom: this.height - axisBottomHeight,
      width: Math.max(120, this.width - axisRightWidth - 10),
      height: Math.max(120, this.height - axisBottomHeight - 16),
    };
  }

  _bindEvents() {
    const canvas = this.canvas;

    this._onWheel = (e) => {
      if (this.candles.length < 15) return;
      e.preventDefault();
      const count = this.viewEnd - this.viewStart;
      const minCount = 24;
      const maxCount = this.candles.length;
      const zoomFactor = e.deltaY > 0 ? 1.16 : 0.86;
      const nextCount = Math.round(Math.min(maxCount, Math.max(minCount, count * zoomFactor)));
      if (nextCount === count) return;

      const rect = canvas.getBoundingClientRect();
      const relX = Math.min(1, Math.max(0, (e.clientX - rect.left - this.plot.left) / this.plot.width));
      const anchor = this.viewStart + relX * count;

      let start = Math.round(anchor - relX * nextCount);
      let end = start + nextCount;
      if (start < 0) {
        start = 0;
        end = nextCount;
      }
      if (end > maxCount) {
        end = maxCount;
        start = Math.max(0, end - nextCount);
      }
      this.viewStart = start;
      this.viewEnd = end;
      this.scheduleRender();
    };

    this._onPointerDown = (e) => {
      if (this.candles.length === 0) return;
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragStartViewStart = this.viewStart;
      this.dragStartViewEnd = this.viewEnd;
      canvas.setPointerCapture?.(e.pointerId);
      canvas.style.cursor = 'grabbing';
    };

    this._onPointerMove = (e) => {
      const rect = canvas.getBoundingClientRect();
      this.pointerX = e.clientX - rect.left;
      this.pointerY = e.clientY - rect.top;

      if (this.isDragging && this.candles.length > 0) {
        const dx = e.clientX - this.dragStartX;
        const visibleCount = this.dragStartViewEnd - this.dragStartViewStart;
        const chartBodyWidth = this._getCandleAreaWidth();
        const barShift = Math.round((-dx / Math.max(1, chartBodyWidth)) * visibleCount);
        let nextStart = this.dragStartViewStart + barShift;
        let nextEnd = nextStart + visibleCount;
        if (nextStart < 0) {
          nextStart = 0;
          nextEnd = visibleCount;
        }
        if (nextEnd > this.candles.length) {
          nextEnd = this.candles.length;
          nextStart = Math.max(0, nextEnd - visibleCount);
        }
        this.viewStart = nextStart;
        this.viewEnd = nextEnd;
      }
      this.scheduleRender();
    };

    this._onPointerUp = (e) => {
      this.isDragging = false;
      canvas.releasePointerCapture?.(e.pointerId);
      canvas.style.cursor = 'crosshair';
    };

    this._onPointerLeave = () => {
      this.isDragging = false;
      this.pointerX = null;
      this.pointerY = null;
      canvas.style.cursor = 'crosshair';
      this._hideTooltip();
      this.scheduleRender();
    };

    this._onDblClick = () => {
      this.resetZoom();
    };

    canvas.addEventListener('wheel', this._onWheel, { passive: false });
    canvas.addEventListener('pointerdown', this._onPointerDown);
    canvas.addEventListener('pointermove', this._onPointerMove);
    canvas.addEventListener('pointerup', this._onPointerUp);
    canvas.addEventListener('pointerleave', this._onPointerLeave);
    canvas.addEventListener('dblclick', this._onDblClick);
  }

  destroy() {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    const canvas = this.canvas;
    canvas.removeEventListener('wheel', this._onWheel);
    canvas.removeEventListener('pointerdown', this._onPointerDown);
    canvas.removeEventListener('pointermove', this._onPointerMove);
    canvas.removeEventListener('pointerup', this._onPointerUp);
    canvas.removeEventListener('pointerleave', this._onPointerLeave);
    canvas.removeEventListener('dblclick', this._onDblClick);
  }

  setData({ candles, analysis, timeframe }, preserveViewport = false) {
    const prevLength = this.candles.length;
    const tfChanged = this.timeframe !== timeframe;
    this.candles = Array.isArray(candles) ? candles : [];
    this.analysis = analysis;
    this.timeframe = timeframe;

    if (!preserveViewport || tfChanged || prevLength === 0 || this.viewEnd > this.candles.length || this.viewEnd === 0) {
      this.viewStart = 0;
      this.viewEnd = this.candles.length;
    } else if (this.viewEnd === prevLength) {
      const span = this.viewEnd - this.viewStart;
      this.viewEnd = this.candles.length;
      this.viewStart = Math.max(0, this.viewEnd - span);
    }
    this.scheduleRender();
  }

  setLayers(nextLayers) {
    this.layers = { ...this.layers, ...nextLayers };
    this.scheduleRender();
  }

  setAxisTimezone(tz) {
    this.axisTz = tz === 'UTC' ? 'UTC' : 'SGT';
    this.scheduleRender();
  }

  setGateOverlay(overlay) {
    this.gateOverlay = overlay ?? null;
    this.scheduleRender();
  }

  setSelectedBand(bandId) {
    this.selectedBandId = bandId ?? null;
    this.scheduleRender();
  }

  resetZoom() {
    this.viewStart = 0;
    this.viewEnd = this.candles.length;
    this.scheduleRender();
  }

  scheduleRender() {
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      this._render();
    });
  }

  _getProfileWidth() {
    if (!this.layers.volumeProfile) return 0;
    return Math.round(this.plot.width * (this.width < 520 ? 0.2 : 0.18));
  }

  _getCandleAreaWidth() {
    const gap = this.layers.volumeProfile ? 10 : 4;
    return Math.max(60, this.plot.width - this._getProfileWidth() - gap);
  }

  _computePriceRange(visible) {
    let min = Infinity;
    let max = -Infinity;
    for (const c of visible) {
      if (c.low < min) min = c.low;
      if (c.high > max) max = c.high;
    }

    // Keep nearby S/R bands cleanly inside the chart frame
    if (this.analysis && this.layers.bands) {
      const visibleSpan = Math.max(max - min, 1);
      const bands = this._getFilteredBands();
      for (const b of bands) {
        if (b.low >= min - visibleSpan * 0.2 && b.high <= max + visibleSpan * 0.2) {
          if (b.low < min) min = b.low;
          if (b.high > max) max = b.high;
        }
      }
    }

    // Include nearby GATE anchor levels when overlay is active so lines stay visible
    if (this.layers.gateLevels && this.gateOverlay?.available) {
      const visibleSpan = Math.max(max - min, 1);
      const anchors = [
        this.gateOverlay.resistance?.price,
        this.gateOverlay.support?.price,
        this.gateOverlay.invalidation?.price,
      ];
      for (const price of anchors) {
        if (Number.isFinite(price) && price >= min - visibleSpan * 0.28 && price <= max + visibleSpan * 0.28) {
          if (price < min) min = price;
          if (price > max) max = price;
        }
      }
    }

    if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
      const spot = this.analysis?.spot || 100000;
      return { min: spot * 0.95, max: spot * 1.05 };
    }
    const pad = (max - min) * 0.08;
    return { min: min - pad, max: max + pad };
  }

  _getFilteredBands() {
    if (!this.analysis?.bands) return [];
    if (!this.layers.strongOnly) return this.analysis.bands;
    return this.analysis.bands.filter((b) => b.strength === 'Strong' || b.id === this.selectedBandId);
  }

  _render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Background
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    const visible = this.candles.slice(this.viewStart, this.viewEnd);
    if (visible.length === 0 || !this.analysis) {
      ctx.fillStyle = COLORS.axisText;
      ctx.font = `500 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.fillText('Loading live BTC chart…', this.width / 2, this.height / 2);
      ctx.restore();
      this._hideTooltip();
      return;
    }

    const p = this.plot;
    const { min: priceMin, max: priceMax } = this._computePriceRange(visible);
    const priceToY = (price) => p.top + ((priceMax - price) / (priceMax - priceMin)) * p.height;
    const yToPrice = (y) => priceMax - ((y - p.top) / p.height) * (priceMax - priceMin);

    const candleAreaW = this._getCandleAreaWidth();
    const stepX = candleAreaW / Math.max(1, visible.length);
    const indexToX = (i) => p.left + (i + 0.5) * stepX;

    // 1. Gridlines & Price Axis
    this._drawGrid(ctx, priceMin, priceMax, priceToY);

    // Clip to plot box for horizontal layers
    ctx.save();
    ctx.beginPath();
    ctx.rect(p.left, p.top, p.width, p.height);
    ctx.clip();

    // 2. Low-Volume Air Pockets (LVN Gaps)
    if (this.layers.lvnGaps && this.analysis.profile?.lvns?.length) {
      this._drawLvnGaps(ctx, priceToY, candleAreaW);
    }

    // 3. Support / Resistance Bands
    if (this.layers.bands) {
      this._drawSRBands(ctx, priceToY, candleAreaW);
    }

    // 4. Right-Docked Integrated Volume Profile
    if (this.layers.volumeProfile && this.analysis.profile?.bins?.length) {
      this._drawVolumeProfile(ctx, priceToY, priceMin, priceMax);
    }

    // 5. POC & Value Area (VAH / VAL) horizontal reference lines
    if (this.layers.pocVa && this.analysis.profile) {
      this._drawPocVaLines(ctx, priceToY);
    }

    // 6. Candlesticks
    this._drawCandles(ctx, visible, indexToX, priceToY, stepX);

    // 6a. Optional GATE Protocol daily anchor lines (left-edge pills keep zero collision with S/R pills)
    if (this.layers.gateLevels && this.gateOverlay?.available) {
      this._drawGateLines(ctx, priceToY);
    }

    // 6b. S/R Band label pills drawn above candles with collision-free spacing
    if (this.layers.bands) {
      this._drawSRBandPills(ctx, priceToY, candleAreaW);
    }

    // 7. Live Spot dashed horizontal line
    const spotY = priceToY(this.analysis.spot);
    if (spotY >= p.top && spotY <= p.bottom) {
      ctx.save();
      ctx.strokeStyle = COLORS.spotLine;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(p.left, spotY);
      ctx.lineTo(p.right, spotY);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // end plot clip

    // 8. Plot frame separator lines
    ctx.strokeStyle = COLORS.axisBorder;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.right, p.top);
    ctx.lineTo(p.right, p.bottom);
    ctx.moveTo(p.left, p.bottom);
    ctx.lineTo(p.right, p.bottom);
    ctx.stroke();

    // 9. Right-axis pills for POC, VAH, VAL, and Live Spot
    if (this.layers.pocVa && this.analysis.profile) {
      this._drawRightTag(ctx, priceToY(this.analysis.profile.vah), `VAH`, '#083344', '#7dd3fc', 10);
      this._drawRightTag(ctx, priceToY(this.analysis.profile.val), `VAL`, '#083344', '#7dd3fc', 10);
      this._drawRightTag(ctx, priceToY(this.analysis.profile.poc), `POC`, '#78350f', '#fde68a', 10);
    }
    this._drawRightTag(ctx, spotY, fmtPrice(this.analysis.spot), COLORS.spotBg, COLORS.spotText, 11, true);

    // 10. Bottom Time Axis (explicitly labeled SGT or UTC)
    this._drawTimeAxis(ctx, visible, indexToX);

    // 11. Interactive Crosshair & Tooltip
    this._drawCrosshair(ctx, visible, indexToX, yToPrice, stepX);

    ctx.restore();
  }

  _drawGrid(ctx, priceMin, priceMax, priceToY) {
    const p = this.plot;
    const ticks = 6;
    ctx.font = `500 11px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (let i = 0; i <= ticks; i += 1) {
      const ratio = i / ticks;
      const price = priceMin + (priceMax - priceMin) * ratio;
      const y = priceToY(price);
      if (y < p.top + 6 || y > p.bottom - 6) continue;

      ctx.strokeStyle = COLORS.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.left, y);
      ctx.lineTo(p.right, y);
      ctx.stroke();

      ctx.fillStyle = COLORS.axisText;
      ctx.fillText(fmtPrice(price), p.right + 6, y);
    }
  }

  _drawLvnGaps(ctx, priceToY, candleAreaW) {
    const lvns = this.analysis.profile.lvns;
    ctx.save();
    ctx.font = `600 10px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    for (const gap of lvns) {
      const yTop = priceToY(gap.high);
      const yBot = priceToY(gap.low);
      const h = Math.max(2, yBot - yTop);
      if (yBot < this.plot.top || yTop > this.plot.bottom) continue;

      ctx.fillStyle = COLORS.lvnFill;
      ctx.fillRect(this.plot.left, yTop, this.plot.width, h);

      ctx.strokeStyle = COLORS.lvnBorder;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.moveTo(this.plot.left, yTop);
      ctx.lineTo(this.plot.left + candleAreaW, yTop);
      ctx.moveTo(this.plot.left, yBot);
      ctx.lineTo(this.plot.left + candleAreaW, yBot);
      ctx.stroke();
      ctx.setLineDash([]);

      if (h >= 16) {
        ctx.fillStyle = COLORS.lvnText;
        ctx.globalAlpha = 0.78;
        ctx.fillText('LVN AIR POCKET', this.plot.left + 8, yTop + h / 2);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  _drawSRBands(ctx, priceToY, candleAreaW) {
    const bands = this._getFilteredBands();
    ctx.save();

    for (const b of bands) {
      const yTop = priceToY(b.high);
      const yBot = priceToY(b.low);
      const h = Math.max(6, yBot - yTop);
      const isSelected = b.id === this.selectedBandId;

      if (yBot < this.plot.top - 10 || yTop > this.plot.bottom + 10) continue;

      let fill = COLORS.supFillMed;
      let border = COLORS.supBorder;
      let textColor = COLORS.supText;
      let badgeBg = COLORS.supBadgeBg;
      let prefix = '▲ SUP';

      if (b.role === 'resistance') {
        fill = b.strength === 'Strong' ? COLORS.resFillStrong : b.strength === 'Medium' ? COLORS.resFillMed : COLORS.resFillWeak;
        border = COLORS.resBorder;
        textColor = COLORS.resText;
        badgeBg = COLORS.resBadgeBg;
        prefix = '▼ RES';
      } else if (b.role === 'active') {
        fill = COLORS.actFill;
        border = COLORS.actBorder;
        textColor = COLORS.actText;
        badgeBg = COLORS.actBadgeBg;
        prefix = '● ACTIVE';
      } else {
        fill = b.strength === 'Strong' ? COLORS.supFillStrong : b.strength === 'Medium' ? COLORS.supFillMed : COLORS.supFillWeak;
      }

      ctx.fillStyle = fill;
      ctx.fillRect(this.plot.left, yTop, this.plot.width, h);

      ctx.strokeStyle = isSelected ? '#f8fafc' : border;
      ctx.lineWidth = isSelected ? 2 : b.strength === 'Strong' ? 1.3 : 1;
      ctx.setLineDash(b.strength === 'Weak' && !isSelected ? [4, 4] : []);
      ctx.beginPath();
      ctx.moveTo(this.plot.left, yTop);
      ctx.lineTo(this.plot.right, yTop);
      ctx.moveTo(this.plot.left, yBot);
      ctx.lineTo(this.plot.right, yBot);
      ctx.stroke();
      ctx.setLineDash([]);

      // Border lines only here; label pills drawn in a separate foreground pass above candles
    }

    ctx.restore();
  }

  _drawSRBandPills(ctx, priceToY, candleAreaW) {
    const bands = this._getFilteredBands();
    if (bands.length === 0) return;

    const pillH = 15;
    const placed = [];
    ctx.save();
    ctx.font = `700 10px ${FONT_MONO}`;

    // Sort top-to-bottom by y so collision shifting stays cleanly ordered
    const items = bands
      .map((b) => {
        const yTop = priceToY(b.high);
        const yBot = priceToY(b.low);
        const h = Math.max(6, yBot - yTop);
        return { b, yTop, yBot, h, idealY: yTop + (h - pillH) / 2 };
      })
      .filter((it) => it.yBot >= this.plot.top - 10 && it.yTop <= this.plot.bottom + 10)
      .toSorted((a, b) => a.idealY - b.idealY);

    for (const it of items) {
      const b = it.b;
      let border = COLORS.supBorder;
      let textColor = COLORS.supText;
      let badgeBg = COLORS.supBadgeBg;
      let prefix = '▲ SUP';
      if (b.role === 'resistance') {
        border = COLORS.resBorder;
        textColor = COLORS.resText;
        badgeBg = COLORS.resBadgeBg;
        prefix = '▼ RES';
      } else if (b.role === 'active') {
        border = COLORS.actBorder;
        textColor = COLORS.actText;
        badgeBg = COLORS.actBadgeBg;
        prefix = '● ACTIVE';
      }

      const star = b.strength === 'Strong' ? '★' : b.strength === 'Medium' ? '●' : '○';
      const label = `${prefix} ${star} ${b.score}`;
      const textW = ctx.measureText(label).width;
      const pillW = textW + 11;
      const isSelected = b.id === this.selectedBandId;

      const pillX = Math.max(this.plot.left + 6, this.plot.left + candleAreaW - pillW - 4);
      let pillY = Math.min(this.plot.bottom - pillH - 2, Math.max(this.plot.top + 2, it.idealY));

      // Keep pills readable by shifting down slightly if colliding with previous pill
      for (const prev of placed) {
        if (Math.abs(pillY - prev.y) < pillH + 2 && pillX < prev.x + prev.w && pillX + pillW > prev.x) {
          pillY = prev.y + pillH + 2;
        }
      }
      pillY = Math.min(this.plot.bottom - pillH - 2, pillY);
      placed.push({ x: pillX, y: pillY, w: pillW });

      ctx.fillStyle = badgeBg;
      roundRect(ctx, pillX, pillY, pillW, pillH, 4);
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#f8fafc' : border;
      ctx.lineWidth = isSelected ? 1.5 : 0.85;
      ctx.stroke();

      ctx.fillStyle = textColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + 5.5, pillY + pillH / 2 + 0.5);
    }

    ctx.restore();
  }

  _drawVolumeProfile(ctx, priceToY, priceMin, priceMax) {
    const profile = this.analysis.profile;
    const bins = profile.bins;
    const maxVol = bins.reduce((m, b) => Math.max(m, b.total), 0);
    if (maxVol <= 0) return;

    const maxBarWidth = this._getProfileWidth();
    const rightEdge = this.plot.right;

    ctx.save();
    for (const bin of bins) {
      if (bin.high < priceMin || bin.low > priceMax || bin.total <= 0) continue;
      const yTop = priceToY(bin.high);
      const yBot = priceToY(bin.low);
      const barH = Math.max(1.5, yBot - yTop - 0.8);

      const totalW = (bin.total / maxVol) * maxBarWidth;
      const sellW = (bin.sell / bin.total) * totalW;
      const buyW = totalW - sellW;

      const isPoc = bin.index === profile.pocIndex;

      if (isPoc) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.82)';
        ctx.fillRect(rightEdge - totalW, yTop, totalW, barH);
      } else {
        ctx.fillStyle = bin.inValueArea ? COLORS.vpBuyIn : COLORS.vpBuyOut;
        ctx.fillRect(rightEdge - totalW, yTop, buyW, barH);
        ctx.fillStyle = bin.inValueArea ? COLORS.vpSellIn : COLORS.vpSellOut;
        ctx.fillRect(rightEdge - sellW, yTop, sellW, barH);
      }
    }
    ctx.restore();
  }

  _drawPocVaLines(ctx, priceToY) {
    const { poc, vah, val } = this.analysis.profile;
    ctx.save();

    // VAH / VAL dashed cyan lines
    ctx.strokeStyle = COLORS.va;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.1;
    ctx.setLineDash([5, 5]);
    for (const level of [vah, val]) {
      const y = priceToY(level);
      if (y >= this.plot.top && y <= this.plot.bottom) {
        ctx.beginPath();
        ctx.moveTo(this.plot.left, y);
        ctx.lineTo(this.plot.right, y);
        ctx.stroke();
      }
    }

    // POC stronger amber dashed line
    const pocY = priceToY(poc);
    if (pocY >= this.plot.top && pocY <= this.plot.bottom) {
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = COLORS.poc;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(this.plot.left, pocY);
      ctx.lineTo(this.plot.right, pocY);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawGateLines(ctx, priceToY) {
    const g = this.gateOverlay;
    if (!g?.available) return;

    const specs = [
      { anchor: g.resistance, label: 'GATE RES', stroke: '#fb7185', bg: 'rgba(136, 19, 55, 0.94)', text: '#ffe4e6', dash: [8, 4] },
      { anchor: g.support, label: 'GATE SUP', stroke: '#34d399', bg: 'rgba(6, 78, 59, 0.94)', text: '#d1fae5', dash: [8, 4] },
      { anchor: g.invalidation, label: 'GATE INVAL · TRIM', stroke: '#fb923c', bg: 'rgba(124, 45, 18, 0.96)', text: '#ffedd5', dash: [11, 3] },
    ].filter((s) => s.anchor && Number.isFinite(s.anchor.price));

    const pillH = 16;
    const placed = [];
    ctx.save();
    ctx.font = `700 10px ${FONT_MONO}`;

    for (const s of specs) {
      const y = priceToY(s.anchor.price);
      if (y < this.plot.top - 6 || y > this.plot.bottom + 6) continue;

      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = 1.65;
      ctx.setLineDash(s.dash);
      ctx.beginPath();
      ctx.moveTo(this.plot.left, y);
      ctx.lineTo(this.plot.right, y);
      ctx.stroke();
      ctx.setLineDash([]);

      const label = `${s.label} ${fmtPrice(s.anchor.price)}`;
      const pillW = ctx.measureText(label).width + 12;
      const pillX = this.plot.left + 8;
      let pillY = Math.min(this.plot.bottom - pillH - 2, Math.max(this.plot.top + 2, y - pillH / 2));

      for (const prevY of placed) {
        if (Math.abs(pillY - prevY) < pillH + 2) {
          pillY = prevY + pillH + 2;
        }
      }
      pillY = Math.min(this.plot.bottom - pillH - 2, pillY);
      placed.push(pillY);

      ctx.fillStyle = s.bg;
      roundRect(ctx, pillX, pillY, pillW, pillH, 4);
      ctx.fill();
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = s.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + 6, pillY + pillH / 2 + 0.5);
    }

    ctx.restore();
  }

  _drawCandles(ctx, visible, indexToX, priceToY, stepX) {
    const bodyW = Math.max(1.5, Math.min(13, stepX * 0.68));
    for (let i = 0; i < visible.length; i += 1) {
      const c = visible[i];
      const x = indexToX(i);
      const isBull = c.close >= c.open;
      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      // Wick
      ctx.strokeStyle = isBull ? COLORS.bullWick : COLORS.bearWick;
      ctx.lineWidth = stepX >= 4 ? 1.15 : 0.9;
      ctx.beginPath();
      ctx.moveTo(x, yHigh);
      ctx.lineTo(x, yLow);
      ctx.stroke();

      // Body
      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
      ctx.fillStyle = isBull ? COLORS.bull : COLORS.bear;
      ctx.fillRect(x - bodyW / 2, bodyTop, bodyW, bodyH);
    }
  }

  _drawRightTag(ctx, y, label, bg, fg, fontSize = 10, bold = false) {
    const p = this.plot;
    if (!Number.isFinite(y) || y < p.top - 4 || y > p.bottom + 4) return;
    const h = fontSize + 8;
    const clampedY = Math.min(p.bottom - h / 2, Math.max(p.top + h / 2, y));
    ctx.save();
    ctx.font = `${bold ? '700' : '600'} ${fontSize}px ${FONT_MONO}`;
    const w = this.width - p.right - 4;
    // Clear underlying grid tick digits so axis pills never bleed over old numbers
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(p.right + 1, clampedY - h / 2 - 1, w + 3, h + 2);
    ctx.fillStyle = bg;
    roundRect(ctx, p.right + 2, clampedY - h / 2, w, h, 3);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, p.right + 7, clampedY + 0.5);
    ctx.restore();
  }

  _drawTimeAxis(ctx, visible, indexToX) {
    const p = this.plot;
    const isNarrow = this.width < 560;
    const maxLabels = isNarrow ? 3 : 6;
    const stride = Math.max(1, Math.floor(visible.length / maxLabels));
    const minPixelGap = isNarrow ? 92 : 118;

    ctx.save();
    ctx.font = `500 10.5px ${FONT_MONO}`;
    ctx.fillStyle = COLORS.axisText;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const labelY = p.bottom + 15;
    let lastDrawnX = -Infinity;
    for (let i = 0; i < visible.length; i += stride) {
      const x = indexToX(i);
      if (x < p.left + 32 || x > p.right - 38) continue;
      if (x - lastDrawnX < minPixelGap) continue;
      const tick = isNarrow
        ? formatAxisTick(visible[i].time, this.axisTz, '1d')
        : formatAxisTick(visible[i].time, this.axisTz, this.timeframe);
      ctx.fillText(tick, x, labelY);
      lastDrawnX = x;
    }

    // Small TZ pill at bottom-right axis corner for unambiguous timezone attribution
    ctx.fillStyle = '#cbd5e1';
    ctx.font = `700 10px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.fillText(this.axisTz === 'UTC' ? 'UTC' : 'SGT +8', p.right + 6, labelY);
    ctx.restore();
  }

  _drawCrosshair(ctx, visible, indexToX, yToPrice, stepX) {
    const p = this.plot;
    if (
      this.pointerX === null ||
      this.pointerY === null ||
      this.pointerX < p.left ||
      this.pointerX > p.right ||
      this.pointerY < p.top ||
      this.pointerY > p.bottom
    ) {
      this._hideTooltip();
      return;
    }

    const hoveredPrice = yToPrice(this.pointerY);
    const candleAreaW = this._getCandleAreaWidth();
    const rawIdx = Math.floor((this.pointerX - p.left) / Math.max(1, stepX));
    const idx = Math.min(visible.length - 1, Math.max(0, rawIdx));
    const inCandleArea = this.pointerX <= p.left + candleAreaW;
    const snapX = inCandleArea ? indexToX(idx) : this.pointerX;

    ctx.save();
    ctx.strokeStyle = COLORS.crosshair;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(snapX, p.top);
    ctx.lineTo(snapX, p.bottom);
    ctx.moveTo(p.left, this.pointerY);
    ctx.lineTo(p.right, this.pointerY);
    ctx.stroke();
    ctx.restore();

    // Cursor price pill on right axis
    this._drawRightTag(ctx, this.pointerY, fmtPrice(hoveredPrice), '#334155', '#f8fafc', 10, true);

    const candle = visible[idx];
    this._updateTooltip(candle, hoveredPrice, snapX, this.pointerY);
  }

  _updateTooltip(candle, hoveredPrice, x, y) {
    const el = this.tooltipEl;
    if (!el || !candle) return;

    const matchingBand = this.analysis.bands.find((b) => hoveredPrice >= b.low && hoveredPrice <= b.high);
    const dirSymbol = candle.close >= candle.open ? '▲' : '▼';
    const rows = [
      ['Time', formatTooltipTime(candle.time)],
      ['Open / Close', `${fmtPrice(candle.open)} → ${fmtPrice(candle.close)} ${dirSymbol}`],
      ['High / Low', `${fmtPrice(candle.high)} / ${fmtPrice(candle.low)}`],
      ['Volume', fmtVol(candle.volume)],
      ['Cursor', fmtPrice(hoveredPrice)],
    ];
    if (matchingBand) {
      const roleLabel =
        matchingBand.role === 'active'
          ? 'Active Zone'
          : matchingBand.role === 'support'
            ? 'Support Band'
            : 'Resistance Band';
      rows.push(['Band', `${roleLabel} (${matchingBand.strength} · ${matchingBand.score}/100)`]);
    }
    if (this.layers.gateLevels && this.gateOverlay?.available) {
      const gateCandidates = [
        ['GATE RES', this.gateOverlay.resistance?.price],
        ['GATE SUP', this.gateOverlay.support?.price],
        ['GATE INVAL', this.gateOverlay.invalidation?.price],
      ];
      for (const [label, price] of gateCandidates) {
        if (Number.isFinite(price) && Math.abs(hoveredPrice - price) / price <= 0.004) {
          rows.push([label, fmtPrice(price)]);
          break;
        }
      }
    }

    const fragment = document.createDocumentFragment();
    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'tt-row';
      const k = document.createElement('span');
      k.className = 'tt-key';
      k.textContent = label;
      const v = document.createElement('span');
      v.className = 'tt-val';
      v.textContent = value;
      row.append(k, v);
      fragment.append(row);
    }
    el.replaceChildren(fragment);
    el.hidden = false;

    const placeLeft = x > this.plot.left + this.plot.width * 0.56;
    const tipX = placeLeft ? Math.max(8, x - 246) : Math.min(this.width - 250, x + 16);
    const tipY = Math.max(8, Math.min(this.height - 135, y - 16));
    el.style.transform = `translate3d(${Math.round(tipX)}px, ${Math.round(tipY)}px, 0)`;
  }

  _hideTooltip() {
    if (this.tooltipEl) this.tooltipEl.hidden = true;
  }
}
