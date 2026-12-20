/**
 * Strict UTC and SGT (Asia/Singapore, UTC+8) timestamp formatting helpers.
 * Never relies on browser/OS default local timezone or emits ambiguous "local" labels.
 */

const SGT_TZ = 'Asia/Singapore';
const UTC_TZ = 'UTC';

const sgtClockFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: SGT_TZ,
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const utcClockFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: UTC_TZ,
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const sgtDateTimeYearFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: SGT_TZ,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const utcDateTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: UTC_TZ,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const utcDateOnlyFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: UTC_TZ,
  day: '2-digit',
  month: 'short',
});

const sgtDateOnlyFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: SGT_TZ,
  day: '2-digit',
  month: 'short',
});

const sgtAxisIntradayFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: SGT_TZ,
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const utcAxisIntradayFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: UTC_TZ,
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function normalizeParts(formatted) {
  // Intl en-GB can occasionally produce "24:xx" on midnight edge cases in some runtimes
  return formatted.replace(/\b24:/g, '00:').replace(',', '');
}

/**
 * Formats a timestamp into dual SGT (UTC+8) and UTC live clock strings.
 * @param {number} ms Epoch milliseconds
 * @returns {{ sgt: string, utc: string }}
 */
export function formatDualClock(ms) {
  const date = new Date(ms);
  return {
    sgt: `${normalizeParts(sgtClockFmt.format(date))} SGT`,
    utc: `${normalizeParts(utcClockFmt.format(date))} UTC`,
  };
}

/**
 * Formats a compact chart X-axis tick explicitly pinned to SGT or UTC.
 * @param {number} ms Epoch milliseconds
 * @param {'SGT'|'UTC'} tz Display timezone
 * @param {'1h'|'4h'|'1d'|'1w'} timeframe Active chart timeframe
 * @returns {string}
 */
export function formatAxisTick(ms, tz, timeframe) {
  const date = new Date(ms);
  const useUtc = tz === 'UTC';
  const label = useUtc ? 'UTC' : 'SGT';

  if (timeframe === '1d' || timeframe === '1w') {
    const str = (useUtc ? utcDateOnlyFmt : sgtDateOnlyFmt).format(date);
    return `${str}`;
  }
  const str = normalizeParts((useUtc ? utcAxisIntradayFmt : sgtAxisIntradayFmt).format(date));
  return `${str} ${label}`;
}

/**
 * Formats a full candle tooltip timestamp showing both SGT (UTC+8) and UTC.
 * @param {number} ms Epoch milliseconds
 * @returns {string}
 */
export function formatTooltipTime(ms) {
  const date = new Date(ms);
  const sgtStr = normalizeParts(sgtDateTimeYearFmt.format(date));
  const utcStr = normalizeParts(utcDateTimeFmt.format(date));
  return `${sgtStr} SGT · ${utcStr} UTC`;
}
