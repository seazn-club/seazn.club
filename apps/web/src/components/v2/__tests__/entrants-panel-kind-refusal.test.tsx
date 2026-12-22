// P2 #314: the Entrants tab's add refused because the division does not take that kind reached the organiser as the server's slug
// ("this division doesn't take 'team' entrants"). Said now in the organiser's language with the next step (turn the kind on under
// Entrant kinds, at the top of the same tab). The panel is MOUNTED (hook harness) and its real add handler driven, so deleting the
// branch is a red; the expected copy is each locale's dictionary entry, the kind word the Entrants tab's own label.
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { t as tRuntime } from "@/lib/i18n-runtime";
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

beforeEach(() => {
  Object.assign(h, { locale: "en", refuse: null, posts: 0, personsLoaded: 0 });
});
afterEach(() => vi.unstubAllGlobals());

const say = (l: Loc, key: string, vars?: Record<string, string | number>) => tRuntime(DICTS[l], key, vars);
type Tree = ReturnType<ReturnType<typeof renderIsland>["tree"]>;
const banner = (tree: Tree) => tree.find((e) => e.type === "p" && String(propsOf(e).className ?? "").includes("bg-red-50"));

describe("P2 #314 the Entrants panel says a kind the division does not take, with the next step", () => {
  it("four locales: the dictionary's sentence, never the server's English", async () => {
    const model = { kinds: ["individual"], defaultKind: "individual", squadNumbers: false, captain: false, maxTeamMembers: null } as unknown as EffectiveEntrantModel;
    let checked = 0;
    for (const locale of LOCALES) {
      Object.assign(h, { locale, refuse: { status: 422, code: "ENTRANT_KIND_NOT_ALLOWED", extra: { kind: "team" } }, posts: 0, personsLoaded: 0 });
      const island = renderIsland(EntrantsPanel, {
        divisionId: "div-1", entrants: [], canEdit: true, positionGroups: [], roles: [], entrantModel: model, viewerPlan: "pro" as const, divisionStatus: "active",
        eligibility: { category: null, age_min: null, age_max: null, eligibility_note: null },
      });
      await vi.waitFor(() => expect(h.personsLoaded).toBeGreaterThan(0));
      await new Promise((res) => setTimeout(res, 0));
      const form = island.tree().find((e) => propsOf(e).importControls !== undefined)!;
      await (propsOf(propsOf(form).importControls as ReactElement).onImport as (rows: { name: string }[]) => Promise<unknown>)([{ name: "Ada Okonkwo" }]);
      expect(h.posts, "premise: the add went to the server").toBe(1);
      const kind = say(locale, "divset.entrants.kind.team").toLocaleLowerCase();
      const text = textOf(banner(island.tree())!);
      expect(text, locale).toBe(say(locale, "entrants.error.kindNotAllowed", { kind }));
      expect(text, `${locale}: never the server's words`).not.toContain(SERVER_WORDING);
      island.unmount?.();
      checked++;
    }
    expect(checked).toBe(4);
  });
});
