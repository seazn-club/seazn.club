// The words of the organiser's plan-limit notice, in all four languages (plan limits PR 2, task B4). Each line prints its own dictionary
// sentence with the figures put in as THAT language groups and spells them; the expected strings are built here from the dictionary
// and from the platform's own number/percent/money formatters, never from `planCapNoticeText`.
import { describe, expect, it } from "vitest";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import { formatFeePercent } from "@/lib/fee-rate";
import { formatMoneyExact } from "@/lib/format-money-exact";
import { plural as pluralRuntime, t as tRuntime } from "@/lib/i18n-runtime";
import { planCapNoticeText, type PlanCapNotice } from "@/lib/plan-cap-notice";
import type { Dict } from "@/lib/i18n-constants";

const LOCALES = [
  { locale: "en", ui: enUi as unknown as Record<string, string> },
  { locale: "es", ui: esUi as unknown as Record<string, string> },
  { locale: "fr", ui: frUi as unknown as Record<string, string> },
  { locale: "nl", ui: nlUi as unknown as Record<string, string> },
] as const;

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(v[k]));
const grouped = (locale: string, n: number) => new Intl.NumberFormat(locale).format(n);
const tools = (loc: (typeof LOCALES)[number]) => ({
  msg: (key: string, vars?: Record<string, string | number>) => tRuntime(loc.ui as unknown as Dict, key, vars),
  plural: (key: string, count: number, vars?: Record<string, string | number>) => pluralRuntime(loc.ui as unknown as Dict, key, count, loc.locale, vars),
  locale: loc.locale,
});
/** The `.other` form of a plural sentence (every count below is above 1). */
const other = (ui: Record<string, string>, key: string) => ui[`${key}.other`]!;

const none = { limit: { kind: "none" }, waiting: { kind: "none" } } as const satisfies PlanCapNotice;

describe("nothing to say is no text", () => {
  it("the empty notice has no line, no waiting sentence, no room line and no offer", () => {
    for (const loc of LOCALES) {
      expect(planCapNoticeText(none, tools(loc)), loc.locale).toEqual({ limit: null, limitWaiting: null, room: null, roomAction: null, offer: false, emphasis: null });
    }
  });
});

describe("each line prints its dictionary sentence with the figures as the language writes them", () => {
  // Figures: a limit that carries a thousands separator in every language is the format's side; the counts are small.
  const HELD = 26, CAP = 32, MAX = 4096, SAVING_MINOR = 150, FROM = 500, TO = 300;
  type Row = { name: string; notice: PlanCapNotice; want: (loc: (typeof LOCALES)[number]) => string };
  const rows: Row[] = [
    {
      name: "near, Pro raises it to a figure",
      notice: { limit: { kind: "near", held: HELD, cap: CAP, max: MAX, saving: null }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.near"), { n: grouped(locale, HELD), cap: grouped(locale, CAP), max: grouped(locale, MAX) }),
    },
    {
      name: "near, no limit on this format",
      notice: { limit: { kind: "near", held: HELD, cap: CAP, max: null, saving: null }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.nearNoMax"), { n: grouped(locale, HELD), cap: grouped(locale, CAP) }),
    },
    {
      name: "near with the card-fee saving",
      notice: { limit: { kind: "near", held: HELD, cap: CAP, max: MAX, saving: { fromBps: FROM, toBps: TO, savingMinor: SAVING_MINOR, currency: "gbp" } }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.nearSaving"), {
        n: grouped(locale, HELD), cap: grouped(locale, CAP), max: grouped(locale, MAX),
        from: formatFeePercent(FROM, locale), to: formatFeePercent(TO, locale), saving: formatMoneyExact(SAVING_MINOR, "gbp", locale),
      }),
    },
    {
      name: "near with the saving, no limit on this format",
      notice: { limit: { kind: "near", held: HELD, cap: CAP, max: null, saving: { fromBps: FROM, toBps: TO, savingMinor: SAVING_MINOR, currency: "gbp" } }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.nearSavingNoMax"), {
        n: grouped(locale, HELD), cap: grouped(locale, CAP),
        from: formatFeePercent(FROM, locale), to: formatFeePercent(TO, locale), saving: formatMoneyExact(SAVING_MINOR, "gbp", locale),
      }),
    },
    { name: "at the plan's limit", notice: { limit: { kind: "at", cap: CAP, waiting: 0, offer: "upgrade" }, waiting: { kind: "none" } }, want: ({ ui, locale }) => fill(ui["planCap.at"]!, { cap: grouped(locale, CAP) }) },
    {
      name: "a staff limit, near",
      notice: { limit: { kind: "specialNear", held: HELD, cap: CAP }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.specialNear"), { n: grouped(locale, HELD), cap: grouped(locale, CAP) }),
    },
    { name: "a staff limit, at it", notice: { limit: { kind: "specialAt", cap: CAP, waiting: 0 }, waiting: { kind: "none" } }, want: ({ ui, locale }) => fill(ui["planCap.specialAt"]!, { cap: grouped(locale, CAP) }) },
    {
      name: "a limit staff set for this organisation, near",
      notice: { limit: { kind: "staffNear", held: HELD, cap: CAP }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.staffNear"), { n: grouped(locale, HELD), cap: grouped(locale, CAP) }),
    },
    {
      name: "a limit staff set for this organisation, at it",
      notice: { limit: { kind: "staffAt", cap: CAP, waiting: 0 }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(ui["planCap.staffAt"]!, { cap: grouped(locale, CAP) }),
    },
    {
      name: "the format's maximum, near",
      notice: { limit: { kind: "formatNear", held: 80, max: MAX }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.formatNear"), { n: grouped(locale, 80), max: grouped(locale, MAX) }),
    },
    { name: "the format's maximum, reached", notice: { limit: { kind: "formatAt", max: MAX, waiting: 0 }, waiting: { kind: "none" } }, want: ({ ui, locale }) => fill(ui["planCap.formatAt"]!, { max: grouped(locale, MAX) }) },
    {
      name: "over the format's maximum (Start refuses)",
      notice: { limit: { kind: "formatOver", held: 4100, max: MAX }, waiting: { kind: "none" } },
      // The sentence is keyed on how many to REMOVE (4100 - 4096 = 4), not on the field's size.
      want: ({ ui, locale }) => fill(other(ui, "planCap.formatOver"), { n: grouped(locale, 4100), max: grouped(locale, MAX), count: 4 }),
    },
    {
      name: "over the format's maximum by ONE entrant (the singular form)",
      notice: { limit: { kind: "formatOver", held: MAX + 1, max: MAX }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(ui["planCap.formatOver.one"]!, { n: grouped(locale, MAX + 1), max: grouped(locale, MAX), count: 1 }),
    },
    {
      name: "the online maximum, near",
      notice: { limit: { kind: "onlineNear", held: 220, max: 256 }, waiting: { kind: "none" } },
      want: ({ ui, locale }) => fill(other(ui, "planCap.onlineNear"), { n: grouped(locale, 220), max: grouped(locale, 256) }),
    },
    { name: "the online maximum, reached", notice: { limit: { kind: "onlineAt", max: 256, waiting: 0 }, waiting: { kind: "none" } }, want: ({ ui, locale }) => fill(ui["planCap.onlineAt"]!, { max: grouped(locale, 256) }) },
  ];

  it("every row, in every language", () => {
    let checked = 0;
    for (const loc of LOCALES) {
      for (const row of rows) {
        const out = planCapNoticeText(row.notice, tools(loc));
        expect(out.limit, `${loc.locale}: ${row.name}`).toBe(row.want(loc));
        expect(out.limit, `${loc.locale}: ${row.name}: no placeholder left unfilled`).not.toMatch(/[{}]/);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every row in every language").toBe(rows.length * LOCALES.length);
  });

  it("the offer follows the plan's own at-limit prompt and nothing else", () => {
    const offers = rows.map((r) => planCapNoticeText(r.notice, tools(LOCALES[0]!)).offer);
    expect(offers.filter(Boolean).length, "exactly one row offers").toBe(1);
    expect(planCapNoticeText(rows.find((r) => r.name === "at the plan's limit")!.notice, tools(LOCALES[0]!)).offer).toBe(true);
  });

  it("the emphasised figure is the money, printed exactly as it stands inside the sentence; no other line stresses anything", () => {
    let checked = 0;
    for (const loc of LOCALES) {
      const saving = { fromBps: FROM, toBps: TO, savingMinor: SAVING_MINOR, currency: "gbp" };
      const out = planCapNoticeText({ limit: { kind: "near", held: HELD, cap: CAP, max: MAX, saving }, waiting: { kind: "none" } }, tools(loc));
      expect(out.emphasis, loc.locale).toBe(formatMoneyExact(SAVING_MINOR, "gbp", loc.locale));
      expect(out.limit!.split(out.emphasis!).length, `${loc.locale}: the figure appears once, so the line can be split around it`).toBe(2);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
    for (const row of rows.filter((r) => !(r.notice.limit.kind === "near" && r.notice.limit.saving))) {
      expect(planCapNoticeText(row.notice, tools(LOCALES[0]!)).emphasis, row.name).toBeNull();
    }
  });

  it("a language writes the saving its own way: the percent and the money differ between languages (the differential)", () => {
    const saving = { fromBps: FROM, toBps: TO, savingMinor: SAVING_MINOR, currency: "eur" };
    const text = (loc: (typeof LOCALES)[number]) =>
      planCapNoticeText({ limit: { kind: "near", held: HELD, cap: CAP, max: MAX, saving }, waiting: { kind: "none" } }, tools(loc)).limit!;
    expect(text(LOCALES[0]!)).toContain("5%");
    expect(text(LOCALES[0]!)).toContain("€1.50");
    expect(text(LOCALES[2]!)).toMatch(/5\s%|5 %|5 %/);
    expect(text(LOCALES[2]!)).toContain("1,50");
  });
});

describe("the waiting list", () => {
  it("at the limit with people waiting: the sentence follows, singular and plural, in every language", () => {
    let checked = 0;
    for (const loc of LOCALES) {
      for (const [count, form] of [[1, "one"], [5, "other"]] as const) {
        const out = planCapNoticeText({ limit: { kind: "at", cap: 32, waiting: count, offer: "upgrade" }, waiting: { kind: "none" } }, tools(loc));
        expect(out.limitWaiting, `${loc.locale} ${count}`).toBe(fill(loc.ui[`planCap.atWaiting.${form}`]!, { count }));
        checked++;
      }
      const noOne = planCapNoticeText({ limit: { kind: "at", cap: 32, waiting: 0, offer: "upgrade" }, waiting: { kind: "none" } }, tools(loc));
      expect(noOne.limitWaiting, `${loc.locale}: nobody waiting`).toBeNull();
    }
    expect(checked).toBe(8);
  });

  it("every 'at' kind carries the waiting sentence (a staff limit, the format, the online maximum)", () => {
    const loc = LOCALES[0]!;
    for (const limit of [
      { kind: "specialAt", cap: 32, waiting: 3 },
      { kind: "formatAt", max: 100, waiting: 3 },
      { kind: "onlineAt", max: 256, waiting: 3 },
    ] as const) {
      expect(planCapNoticeText({ limit, waiting: { kind: "none" } }, tools(loc)).limitWaiting, limit.kind).toBe(fill(other(loc.ui, "planCap.atWaiting"), { count: 3 }));
    }
  });

  it("room again and people still waiting: the room sentence, singular and plural", () => {
    let checked = 0;
    for (const loc of LOCALES) {
      for (const [count, form] of [[1, "one"], [4, "other"]] as const) {
        const out = planCapNoticeText({ limit: { kind: "none" }, waiting: { kind: "room", waiting: count } }, tools(loc));
        expect(out.room, `${loc.locale} ${count}`).toBe(fill(loc.ui[`planCap.roomWaiting.${form}`]!, { count }));
        expect(out.roomAction, `${loc.locale} ${count}: what to do about them`).toBe(loc.ui[`planCap.roomAction.${form}`]);
        expect(out.limit).toBeNull();
        checked++;
      }
    }
    expect(checked).toBe(8);
  });
});

describe("the plural forms of a limit line follow the held count", () => {
  it("one held, and many held, pick their own form (the keys exist for both)", () => {
    for (const loc of LOCALES) {
      for (const key of ["planCap.near", "planCap.nearNoMax", "planCap.nearSaving", "planCap.nearSavingNoMax", "planCap.specialNear", "planCap.staffNear", "planCap.formatNear", "planCap.formatOver", "planCap.onlineNear", "planCap.atWaiting", "planCap.roomWaiting", "planCap.roomAction"]) {
        expect(loc.ui[`${key}.one`], `${loc.locale} ${key}.one`).toBeTypeOf("string");
        expect(loc.ui[`${key}.other`], `${loc.locale} ${key}.other`).toBeTypeOf("string");
      }
    }
  });
});
