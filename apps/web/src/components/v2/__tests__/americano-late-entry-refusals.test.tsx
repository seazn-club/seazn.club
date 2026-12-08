// T15 F11 (W7a review I11, I13; RB7-R4): an americano or mexicano late arrival the session refuses - not exactly one person, or a 33rd player -
// as the ORGANISER reads it on the two screens that can meet it: the Entrants panel's add and the import wizard (its preview and its
// commit). Said from the code, in four locales, the import naming the file rows; never the server's English. Each screen is MOUNTED (hook
// harness), so deleting its branch is a red: the pure sentence (lib/americano-error.ts) has its own suite, which is blind to the screens.
// Expected copy is each locale's dictionary entry. Single-sport by nature: the refusal reads the session's field only.
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { plural as pluralRuntime, t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

type Loc = "en" | "es" | "fr" | "nl";
const LOCALES: readonly Loc[] = ["en", "es", "fr", "nl"];
const DICTS = { en, es, fr, nl } as unknown as Record<Loc, Dict>;

const h = vi.hoisted(() => ({ locale: "en" as string, refuse: null as null | { status: number; code: string; extra: Record<string, unknown> }, posts: 0, personsLoaded: 0 }));
const SERVER_WORDING = "server wording - English only, not for the screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => true) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const runtime = await import("@/lib/i18n-runtime");
  const dicts: Record<string, Dict> = {};
  for (const l of ["en", "es", "fr", "nl"]) dicts[l] = (await import(`../../../dictionaries/${l}/ui.json`)).default as unknown as Dict;
  // One function per locale: a stable identity, as the real hooks memoise.
  const msg = Object.fromEntries(Object.keys(dicts).map((l) => [l, (k: string, v?: Record<string, string | number>) => runtime.t(dicts[l]!, k, v)]));
  const plural = Object.fromEntries(Object.keys(dicts).map((l) => [l, (k: string, n: number, v?: Record<string, string | number>) => runtime.plural(dicts[l]!, k, n, l as "en", v)]));
  return { ...actual, useMsg: () => msg[h.locale], useMsgPlural: () => plural[h.locale], useLocaleOrDefault: () => h.locale };
});
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual, // ApiV1Error stays the REAL class.
    apiV1: vi.fn(async (url: string, options?: { method?: string }) => {
      if (url.startsWith("/api/v1/persons?")) {
        h.personsLoaded++;
        return { items: [{ id: "p-ada", full_name: "Ada Okonkwo", dob: null, gender: null }], nextCursor: null };
      }
      if (options?.method === "POST" && url.endsWith("/entrants") && h.refuse !== null) {
        h.posts++;
        throw new actual.ApiV1Error(SERVER_WORDING, h.refuse.status, h.refuse.code, h.refuse.extra);
      }
      return [];
    }),
  };
});

import { EntrantsPanel } from "@/components/v2/entrants-panel";
import { ImportWizard } from "@/components/v2/import-wizard";

beforeEach(() => {
  Object.assign(h, { locale: "en", refuse: null, posts: 0, personsLoaded: 0 });
});
afterEach(() => vi.unstubAllGlobals());

const say = (l: Loc, key: string, vars?: Record<string, string | number>) => tRuntime(DICTS[l], key, vars);
type Tree = ReturnType<ReturnType<typeof renderIsland>["tree"]>;
const banner = (tree: Tree) => tree.find((e) => e.type === "p" && String(propsOf(e).className ?? "").includes("bg-red-50"));

/** The three refusals, with the sentence each owes (the cap names its number). */
const REFUSALS = [
  { code: "AMERICANO_LATE_ENTRY_NEEDS_PERSON", extra: { entrant_id: "e1" }, vars: undefined },
  { code: "AMERICANO_FIELD_CAP", extra: { players: 33, max: 32 }, vars: { max: 32 } },
  // T15 fix round 2: an edit of who a started session's entry is.
  { code: "AMERICANO_ROSTER_LOCKED", extra: { entrant_id: "e1" }, vars: undefined },
] as const;

describe("T15 F11 the Entrants panel says a refused late arrival in the organiser's language (I11)", () => {
  it("RB7-R4 each refusal, four locales: the dictionary's sentence, never the server's English", async () => {
    const model = { kinds: ["individual"], defaultKind: "individual", squadNumbers: false, captain: false, maxTeamMembers: null } as unknown as EffectiveEntrantModel;
    let checked = 0;
    for (const locale of LOCALES) {
      for (const r of REFUSALS) {
        Object.assign(h, { locale, refuse: { status: 422, code: r.code, extra: r.extra }, posts: 0, personsLoaded: 0 });
        const island = renderIsland(EntrantsPanel, {
          divisionId: "div-1", entrants: [], canEdit: true, positionGroups: [], roles: [], entrantModel: model, viewerPlan: "pro" as const, divisionStatus: "active",
          eligibility: { category: null, age_min: null, age_max: null, eligibility_note: null },
        });
        await vi.waitFor(() => expect(h.personsLoaded).toBeGreaterThan(0));
        await new Promise((res) => setTimeout(res, 0));
        const form = island.tree().find((e) => propsOf(e).importControls !== undefined)!;
        await (propsOf(propsOf(form).importControls as ReactElement).onImport as (rows: { name: string }[]) => Promise<unknown>)([{ name: "Ada Okonkwo" }]);
        expect(h.posts, "premise: the add went to the server").toBe(1);
        expect(textOf(banner(island.tree())!), `${locale} ${r.code}`).toBe(say(locale, `americano.err.${r.code}`, r.vars));
        island.unmount?.();
        checked++;
      }
    }
    expect(checked).toBe(12);
  });
});

const preview = (issues: unknown[]) => ({
  importId: "imp-1", filename: "late.csv", rowCount: 3, mapping: {},
  plan: {
    ops: [{ kind: "entrant.create", ref: "e1", sourceRows: [2], after: { displayName: "Duo" } }],
    stats: { clubs: 0, teams: 1, persons: 2, entrants: 1, rosters: 2, squads: 0 },
    issues,
  },
});

async function wizard(issues: unknown[], commitError?: Record<string, unknown>) {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url === "/api/v1/imports"
      ? ({ ok: true, status: 201, json: async () => ({ ok: true, data: preview(issues) }) } as Response)
      : ({ ok: false, status: 422, json: async () => ({ ok: false, error: { message: SERVER_WORDING, ...commitError } }) } as unknown as Response)));
  const island = renderIsland(ImportWizard, { viewerPlan: "community" as const });
  (propsOf(island.tree().find((e) => propsOf(e).id === "import-file")!).onChange as (e: unknown) => void)({ target: { files: [new File(["x"], "late.csv", { type: "text/csv" })] } });
  await vi.waitFor(() => expect(island.text()).toContain("late.csv"));
  return island;
}

describe("T15 F11 the import wizard names a refused late arrival by row (I13)", () => {
  it("RB7-R4 the preview: each issue in four locales with its division (and the cap), never the server's English or the raw code", async () => {
    const cases: { code: string; key: string; args: Record<string, string> }[] = [
      { code: "AMERICANO_LATE_ENTRY_NEEDS_PERSON", key: "americanoLateEntryNeedsPerson", args: { division: "Friday Night" } },
      { code: "AMERICANO_FIELD_CAP", key: "americanoFieldCap", args: { division: "Friday Night", max: "32" } },
      { code: "AMERICANO_ROSTER_LOCKED", key: "americanoRosterLocked", args: { division: "Friday Night" } },
    ];
    let checked = 0;
    for (const locale of LOCALES) {
      for (const c of cases) {
        h.locale = locale;
        const island = await wizard([{ rowNo: 2, column: "divisionSlug", severity: "error", code: c.code, message: SERVER_WORDING, messageArgs: c.args }]);
        const text = island.text();
        const line = say(locale, `import.error.${c.key}`, c.args);
        expect(line, `${locale}: the line names the division`).toContain("Friday Night");
        expect(text, `${locale} ${c.code}`).toContain(line);
        expect(text).toContain(say(locale, `import.issueCode.${c.key}`));
        expect(text).not.toContain(SERVER_WORDING);
        expect(text).not.toContain(c.code);
        if (locale !== "en") expect(line, `${locale}: translated`).not.toBe(say("en", `import.error.${c.key}`, c.args));
        island.unmount?.();
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("RB7-R4 the commit's refusal: the same sentence the panel says, naming the rows; with no rows it still says nothing was imported", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const r of REFUSALS) {
        for (const rows of [[2, 5], [3], undefined]) {
          h.locale = locale;
          const island = await wizard([], { code: r.code, ...r.extra, ...(rows === undefined ? {} : { rows }) });
          (propsOf(island.tree().find((e) => e.type === "button" && propsOf(e).className === "btn btn-primary")!).onClick as () => void)();
          await vi.waitFor(() => expect(banner(island.tree())).toBeTruthy());
          const reason = say(locale, `americano.err.${r.code}`, r.vars);
          const want =
            rows === undefined
              ? say(locale, "import.refusedRows.unnamed", { reason })
              : pluralRuntime(DICTS[locale], "import.refusedRows", rows.length, locale, { rows: new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(rows.map(String)), reason });
          expect(want).toContain(reason);
          expect(textOf(banner(island.tree())!), `${locale} ${r.code} ${JSON.stringify(rows)}`).toBe(want);
          island.unmount?.();
          checked++;
        }
      }
    }
    expect(checked).toBe(36);
  });
});
