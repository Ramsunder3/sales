/**
 * dateUtils.js
 * Canonical date and weekday formatting locked to the stall's timezone (Asia/Kolkata).
 * Never derives grouping keys from locale display strings or relative "Today/Yesterday" labels.
 */

export const STALL_TIMEZONE = 'Asia/Kolkata';

const saleDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: STALL_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

const dateOnlyFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: STALL_TIMEZONE,
  day: '2-digit',
  month: 'short',
  year: 'numeric'
});

const shortDateFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: STALL_TIMEZONE,
  day: '2-digit',
  month: 'short'
});

const weekdayLongFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: STALL_TIMEZONE,
  weekday: 'long'
});

const weekdayShortFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: STALL_TIMEZONE,
  weekday: 'short'
});

const timeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: STALL_TIMEZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: true
});

const parseInputDate = (input) => {
  if (!input) return new Date();
  if (input instanceof Date) return input;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return new Date(`${input.trim()}T12:00:00+05:30`);
  }
  const parsed = new Date(input);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

/**
 * Convert any Date or ISO timestamp into canonical YYYY-MM-DD in Asia/Kolkata.
 */
export const toSaleDate = (input = new Date()) => {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.trim())) {
    return input.trim();
  }
  return saleDateFormatter.format(parseInputDate(input));
};

/**
 * Return full weekday name (e.g. "Monday") for a Date, ISO string, or YYYY-MM-DD.
 */
export const getWeekday = (input = new Date()) => {
  return weekdayLongFormatter.format(parseInputDate(input));
};

/**
 * Return short weekday name (e.g. "Mon") for a Date, ISO string, or YYYY-MM-DD.
 */
export const getShortWeekday = (input = new Date()) => {
  return weekdayShortFormatter.format(parseInputDate(input));
};

/**
 * Format date portion as "07 Dec 2026".
 */
export const formatDateOnly = (input = new Date()) => {
  return dateOnlyFormatter.format(parseInputDate(input));
};

/**
 * Format short date + short weekday for compact chips, e.g. "07 Dec · Mon".
 */
export const formatChipDate = (input = new Date()) => {
  const d = parseInputDate(input);
  return `${shortDateFormatter.format(d)} · ${weekdayShortFormatter.format(d)}`;
};

/**
 * Format canonical date + full weekday, e.g. "07 Dec 2026 · Monday".
 */
export const formatSaleDate = (input = new Date()) => {
  const d = parseInputDate(input);
  return `${dateOnlyFormatter.format(d)} · ${weekdayLongFormatter.format(d)}`;
};

/**
 * Format time in Asia/Kolkata, e.g. "02:32 pm".
 */
export const formatTimeOnly = (input = new Date()) => {
  return timeFormatter.format(parseInputDate(input));
};

/**
 * Format full timestamp with weekday for bill cards & receipts, e.g. "Mon, 07 Dec 2026 · 02:32 pm".
 */
export const formatBillTimestamp = (input = new Date()) => {
  const d = parseInputDate(input);
  return `${weekdayShortFormatter.format(d)}, ${dateOnlyFormatter.format(d)} · ${timeFormatter.format(d)}`;
};

/**
 * Step a YYYY-MM-DD saleDate by +/- N days safely in IST.
 */
export const shiftSaleDate = (saleDate, deltaDays) => {
  const base = parseInputDate(toSaleDate(saleDate));
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return toSaleDate(base);
};

export const WEEKDAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday'
];
