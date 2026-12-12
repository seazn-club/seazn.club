// The import's commit refused because the divisions the file fills are not the ones it was planned against (a division is gone, or the
// set the file fills changed): the organiser reads it in their own language, never the server's English and never the raw code. The wizard
// is MOUNTED (hook harness), so deleting its branch is a red: the pure lookup has no way to see the wiring. Expected copy is each
// locale's dictionary entry, and the codes are the ones the server throws (`lib/import-stale-plan.ts`, asserted on the producing side in
// server/usecases/__tests__/entrant-plan-cap.test.ts). Single-sport by nature: the refusal is about divisions, not about a sport.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import { IMPORT_DIVISION_GONE, IMPORT_DIVISIONS_CHANGED, IMPORT_STALE_PLAN_TEXT } from "@/lib/import-stale-plan";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

type Loc = "en" | "es" | "fr" | "nl";
const LOCALES: readonly Loc[] = ["en", "es", "fr", "nl"];
const DICTS = { en, es, fr, nl } as unknown as Record<Loc, Dict>;

const h = vi.hoisted(() => ({ locale: "en" as string }));
const SERVER_WORDING = "server wording - English only, not for the screen";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => true) }));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const runtime = await import("@/lib/i18n-runtime");
  const dicts: Record<string, Dict> = {};
  for (const l of ["en", "es", "fr", "nl"]) dicts[l] = (await import(`../../../dictionaries/${l}/ui.json`)).default as unknown as Dict;
  const msg = Object.fromEntries(Object.keys(dicts).map((l) => [l, (k: string, v?: Record<string, string | number>) => runtime.t(dicts[l]!, k, v)]));
  const plural = Object.fromEntries(Object.keys(dicts).map((l) => [l, (k: string, n: number, v?: Record<string, string | number>) => runtime.plural(dicts[l]!, k, n, l as "en", v)]));
  return { ...actual, useMsg: () => msg[h.locale], useMsgPlural: () => plural[h.locale], useLocaleOrDefault: () => h.locale };
});

import { ImportWizard } from "@/components/v2/import-wizard";

beforeEach(() => {
  h.locale = "en";
});
afterEach(() => vi.unstubAllGlobals());

const say = (l: Loc, key: string) => tRuntime(DICTS[l], key);
type Tree = ReturnType<ReturnType<typeof renderIsland>["tree"]>;
const banner = (tree: Tree) => tree.find((e) => e.type === "p" && String(propsOf(e).className ?? "").includes("bg-red-50"));

const preview = {
  importId: "imp-1", filename: "teams.csv", rowCount: 3, mapping: {},
  plan: {
    ops: [{ kind: "entrant.create", ref: "e1", sourceRows: [2], after: { displayName: "Reds" } }],
    stats: { clubs: 0, teams: 1, persons: 0, entrants: 1, rosters: 0, squads: 0 },
    issues: [],
  },
};

/** The wizard with a preview on screen and a commit the server refuses with `error` (a 409, as the usecase throws it). */
async function wizard(error: Record<string, unknown>) {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    url === "/api/v1/imports"
      ? ({ ok: true, status: 201, json: async () => ({ ok: true, data: preview }) } as Response)
      : ({ ok: false, status: 409, json: async () => ({ ok: false, error: { message: SERVER_WORDING, ...error } }) } as unknown as Response)));
  const island = renderIsland(ImportWizard, { viewerPlan: "community" as const });
  (propsOf(island.tree().find((e) => propsOf(e).id === "import-file")!).onChange as (e: unknown) => void)({ target: { files: [new File(["x"], "teams.csv", { type: "text/csv" })] } });
  await vi.waitFor(() => expect(island.text()).toContain("teams.csv"));
  return island;
}

describe("the commit refused because the file's divisions changed since the preview", () => {
  const codes = [IMPORT_DIVISION_GONE, IMPORT_DIVISIONS_CHANGED] as const;

  it("each code is said in the dictionary's sentence in four languages, never the server's English or the raw code", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const code of codes) {
        h.locale = locale;
        const island = await wizard({ code });
        (propsOf(island.tree().find((e) => e.type === "button" && propsOf(e).className === "btn btn-primary")!).onClick as () => void)();
        await vi.waitFor(() => expect(banner(island.tree())).toBeTruthy());
        const shown = textOf(banner(island.tree())!);
        const want = say(locale, IMPORT_STALE_PLAN_TEXT[code]);
        expect(want, `${locale} ${code}: the dictionary has the sentence`).not.toBe(IMPORT_STALE_PLAN_TEXT[code]);
        expect(shown, `${locale} ${code}`).toBe(want);
        expect(shown).not.toContain(SERVER_WORDING);
        expect(shown).not.toContain(code);
        if (locale !== "en") expect(want, `${locale} ${code}: translated`).not.toBe(say("en", IMPORT_STALE_PLAN_TEXT[code]));
        island.unmount?.();
        checked++;
      }
    }
    expect(checked, "locales x codes driven").toBe(LOCALES.length * codes.length);
  });

  it("the two codes say different things, and any other 409 keeps the server's words", async () => {
    expect(say("en", IMPORT_STALE_PLAN_TEXT[IMPORT_DIVISION_GONE])).not.toBe(say("en", IMPORT_STALE_PLAN_TEXT[IMPORT_DIVISIONS_CHANGED]));
    h.locale = "en";
    const island = await wizard({ code: "SOME_OTHER_CONFLICT" });
    (propsOf(island.tree().find((e) => e.type === "button" && propsOf(e).className === "btn btn-primary")!).onClick as () => void)();
    await vi.waitFor(() => expect(banner(island.tree())).toBeTruthy());
    expect(textOf(banner(island.tree())!), "unrecognised: unchanged behaviour").toBe(SERVER_WORDING);
    island.unmount?.();
  });
});
