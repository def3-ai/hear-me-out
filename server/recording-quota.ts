import { FREE_TIER_MONTHLY_LIMIT } from "@shared/schema";

export const DEFAULT_RECORDING_TIME_ZONE = "UTC";

export interface CalendarMonthWindow {
  start: Date;
  end: Date;
}

export interface RecordingQuotaUsage {
  used: number;
  limit: number;
  remaining: number | "unlimited";
  canRecord: boolean;
  isPremium: boolean;
  timeZone: string;
  resetAt: Date;
}

export class RecordingLimitReachedError extends Error {
  readonly code = "FREE_RECORDING_LIMIT_REACHED";

  constructor(readonly usage: RecordingQuotaUsage) {
    super("This free account has reached its five recordings for this month.");
    this.name = "RecordingLimitReachedError";
  }
}

export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== "string" || timeZone.length < 1 || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

function localDateKey(timestamp: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(timestamp);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(part => part.type === type)?.value);
  return get("year") * 10_000 + get("month") * 100 + get("day");
}

function firstInstantOfLocalDate(year: number, month: number, day: number, timeZone: string): Date {
  const targetKey = year * 10_000 + month * 100 + day;
  const nominalUtc = Date.UTC(year, month - 1, day);
  let low = nominalUtc - 36 * 60 * 60 * 1000;
  let high = nominalUtc + 36 * 60 * 60 * 1000;

  // Find the first instant whose local calendar date is this date or later.
  // This correctly yields local midnight across offset/DST changes and also
  // handles the uncommon zones that move clocks at midnight.
  while (high - low > 1) {
    const middle = low + Math.floor((high - low) / 2);
    if (localDateKey(middle, timeZone) >= targetKey) high = middle;
    else low = middle;
  }
  return new Date(high);
}

export function getCalendarMonthWindow(now: Date, timeZone: string): CalendarMonthWindow {
  if (!isValidTimeZone(timeZone)) throw new RangeError("Invalid IANA timezone");

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const year = Number(parts.find(part => part.type === "year")?.value);
  const month = Number(parts.find(part => part.type === "month")?.value);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;

  return {
    start: firstInstantOfLocalDate(year, month, 1, timeZone),
    end: firstInstantOfLocalDate(nextYear, nextMonth, 1, timeZone),
  };
}

export function makeRecordingQuotaUsage(args: {
  used: number;
  isPremium: boolean;
  timeZone: string;
  resetAt: Date;
}): RecordingQuotaUsage {
  const used = Math.max(0, Math.floor(args.used));
  const remaining = args.isPremium ? "unlimited" : Math.max(0, FREE_TIER_MONTHLY_LIMIT - used);
  return {
    used,
    limit: FREE_TIER_MONTHLY_LIMIT,
    remaining,
    canRecord: args.isPremium || used < FREE_TIER_MONTHLY_LIMIT,
    isPremium: args.isPremium,
    timeZone: args.timeZone,
    resetAt: args.resetAt,
  };
}
