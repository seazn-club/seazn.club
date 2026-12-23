// Owner, 2026-12-22: a refused drag on the schedule board read
//   "Can't schedule here. Round 4 starts before round 1 on 2026-12-22 Round 4 starts before round 2 on 2026-12-22 Round 4
//    starts before round 3 on 2026-12-22"
// — reasons run together with no stop between them, one sentence per earlier round, and the engine's raw day key. Every
// schedule-board error now reads the way an organiser would say it: the same thing about several rounds or matches is ONE
// sentence that lists them, different reasons are separate lines, at most three are spelled out, and a day is the reader's
// own short date. Driven through the real hook (vitest here has no DOM) and the real dictionaries.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ConflictDetail, ConflictDetailKind } from "@seazn/engine/scheduling";

const net = vi.hoisted(() => ({
  conflicts: [] as unknown[],
  locale: "en" as "en" | "es" | "fr" | "nl",
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (_url: string, options?: { method?: string }) =>
      options?.method === "PATCH"
        ? Promise.reject(new actual.ApiV1Error("refused", 422, "SCHEDULE_CONFLICT", { conflicts: net.conflicts }))
        : Promise.resolve({ conflicts: [] }),
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

// The hook harness reads no provider tree, so the reader's language is set by replacing the three hooks the board's
// action layer reads it through — the same technique `use-board-actions-locale.test.tsx` uses — bound to the REAL
// dictionaries through the real runtime.
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const { t, plural } = await import("@/lib/i18n-runtime");
  const dicts = {
    en: (await import("@/dictionaries/en/ui.json")).default,
    es: (await import("@/dictionaries/es/ui.json")).default,
    fr: (await import("@/dictionaries/fr/ui.json")).default,
    nl: (await import("@/dictionaries/nl/ui.json")).default,
  } as unknown as Record<string, import("@/lib/i18n-constants").Dict>;
  return {
    ...actual,
    useMsg: () => (key: string, vars?: Record<string, string | number>) => t(dicts[net.locale]!, key, vars),
    useMsgPlural: () => (key: string, count: number, vars?: Record<string, string | number>) =>
      plural(dicts[net.locale]!, key, count, net.locale, vars),
    useLocaleOrDefault: () => net.locale,
  };
});

import { renderIsland } from "@/components/__tests__/_hook-harness";
import { t, plural } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { useBoardActions, type BoardActions } from "../use-board-actions";
import { formatConflictDetail, type ConflictDetailCtx } from "../conflict-detail-format";
import { REASONS_SHOWN, reasonsMessage } from "../reason-lines";
import type { BoardDivision, BoardFixture } from "../types";

const DICTS = { en, es, fr, nl } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
const LOCALES = ["en", "es", "fr", "nl"] as const;

const DIVISIONS = [{ id: "d1", name: "Open", seq: 3 } as unknown as BoardDivision];
const fixture = (id: string, home: string, away: string) =>
  ({
    id,
    division_id: "d1",
    status: "scheduled",
    scheduled_at: "2026-12-22T10:00:00.000Z",
    court_id: "c1",
    schedule_locked: false,
    home_entrant_id: home,
    away_entrant_id: away,
  }) as unknown as BoardFixture;
// The round-4 match the organiser dragged, and two matches a refusal can name.
const MOVED = fixture("f4", "e1", "e2");
const FIXTURES = [MOVED, fixture("f8", "e3", "e4"), fixture("f9", "e5", "e6")];
const NAMES = { e1: "Alpha", e2: "Bravo", e3: "Charlie", e4: "Delta", e5: "Echo", e6: "Foxtrot" };

function driveHook() {
  let latest: BoardActions | null = null;
  renderIsland(() => {
    latest = useBoardActions(DIVISIONS, FIXTURES, NAMES, {}, true, null, "UTC");
    return null;
  }, {});
  return () => latest as BoardActions;
}

async function refusal(conflicts: unknown[]): Promise<string | null> {
  net.conflicts = conflicts;
  const actions = driveHook();
  await actions().moveCard("f4", "2026-12-22T08:00:00.000Z", "c1");
  return actions().error;
}

// What the engine sends for the screenshot: round 4 placed before rounds 1-3 on one day, one row per earlier MATCH, so
// each earlier round arrives twice (`roundSequenceConflicts`, engine calendar.ts: one push per pair). No counterparty id.
const beforeRound = (other: number) => ({
  fixture_id: "f4",
  code: "warn.order",
  blocking: true,
  details: { kind: "round_order_same_day", round_no: 4, other_round_no: other, day: "2026-12-22" },
});
const SCREENSHOT = [1, 1, 2, 2, 3, 3].map(beforeRound);

/** The reader's short date for a day key, straight from `Intl` (English reads day before month — owner, 2026-09-16). */
const shortDay = (dayKey: string, locale: string) =>
  new Date(`${dayKey}T12:00`).toLocaleDateString(locale === "en" ? "en-GB" : locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

beforeEach(() => {
  net.conflicts = [];
  net.locale = "en";
});

describe("the screenshot's refusal: one sentence for the rounds it starts before", () => {
  it("in English", async () => {
    expect(await refusal(SCREENSHOT)).toBe("Can't schedule here. Round 4 starts before rounds 1, 2 and 3 on Tue 22 Dec.");
  });

  it("in Spanish, with the reader's own date and list", async () => {
    net.locale = "es";
    expect(await refusal(SCREENSHOT)).toBe(
      `No se puede programar aquí. La ronda 4 empieza antes que las rondas 1, 2 y 3 el ${shortDay("2026-12-22", "es")}.`,
    );
  });

  it("one earlier round reads as the single sentence it always was, with its date", async () => {
    expect(await refusal([beforeRound(2), beforeRound(2)])).toBe(
      "Can't schedule here. Round 4 starts before round 2 on Tue 22 Dec.",
    );
  });
});

describe("several different reasons: one line each, never run together", () => {
  const help = (locale: keyof typeof DICTS, code: string) => t(DICTS[locale], `board.conflictHelp.${code}`);
  // Five different reasons for the one drag: the round order (three rows), a court taken by Echo vs Foxtrot, short rest,
  // a person in two matches, a match outside the dates.
  const FIVE = [
    ...SCREENSHOT,
    {
      fixture_id: "f4",
      code: "conflict.court",
      blocking: true,
      details: { kind: "court_double_booking", court: "c1", court_name: "Court 1", other_fixture_id: "f9" },
    },
    { fixture_id: "f4", code: "warn.rest", blocking: true },
    { fixture_id: "f4", code: "warn.person_overlap", blocking: true },
    { fixture_id: "f4", code: "warn.window", blocking: true },
  ];

  it("in English: a lead, the first three as their own lines, then how many more", async () => {
    const said = await refusal(FIVE);
    expect(said).toBe(
      [
        "Can't schedule here:",
        "• Round 4 starts before rounds 1, 2 and 3 on Tue 22 Dec.",
        "• Two matches would use the same court at the same time (with Echo vs Foxtrot).",
        `• ${help("en", "warn.rest")}`,
        "…and 2 more reasons",
      ].join("\n"),
    );
  });

  it("in Spanish: the same shape, every reason a full sentence on its own line", async () => {
    net.locale = "es";
    const lines = (await refusal(FIVE))!.split("\n");
    expect(lines).toHaveLength(1 + REASONS_SHOWN + 1);
    expect(lines[0]).toBe(t(DICTS.es, "board.action.cantScheduleList"));
    expect(lines[1]).toBe(`• La ronda 4 empieza antes que las rondas 1, 2 y 3 el ${shortDay("2026-12-22", "es")}.`);
    expect(lines[3]).toBe(`• ${help("es", "warn.rest")}`);
    expect(lines[4]).toBe(plural(DICTS.es, "board.action.moreReasons", 2, "es"));
    for (const line of lines.slice(1, 1 + REASONS_SHOWN)) expect(line, line).toMatch(/^• .+[.!?]$/);
  });

  it("the same reason against two matches is one line naming both", async () => {
    const feeds = (other: string) => ({
      fixture_id: "f4",
      code: "warn.order",
      blocking: true,
      details: { kind: "order_before_feeder", other_fixture_id: other },
    });
    const head = help("en", "warn.order").replace(/\.$/, "");
    expect(await refusal([feeds("f8"), feeds("f9")])).toBe(
      `Can't schedule here. ${head} (with Charlie vs Delta and Echo vs Foxtrot).`,
    );
  });
});

describe("reasonsMessage's edges", () => {
  const parts = { one: (r: string) => `Lead. ${r}`, several: () => "Lead :", more: (n: number) => `+${n}` };

  it("exactly three reasons list all three and count nothing", () => {
    expect(reasonsMessage(["a", "b", "c"], parts)).toBe("Lead :\n• a.\n• b.\n• c.");
  });

  it("no reasons (no caller sends none) reads as the lead alone, never a dangling colon", () => {
    expect(reasonsMessage([], parts)).toBe("Lead");
  });
});

describe("every conflict kind the engine declares reads as a plain sentence, in all four languages", () => {
  // One detail per member of the engine's own `ConflictDetailKind` union, with the fields its templates set. A
  // `Record` keyed by the union, so a kind the engine adds is a compile error here until it is given a row.
  const BY_KIND: Record<ConflictDetailKind, ConflictDetail[]> = {
    person_double_booking: [{ kind: "person_double_booking", personIds: ["name:sam"], otherFixtureId: "f8" }],
    locked_slot_clash: [{ kind: "locked_slot_clash", court: "c1", courtName: "Court 1" }],
    no_slot_start_window: [{ kind: "no_slot_start_window" }],
    no_slot_person_bound: [{ kind: "no_slot_person_bound", personIds: ["name:sam"], otherFixtureId: "f8" }],
    no_slot_round_barrier: [{ kind: "no_slot_round_barrier", roundNo: 2, otherRoundNo: 3, otherFixtureId: "f8" }],
    no_slot_rounds_per_day: [{ kind: "no_slot_rounds_per_day", roundNo: 3, requiredCount: 2 }],
    no_slot_horizon: [{ kind: "no_slot_horizon" }],
    instruction_feeder_gap: [{ kind: "instruction_feeder_gap", minutes: 5, requiredMinutes: 30 }],
    instruction_day_cap: [{ kind: "instruction_day_cap", count: 5, day: "2026-12-05", requiredCount: 4 }],
    instruction_weekday: [{ kind: "instruction_weekday", weekday: "FRI", day: "2026-12-04", requiredWeekday: "SAT" }],
    instruction_date: [{ kind: "instruction_date", day: "2026-12-04", requiredDate: "2026-12-05" }],
    instruction_time: [
      { kind: "instruction_time", ruleType: "not_before", time: "08:00", requiredTime: "09:00" },
      { kind: "instruction_time", ruleType: "not_after", time: "22:00", requiredTime: "21:00" },
    ],
    outside_competition_window: [{ kind: "outside_competition_window" }],
    outside_start_window: [{ kind: "outside_start_window" }],
    court_double_booking: [
      { kind: "court_double_booking", court: "c1", courtName: "Court 1", otherFixtureId: "f8" },
      { kind: "court_double_booking", court: "c1", courtName: "Court 1" },
    ],
    court_tag_mismatch: [{ kind: "court_tag_mismatch", court: "c1", courtName: "Court 1" }],
    outside_court_hours: [{ kind: "outside_court_hours", court: "c1", courtName: "Court 1" }],
    stranded_fixture: [{ kind: "stranded_fixture", court: "c1", courtName: "Court 1" }],
    inside_blackout: [{ kind: "inside_blackout" }],
    outside_session_windows: [{ kind: "outside_session_windows" }],
    entrant_overlap: [{ kind: "entrant_overlap", entrantIds: ["e1"], otherFixtureId: "f8" }],
    entrant_below_rest: [{ kind: "entrant_below_rest", entrantIds: ["e1"] }],
    person_overlap: [{ kind: "person_overlap", personIds: ["name:sam"], otherFixtureId: "f8" }],
    person_below_rest: [{ kind: "person_below_rest", personIds: ["name:sam", "name:jo"] }],
    order_before_feeder: [{ kind: "order_before_feeder", otherFixtureId: "f8" }],
    order_inside_feeder_rest: [{ kind: "order_inside_feeder_rest", otherFixtureId: "f8", requiredMinutes: 30 }],
    round_order_day: [{ kind: "round_order_day", roundNo: 3, day: "2026-12-21", otherRoundNo: 2, otherDay: "2026-12-22" }],
    round_order_same_day: [{ kind: "round_order_same_day", roundNo: 4, otherRoundNo: 1, day: "2026-12-22" }],
    round_order_end: [{ kind: "round_order_end", roundNo: 2, otherRoundNo: 1 }],
    rounds_per_day: [{ kind: "rounds_per_day", day: "2026-12-22", requiredCount: 2 }],
    no_slot_lattice: [{ kind: "no_slot_lattice" }],
    no_slot_budget: [{ kind: "no_slot_budget" }],
  };
  const ALL = Object.values(BY_KIND).flat();
  const ctxFor = (locale: keyof typeof DICTS): ConflictDetailCtx => ({
    msg: (key, vars) => t(DICTS[locale], key, vars),
    entrantNames: NAMES,
    fixtureTitles: { f8: "Charlie vs Delta" },
    locale,
  });
  // Every way a sentence has read badly here: the engine's day key, its weekday token, a court noun before a court name
  // that already says "Court", an unfilled placeholder, a missing key, a line break inside one reason.
  const ISO_DAY = /\d{4}-\d{2}-\d{2}/;
  const WEEKDAY_TOKEN = /\b(SUN|MON|TUE|WED|THU|FRI|SAT)\b/;
  const COURT_NOUN_TWICE = /\b(court|pista|terrain|baan)\s+Court 1/i;

  it("non-empty, no raw day or weekday, no doubled court noun, nothing unfilled", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const d of ALL) {
        const text = formatConflictDetail(d, ctxFor(locale));
        const where = `${locale} ${d.kind}: ${text}`;
        expect(text.trim().length, where).toBeGreaterThan(0);
        expect(text, where).not.toMatch(ISO_DAY);
        expect(text, where).not.toMatch(WEEKDAY_TOKEN);
        expect(text, where).not.toMatch(COURT_NOUN_TWICE);
        expect(text, where).not.toMatch(/\{[a-zA-Z]+\}/);
        expect(text, where).not.toMatch(/^board\./);
        expect(text, where).not.toContain("\n");
        checked++;
      }
    }
    // Anti-vacuity: every kind, in every language. Zero is a failure, and so is a kind left out.
    expect(new Set(ALL.map((d) => d.kind)).size).toBe(Object.keys(BY_KIND).length);
    expect(checked).toBe(ALL.length * LOCALES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a day reads as the reader's short date and a weekday as its name", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const ctx = ctxFor(locale);
      expect(formatConflictDetail(BY_KIND.rounds_per_day[0]!, ctx)).toContain(shortDay("2026-12-22", locale));
      const weekday = formatConflictDetail(BY_KIND.instruction_weekday[0]!, ctx);
      expect(weekday).toContain(shortDay("2026-12-04", locale));
      // 5 December 2026 is a Saturday: the instruction's "SAT", named in the reader's language.
      expect(weekday).toContain(
        new Date("2026-12-05T12:00").toLocaleDateString(locale === "en" ? "en-GB" : locale, { weekday: "long" }),
      );
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
    expect(formatConflictDetail(BY_KIND.instruction_day_cap[0]!, ctxFor("en"))).toBe(
      "5 matches on Sat 5 Dec, but your instruction allows 4 a day",
    );
  });

  it("joined as one refusal, every kind's sentence sits on its own line and ends as a sentence", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const texts = ALL.map((d) => formatConflictDetail(d, ctxFor(locale)));
      for (let i = 0; i < texts.length; i++) {
        // Each kind as the first of a pair, so every one of them is a shown line once.
        const pair = [texts[i]!, texts[(i + 1) % texts.length]!];
        const lines = reasonsMessage(pair, {
          one: (r) => `ONE ${r}`,
          several: () => "LEAD",
          more: (n) => `MORE ${n}`,
        }).split("\n");
        expect(lines, `${locale} ${ALL[i]!.kind}`).toHaveLength(3);
        expect(lines[1], `${locale} ${ALL[i]!.kind}`).toMatch(/^• .+[.!?]$/);
        checked++;
      }
    }
    expect(checked).toBe(ALL.length * LOCALES.length);
  });
});
