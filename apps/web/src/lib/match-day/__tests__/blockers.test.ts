// Match Day blockers (spec 2026-12-01-match-day-blockers-design.md): the two sentences a blocked match or an in-use court
// says — the summary line and each row's activity line. Expected dates come from the house formatters (lib/format.ts), never
// from the module under test, and the zone cases carry hand-worked literals too, so a wrong formatter option cannot move
// the expectation with it. Europe/Amsterdam is UTC+1 on every instant below that falls between late October and March.
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { fmtPublicDate, fmtPublicTime } from "@/lib/format";
import type { Dict } from "@/lib/i18n-constants";
import type { MatchDayBlocker, MatchDayBlockerActivity } from "@/lib/match-day/types";
import { blockerPeople, blockerSummary, blockerWhen, type BlockerClock } from "@/lib/match-day/blockers";

const dict = en as Dict;
const DICTS = { en, es, fr, nl } as Record<string, Dict>;
const TZ = "Europe/Amsterdam";
const clock: BlockerClock = { locale: "en", tz: TZ, now: "2026-12-01T14:00:00Z" };

const day = (iso: string) => fmtPublicDate("en", TZ, iso, { day: "numeric", month: "short" });
const dayYear = (iso: string) => fmtPublicDate("en", TZ, iso, { day: "numeric", month: "short", year: "numeric" });
const time = (iso: string) => fmtPublicTime("en", TZ, iso);

const TODAY = "2026-12-01T13:02:00Z"; // 14:02 in Amsterdam
const THIS_MORNING = "2026-12-01T07:30:00Z";
const JULY = "2026-07-14T10:00:00Z";
const NOVEMBER = "2026-11-03T10:00:00Z";
const LAST_YEAR = "2025-11-03T10:00:00Z";

const act = (at: string, kind: MatchDayBlockerActivity["kind"] = "scored"): MatchDayBlockerActivity => ({ kind, at });

let n = 0;
const blocker = (activity: MatchDayBlockerActivity | null): MatchDayBlocker => ({
  fixture_id: `b-${(n += 1)}`,
  competition_name: "Tes011",
  division_name: "tes",
  fixture_no: n,
  court_name: null,
  path: `/o/acme/c/tes011/d/tes/f/${n}`,
  held: "playing",
  activity,
  home: "A",
  away: "B",
  people: [],
});

describe("blockerWhen: a row's activity line", () => {
  it("the premise of every date below: the formatters say what they are expected to say in this zone", () => {
    expect(time(TODAY)).toBe("14:02");
    expect(day(JULY)).toBe("14 Jul");
    expect(dayYear(LAST_YEAR)).toBe("3 Nov 2025");
  });

  it("today in the organisation's zone: the time", () => {
    expect(blockerWhen(dict, act(TODAY), clock)).toBe(`Last scored ${time(TODAY)}`);
    expect(blockerWhen(dict, act(TODAY), clock)).toBe("Last scored 14:02");
  });

  it("earlier this year: day and month, no year and no weekday", () => {
    expect(blockerWhen(dict, act(JULY), clock)).toBe(`Last scored ${day(JULY)}`);
    expect(blockerWhen(dict, act(JULY), clock)).toBe("Last scored 14 Jul");
  });

  it("last year: the year too", () => {
    expect(blockerWhen(dict, act(LAST_YEAR), clock)).toBe(`Last scored ${dayYear(LAST_YEAR)}`);
    expect(blockerWhen(dict, act(LAST_YEAR), clock)).toContain("2025");
  });

  it("the year is judged in the zone: 23:30 UTC on 31 Dec 2025 is already 2026 in Amsterdam, so no year", () => {
    const at = "2025-12-31T23:30:00Z";
    expect(blockerWhen(dict, act(at), clock)).toBe("Last scored 1 Jan");
  });

  it("23:30 yesterday in the zone, still the same UTC day as now: a date, not a time", () => {
    const at = "2026-11-30T22:30:00Z"; // 23:30 on 30 Nov in Amsterdam
    const now = "2026-11-30T23:15:00Z"; // 00:15 on 1 Dec in Amsterdam
    expect(at.slice(0, 10), "premise: a UTC-day comparison would call this today").toBe(now.slice(0, 10));
    const line = blockerWhen(dict, act(at), { ...clock, now });
    expect(line).toBe("Last scored 30 Nov");
    expect(line).not.toContain(time(at));
  });

  it("each kind reads its own words, and a called match reads 'Called 14:02'", () => {
    // A Record over the wire's kinds: a new kind fails tsc here until its words are stated.
    const words: Record<MatchDayBlockerActivity["kind"], string> = { scored: "Last scored", called: "Called", started: "Started" };
    const kinds = Object.keys(words) as MatchDayBlockerActivity["kind"][];
    let checked = 0;
    for (const kind of kinds) {
      expect(blockerWhen(dict, act(TODAY, kind), clock), kind).toBe(`${words[kind]} 14:02`);
      checked += 1;
    }
    expect(checked).toBe(3);
  });

  it("no activity: no line", () => {
    expect(blockerWhen(dict, null, clock)).toBeNull();
  });

  it("an instant that does not parse is no activity: never 'Invalid Date', never 'Last scored ' with nothing after", () => {
    expect(blockerWhen(dict, act(""), clock)).toBeNull();
    expect(blockerWhen(dict, act("not a time"), clock)).toBeNull();
  });

  it("with no clock (a mount that has no server now) nothing is 'today': the full date", () => {
    expect(blockerWhen(dict, act(TODAY), { ...clock, now: "" })).toBe(`Last scored ${dayYear(TODAY)}`);
  });
});

describe("blockerSummary: the one line a blocked match or court says", () => {
  it("EMPTY CASE FIRST: no blockers is a bare count, never vacuously 'active today'", () => {
    expect(blockerSummary(dict, [], clock)).toBe("In 0 unfinished matches");
  });

  it("one older blocker: 'since' its date", () => {
    expect(blockerSummary(dict, [blocker(act(JULY))], clock)).toBe(`In 1 unfinished match · since ${day(JULY)}`);
    expect(blockerSummary(dict, [blocker(act(JULY))], clock)).toBe("In 1 unfinished match · since 14 Jul");
  });

  it("three: 'oldest', naming the earliest whatever order they arrive in", () => {
    const list = [blocker(act(NOVEMBER)), blocker(act(JULY, "called")), blocker(act(TODAY, "started"))];
    expect(blockerSummary(dict, list, clock)).toBe(`In 3 unfinished matches · oldest ${day(JULY)}`);
    expect(blockerSummary(dict, [...list].reverse(), clock)).toBe("In 3 unfinished matches · oldest 14 Jul");
  });

  it("the oldest from last year carries its year", () => {
    expect(blockerSummary(dict, [blocker(act(JULY)), blocker(act(LAST_YEAR))], clock)).toBe("In 2 unfinished matches · oldest 3 Nov 2025");
  });

  it("every blocker active today: 'active today', for one and for several", () => {
    expect(blockerSummary(dict, [blocker(act(TODAY))], clock)).toBe("In 1 unfinished match · active today");
    expect(blockerSummary(dict, [blocker(act(TODAY)), blocker(act(THIS_MORNING, "called"))], clock)).toBe("In 2 unfinished matches · active today");
  });

  it("'today' is the zone's: 23:30 yesterday in Amsterdam is 'since 30 Nov', not 'active today'", () => {
    const list = [blocker(act("2026-11-30T22:30:00Z"))];
    expect(blockerSummary(dict, list, { ...clock, now: "2026-11-30T23:15:00Z" })).toBe("In 1 unfinished match · since 30 Nov");
  });

  it("no blocker has a date: the count only", () => {
    expect(blockerSummary(dict, [blocker(null)], clock)).toBe("In 1 unfinished match");
    expect(blockerSummary(dict, [blocker(null), blocker(null)], clock)).toBe("In 2 unfinished matches");
  });

  it("an undated blocker beside an older one: the oldest KNOWN date", () => {
    expect(blockerSummary(dict, [blocker(null), blocker(act(JULY))], clock)).toBe("In 2 unfinished matches · oldest 14 Jul");
  });

  it("an undated blocker beside one from today: the count only — not every blocker was active today", () => {
    expect(blockerSummary(dict, [blocker(null), blocker(act(TODAY))], clock)).toBe("In 2 unfinished matches");
  });

  it("a court counts the matches on it", () => {
    expect(blockerSummary(dict, [blocker(act(JULY))], clock, "court")).toBe("1 unfinished match on this court · since 14 Jul");
    expect(blockerSummary(dict, [blocker(act(NOVEMBER)), blocker(act(JULY))], clock, "court")).toBe("2 unfinished matches on this court · oldest 14 Jul");
    expect(blockerSummary(dict, [blocker(act(TODAY))], clock, "court")).toBe("1 unfinished match on this court · active today");
    expect(blockerSummary(dict, [blocker(null)], clock, "court")).toBe("1 unfinished match on this court");
  });

  it("every locale, both scopes, every date shape: filled words, never a key, a brace or 'Invalid Date'", () => {
    const shapes: MatchDayBlocker[][] = [
      [],
      [blocker(null)],
      [blocker(act(""))],
      [blocker(act("not a time"))],
      [blocker(act("not a time")), blocker(act(JULY))],
      [blocker(act(TODAY))],
      [blocker(act(JULY))],
      [blocker(act(LAST_YEAR)), blocker(act(TODAY, "called")), blocker(act(NOVEMBER, "started"))],
    ];
    let checked = 0;
    for (const [locale, d] of Object.entries(DICTS)) {
      for (const now of [clock.now, "", "garbage"]) {
        const at: BlockerClock = { locale, tz: TZ, now };
        for (const list of shapes) {
          const lines = [
            blockerSummary(d, list, at),
            blockerSummary(d, list, at, "court"),
            ...list.map((b) => blockerWhen(d, b.activity, at)).filter((x): x is string => x !== null),
          ];
          for (const line of lines) {
            expect(line, `${locale} ${now}`).not.toMatch(/Invalid Date|NaN|matchDay\.|\{|\}/);
            expect(line, `${locale} ${now}`).toBe(line.trim());
            expect(line, `${locale} ${now}`).not.toMatch(/·$/);
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(200);
  });
});

describe("blockerPeople: who a blocking match holds", () => {
  const from = (entrant_name: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({ person_name: `${entrant_name} person ${i + 1}`, entrant_name }));

  it("nobody: nothing to say", () => {
    expect(blockerPeople(dict, [], clock)).toEqual([]);
  });

  it("four people of one team: one segment", () => {
    expect(blockerPeople(dict, from("Westside", 4), clock)).toEqual(["4 players from Westside"]);
  });

  it("two squads: 'players' is said once, and one person is not 'players'", () => {
    expect(blockerPeople(dict, [...from("Westside", 16), ...from("Harbour", 15)], clock)).toEqual(["16 players from Westside", "15 from Harbour"]);
    expect(blockerPeople(dict, [...from("Westside", 1), ...from("Harbour", 3)], clock)).toEqual(["1 player from Westside", "3 from Harbour"]);
  });

  it("a side with no roster is the side itself, never '1 from' it", () => {
    const solo = { person_name: "Solo Stars", entrant_name: "Solo Stars" };
    expect(blockerPeople(dict, [...from("Westside", 4), solo], clock)).toEqual(["4 players from Westside", "Solo Stars"]);
  });

  it("every locale fills both counts", () => {
    let checked = 0;
    for (const [locale, d] of Object.entries(DICTS)) {
      const said = blockerPeople(d, [...from("Westside", 3), ...from("Harbour", 2)], { ...clock, locale });
      expect(said, locale).toHaveLength(2);
      expect(said[0], locale).toMatch(/^3 .+ Westside$/);
      expect(said[1], locale).toMatch(/^2 .+ Harbour$/);
      checked += 1;
    }
    expect(checked).toBe(4);
  });
});
