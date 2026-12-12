// The Event Pass's dates as a customer reads them (plan 2026-12-06 Task C2b): one finished line per state, in four languages.
//
// Where the expected values come from: the English lines are the sentences the owner approved on 2026-12-08, typed here word for word.
// The figures in them (30, 90, 7) are NOT typed: they are read from lib/event-pass-window.ts, so a change there moves the sentences, and
// the tests build their instants from the same constants, so the boundaries move with them. The other languages are held to their own
// declared plural words, the formatted date and the absence of a stray `{token}`.
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural } from "@/lib/i18n-runtime";
import {
  PASS_ENDING_SOON_DAYS,
  PASS_SAFETY_STOP_DAYS,
  PASS_WINDOW_DAYS,
  passStatusOfRow,
  type PassStatus,
} from "@/lib/event-pass-window";
import { passLine, passLineText, passPurchaseWhen } from "@/lib/event-pass-dates";

const EN = enUi as unknown as Dict;
const dictOf = (loc: Locale): Dict =>
  loc === "en" ? EN : { ...EN, ...({ es: esUi, fr: frUi, nl: nlUi }[loc] as unknown as Dict) };
const LOCALES: Locale[] = ["en", "es", "fr", "nl"];

const DAY = 24 * 3_600_000;
/** The approved page's own example: bought on 8 Dec 2026, first match on 12 Dec, so the 30 days end on 11 Jan 2027 at 10:05. */
const FIRST_MATCH = new Date("2026-12-12T10:05:00.000Z");
const ENDS = new Date(FIRST_MATCH.getTime() + PASS_WINDOW_DAYS * DAY);
const BOUGHT = new Date("2026-12-08T09:00:00.000Z");
const STOPS = new Date(BOUGHT.getTime() + PASS_SAFETY_STOP_DAYS * DAY);
const NOW = new Date("2026-12-20T12:00:00.000Z");

const waiting: PassStatus = { kind: "waiting", stopsAt: STOPS };
const running: PassStatus = { kind: "running", endsAt: ENDS };
const ended: PassStatus = { kind: "ended", endedAt: ENDS };

const line = (status: PassStatus, over: { locale?: Locale; tz?: string; now?: Date } = {}) =>
  passLine({ dict: dictOf(over.locale ?? "en"), locale: over.locale ?? "en", tz: over.tz ?? "UTC", status, now: over.now ?? NOW });

describe("the pass line, English: the approved sentences", () => {
  it("waiting names the latest end and says the clock starts at the first match", () => {
    const l = line(waiting)!;
    expect(l.phase).toBe("waiting");
    expect(l.soon).toBe(false);
    // 8 Dec 2026 + the stop. The "30 days" are the window figure, never typed in the sentence's source.
    expect(passLineText(l)).toBe(`Your ${PASS_WINDOW_DAYS} days start at the first match. The pass ends 8 Mar 2027 at the latest.`);
    // The first sentence is the emphasised one on the approved page, the date is not.
    expect(l.segments.filter((s) => s.strong).map((s) => s.text)).toEqual([`Your ${PASS_WINDOW_DAYS} days start at the first match.`]);
  });

  it("running prints the date and the time, the date emphasised", () => {
    const l = line(running)!;
    expect(l.phase).toBe("running");
    expect(l.soon).toBe(false);
    expect(passLineText(l)).toBe("Ends 11 Jan 2027, 10:05");
    expect(l.segments.filter((s) => s.strong).map((s) => s.text)).toEqual(["11 Jan 2027, 10:05"]);
  });

  it("the last days say that nothing is deleted when it ends", () => {
    const l = line(running, { now: new Date(ENDS.getTime() - 3 * DAY) })!;
    expect(l.soon).toBe(true);
    expect(passLineText(l)).toBe("Ends 11 Jan 2027, 10:05. Nothing is deleted when it ends.");
    expect(l.segments.filter((s) => s.strong).map((s) => s.text)).toEqual(["11 Jan 2027, 10:05"]);
  });

  it("an ended pass says nothing is deleted, names the day it ended and that the plan's limits apply again", () => {
    const l = line(ended)!;
    expect(l.phase).toBe("ended");
    expect(l.soon).toBe(false);
    expect(passLineText(l)).toBe("Nothing is deleted. The pass ended on 11 Jan 2027, so your plan’s limits apply again.");
  });

  it("a competition that holds no pass has no line", () => {
    expect(line({ kind: "none" })).toBeNull();
  });
});

describe("the last days begin exactly PASS_ENDING_SOON_DAYS before the end", () => {
  const at = (msBeforeEnd: number) => line(running, { now: new Date(ENDS.getTime() - msBeforeEnd) })!.soon;
  it("one millisecond further out is not the last days, the exact boundary is, and so is the last millisecond", () => {
    const seven = PASS_ENDING_SOON_DAYS * DAY;
    expect({ before: at(seven + 1), onTheBoundary: at(seven), inside: at(seven - 1), lastMillisecond: at(1), longBefore: at(PASS_WINDOW_DAYS * DAY) }).toEqual({
      before: false,
      onTheBoundary: true,
      inside: true,
      lastMillisecond: true,
      longBefore: false,
    });
  });
  it("a pass that has not started is never in its last days, however near the latest date is", () => {
    expect(line(waiting, { now: new Date(STOPS.getTime() - DAY) })!.soon).toBe(false);
  });
  it("an ended pass is never in its last days", () => {
    expect(line(ended, { now: new Date(ENDS.getTime() + 1) })!.soon).toBe(false);
  });
});

describe("the zone is the organisation's, and the text is the same wherever it is rendered", () => {
  it("an instant a few minutes past midnight UTC reads 13 hours later, the same day, in Auckland and on the day before in Los Angeles", () => {
    const status: PassStatus = { kind: "running", endsAt: new Date("2027-01-11T00:05:00.000Z") };
    expect(passLineText(line(status, { tz: "UTC" })!)).toBe("Ends 11 Jan 2027, 00:05");
    expect(passLineText(line(status, { tz: "Pacific/Auckland" })!)).toBe("Ends 11 Jan 2027, 13:05");
    expect(passLineText(line(status, { tz: "America/Los_Angeles" })!)).toBe("Ends 10 Jan 2027, 16:05");
  });
  // Review M1. Swapping the zone of the latest date (`stopsAt`) or of the day an ended pass ended for UTC survived the whole suite: the date
  // here is a calendar day, so it takes an instant whose day DIFFERS between UTC and the organisation's zone, in both directions, to tell the
  // zones apart. Each case names the day in three zones and the swap to UTC cannot give all three.
  it("every date a line prints is in the organisation's zone: the latest date of a waiting pass and the day an ended pass ended", () => {
    // 23:30 UTC on 5 Mar 2027: already 6 Mar in Auckland (NZDT, +13), still 5 Mar in Los Angeles (PST, -8) and in UTC.
    const lateEvening = new Date("2027-03-05T23:30:00.000Z");
    // 02:00 UTC on 12 Jan 2027: already 12 Jan in Auckland, still 11 Jan in Los Angeles (PST, -8).
    const smallHours = new Date("2027-01-12T02:00:00.000Z");
    let checked = 0;
    for (const [status, tz, expected] of [
      [{ kind: "waiting", stopsAt: lateEvening }, "Pacific/Auckland", "The pass ends 6 Mar 2027 at the latest."],
      [{ kind: "waiting", stopsAt: lateEvening }, "America/Los_Angeles", "The pass ends 5 Mar 2027 at the latest."],
      [{ kind: "waiting", stopsAt: lateEvening }, "UTC", "The pass ends 5 Mar 2027 at the latest."],
      [{ kind: "ended", endedAt: smallHours }, "Pacific/Auckland", "The pass ended on 12 Jan 2027,"],
      [{ kind: "ended", endedAt: smallHours }, "America/Los_Angeles", "The pass ended on 11 Jan 2027,"],
      [{ kind: "ended", endedAt: smallHours }, "UTC", "The pass ended on 12 Jan 2027,"],
    ] as Array<[PassStatus, string, string]>) {
      expect(passLineText(line(status, { tz })!), `${status.kind} in ${tz}`).toContain(expected);
      checked++;
    }
    expect(checked, "anti-vacuity: both states in all three zones").toBe(6);
  });

  it("the purchase list's dates are in the organisation's zone too (running end and ended day)", () => {
    const smallHours = new Date("2027-01-12T02:00:00.000Z");
    let checked = 0;
    for (const [status, tz, expected] of [
      [{ kind: "running", endsAt: smallHours }, "Pacific/Auckland", "12 Jan 2027"],
      [{ kind: "running", endsAt: smallHours }, "America/Los_Angeles", "11 Jan 2027"],
      [{ kind: "ended", endedAt: smallHours }, "Pacific/Auckland", "12 Jan 2027"],
      [{ kind: "ended", endedAt: smallHours }, "America/Los_Angeles", "11 Jan 2027"],
    ] as Array<[PassStatus, string, string]>) {
      expect(passPurchaseWhen({ dict: EN, locale: "en", tz, status })!.text, `${status.kind} in ${tz}`).toContain(expected);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("an unknown zone falls back to UTC instead of throwing into a render", () => {
    expect(passLineText(line(running, { tz: "Not/AZone" })!)).toBe("Ends 11 Jan 2027, 10:05");
  });
  it("is a pure function of its inputs: two calls print the same", () => {
    expect(line(running)).toEqual(line(running));
  });
});

describe("every language", () => {
  it("prints the figures from the window constants, with the language's own plural, and leaves no token behind", () => {
    let checked = 0;
    const words: Record<Locale, { one: string; other: string }> = {
      en: { one: "1 day", other: "30 days" },
      es: { one: "1 día", other: "30 días" },
      fr: { one: "1 jour", other: "30 jours" },
      nl: { one: "1 dag", other: "30 dagen" },
    } as Record<Locale, { one: string; other: string }>;
    for (const locale of LOCALES) {
      const dict = dictOf(locale);
      // The plural word itself: 1 and 30 differ, in every language.
      expect(plural(dict, "pass.span.days", 1, locale), `${locale} one`).toBe(words[locale].one);
      expect(plural(dict, "pass.span.days", 30, locale), `${locale} other`).toBe(words[locale].other);
      for (const status of [waiting, running, ended]) {
        const text = passLineText(line(status, { locale })!);
        expect(text, `${locale} ${status.kind}`).not.toMatch(/[{}]/);
        expect(text.length, `${locale} ${status.kind}`).toBeGreaterThan(20);
        checked++;
      }
      // Only the waiting line carries a figure; it is the window, as the language writes that many days.
      expect(passLineText(line(waiting, { locale })!), locale).toContain(plural(dict, "pass.span.days", PASS_WINDOW_DAYS, locale));
      checked++;
    }
    console.log(`event pass dates: language/state lines checked=${checked}`);
    expect(checked).toBe(16);
  });
});

describe("passStatusOfRow: the three columns every screen reads", () => {
  const ends = new Date("2031-03-01T09:30:00.000Z");
  it("maps the row to the status the clock module reports", () => {
    expect(passStatusOfRow({ pass_live: null, pass_started: null, pass_at: null })).toEqual({ kind: "none" });
    expect(passStatusOfRow({ pass_live: true, pass_started: false, pass_at: ends })).toEqual({ kind: "waiting", stopsAt: ends });
    expect(passStatusOfRow({ pass_live: true, pass_started: true, pass_at: ends })).toEqual({ kind: "running", endsAt: ends });
    expect(passStatusOfRow({ pass_live: false, pass_started: true, pass_at: ends })).toEqual({ kind: "ended", endedAt: ends });
    expect(passStatusOfRow({ pass_live: false, pass_started: false, pass_at: ends })).toEqual({ kind: "ended", endedAt: ends });
  });
  it("reads the instant whether the driver handed back a Date or a string", () => {
    expect(passStatusOfRow({ pass_live: true, pass_started: true, pass_at: ends.toISOString() })).toEqual({ kind: "running", endsAt: ends });
  });
  it("refuses a live row that carries no instant instead of inventing one", () => {
    expect(() => passStatusOfRow({ pass_live: true, pass_started: true, pass_at: null })).toThrow(/no end/);
  });
});
