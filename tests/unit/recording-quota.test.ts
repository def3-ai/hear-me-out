import assert from "node:assert/strict";
import test from "node:test";
import {
  getCalendarMonthWindow,
  isValidTimeZone,
  makeRecordingQuotaUsage,
} from "../../server/recording-quota";
import { normalizeFreeRecordingCmsContent } from "../../shared/free-recording-copy";

test("calendar-month windows reset at the account's local month boundary", () => {
  const window = getCalendarMonthWindow(new Date("2026-02-01T05:59:59.999Z"), "America/Chicago");
  assert.equal(window.start.toISOString(), "2026-01-01T06:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-02-01T06:00:00.000Z");

  const afterReset = getCalendarMonthWindow(new Date("2026-02-01T06:00:00.000Z"), "America/Chicago");
  assert.equal(afterReset.start.toISOString(), "2026-02-01T06:00:00.000Z");
  assert.equal(afterReset.end.toISOString(), "2026-03-01T06:00:00.000Z");
});

test("calendar-month windows account for daylight-saving transitions", () => {
  const chicagoMarch = getCalendarMonthWindow(new Date("2026-03-15T12:00:00Z"), "America/Chicago");
  assert.equal(chicagoMarch.start.toISOString(), "2026-03-01T06:00:00.000Z");
  assert.equal(chicagoMarch.end.toISOString(), "2026-04-01T05:00:00.000Z");
  assert.equal((chicagoMarch.end.getTime() - chicagoMarch.start.getTime()) / 3_600_000, 743);

  const sydneyApril = getCalendarMonthWindow(new Date("2026-04-15T12:00:00Z"), "Australia/Sydney");
  assert.equal(sydneyApril.start.toISOString(), "2026-03-31T13:00:00.000Z");
  assert.equal(sydneyApril.end.toISOString(), "2026-04-30T14:00:00.000Z");
  assert.equal((sydneyApril.end.getTime() - sydneyApril.start.getTime()) / 3_600_000, 721);
});

test("a DST month boundary keeps its local reset instant after UTC enters the next month", () => {
  const newYorkMarch = getCalendarMonthWindow(new Date("2025-04-01T03:30:00.000Z"), "America/New_York");
  assert.equal(newYorkMarch.start.toISOString(), "2025-03-01T05:00:00.000Z");
  assert.equal(newYorkMarch.end.toISOString(), "2025-04-01T04:00:00.000Z");
  assert.equal((newYorkMarch.end.getTime() - newYorkMarch.start.getTime()) / 3_600_000, 743);
});

test("free usage stops at five while Premium remains unlimited", () => {
  const base = {
    timeZone: "UTC",
    resetAt: new Date("2026-02-01T00:00:00Z"),
    used: 4,
    isPremium: false,
  };
  assert.deepEqual(makeRecordingQuotaUsage(base), {
    used: 4,
    limit: 5,
    remaining: 1,
    canRecord: true,
    isPremium: false,
    timeZone: "UTC",
    resetAt: new Date("2026-02-01T00:00:00Z"),
  });
  assert.equal(makeRecordingQuotaUsage({ ...base, used: 5 }).canRecord, false);
  assert.equal(makeRecordingQuotaUsage({ ...base, used: 5, isPremium: true }).canRecord, true);
  assert.equal(makeRecordingQuotaUsage({ ...base, used: 5, isPremium: true }).remaining, "unlimited");
});

test("invalid account timezones are rejected and usage calculation falls back only before validation", () => {
  assert.equal(isValidTimeZone("America/Chicago"), true);
  assert.equal(isValidTimeZone("Not/A_Timezone"), false);
  assert.throws(() => getCalendarMonthWindow(new Date(), "Not/A_Timezone"), RangeError);
});

test("saved landing content corrects free recording claims without changing Premium claims", () => {
  const normalized = normalizeFreeRecordingCmsContent(
    [{
      title: "Completely Free. No Limits. No Catch.",
      description: "Unlimited voice recordings for every free account.",
      features: [{ text: "Unlimited voice recordings" }],
    }],
    [
      { title: "Voice Recording", desc: "Unlimited voice recordings" },
      { title: "Premium", desc: "Unlimited recordings" },
    ],
  );

  assert.deepEqual(normalized.heroSlides, [{
    title: "Start free — 5 recordings a month, no credit card.",
    description: "5 voice recordings per month for every free account.",
    features: [{ text: "5 voice recordings per month" }],
  }]);
  assert.deepEqual(normalized.featuresContent, [
    { title: "Voice Recording", desc: "5 voice recordings per month" },
    { title: "Premium", desc: "Unlimited recordings" },
  ]);
});

test("mixed Free and Premium copy corrects only the Free recording claim", () => {
  const normalized = normalizeFreeRecordingCmsContent(
    [],
    [{
      title: "Free and Premium plans",
      desc: "Unlimited voice recordings for every Free account; Premium includes unlimited recordings.",
    }],
  );

  assert.deepEqual(normalized.featuresContent, [{
    title: "Free and Premium plans",
    desc: "5 voice recordings per month for every Free account; Premium includes unlimited recordings.",
  }]);
});
