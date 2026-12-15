// Owner 2026-12-08: an americano or mexicano seats PEOPLE, so Add stays off until a player is picked or created, with one
// line saying why. Every other format keeps name-only entries. UI only: the server and CSV import are unchanged.
import { describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { NewEntrantFields } from "@/components/v2/entrants-panel";
import { NewPlayerDialog } from "@/components/v2/new-player-dialog";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import type { EffectiveEntrantModel, EntrantKind } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

const active = vi.hoisted(() => ({ locale: "en" }));
vi.mock("@/components/i18n/dict-provider", async () => {
  const { t: translate, plural: pluralise } = await import("@/lib/i18n-runtime");
  const dicts: Record<string, unknown> = {
    en: (await import("@/dictionaries/en/ui.json")).default,
    es: (await import("@/dictionaries/es/ui.json")).default,
    fr: (await import("@/dictionaries/fr/ui.json")).default,
    nl: (await import("@/dictionaries/nl/ui.json")).default,
  };
  return {
    useLocaleOrDefault: () => active.locale,
    useMsg: () => (key: string, vars?: Record<string, string | number>) => translate(dicts[active.locale] as never, key as never, vars),
    useMsgPlural: () => (key: string, count: number, vars?: Record<string, string | number>) =>
      pluralise(dicts[active.locale] as never, key, count, active.locale as never, vars),
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => true) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: vi.fn(async () => ({ id: "p9", full_name: "Zoe Ng", dob: null, gender: null })),
}));

const DICTS: Record<Locale, Record<string, string>> = { en, es, fr, nl } as never;
const HINT = "entrants.add.rotationNeedsPlayer";
const modelOf = (kind: EntrantKind): EffectiveEntrantModel => ({ kinds: [kind], defaultKind: kind, squadNumbers: false, captain: false, maxTeamMembers: null });

function mount(extra: Record<string, unknown>, kind: EntrantKind = "individual") {
  const onSubmit = vi.fn(async () => undefined);
  const island = renderIsland(NewEntrantFields, {
    persons: [{ id: "p1", full_name: "Ana López", dob: null, gender: null }],
    entrantModel: modelOf(kind),
    busy: false,
    onSubmit,
    ...extra,
  } as never);
  const byId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
  const typeName = (value: string) => {
    const input = island.tree().find((el) => el.type === "input" && propsOf(el).placeholder === DICTS[active.locale as Locale]["entrants.add.namePlaceholder.individual"])!;
    (propsOf(input).onChange as (e: unknown) => void)({ target: { value } });
  };
  const tapAna = () => (propsOf(island.tree().find((el) => propsOf(el)["data-person"] === "p1")!).onClick as () => void)();
  // G5 individual form: a picked player sits in the seat (and leaves the chips); the seat's X takes them out again.
  const untapAna = () => (propsOf(byId("entrants-add-individual-remove-1")!).onClick as () => void)();
  const addOff = () => propsOf(byId("entrants-add-submit")!).disabled as boolean;
  const hint = () => {
    const el = byId("entrants-add-needs-player");
    return el ? textOf([el]) : null;
  };
  return { island, onSubmit, byId, typeName, tapAna, untapAna, addOff, hint };
}

describe("americano / mexicano: Add waits for a player", () => {
  it("every other format: a typed name alone still adds, and no hint is drawn", async () => {
    active.locale = "en";
    const f = mount({});
    expect(f.addOff(), "nothing typed, as before").toBe(true);
    f.typeName("Walk In");
    expect(f.addOff()).toBe(false);
    expect(f.hint()).toBeNull();
    await (propsOf(f.byId("entrants-add-submit")!).onClick as () => Promise<void>)();
    expect(f.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ display_name: "Walk In", members: [] }));
  });

  it("rotating: a typed name with nobody picked leaves Add off and says why, in every locale", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      active.locale = locale;
      const f = mount({ rotatesPlayers: true });
      expect(DICTS[locale][HINT], locale).toBeTruthy();
      expect(f.hint(), `${locale}: said before anything is typed`).toBe(DICTS[locale][HINT]);
      f.typeName("Walk In");
      expect(f.addOff(), locale).toBe(true);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
    expect(new Set(LOCALES.map((l) => DICTS[l][HINT])).size, "four different sentences").toBe(LOCALES.length);
  });

  it("picking a player turns Add on and drops the hint; unpicking turns it off again; so does the form's reset", async () => {
    active.locale = "en";
    const f = mount({ rotatesPlayers: true });
    f.tapAna();
    expect([f.addOff(), f.hint()]).toEqual([false, null]);
    f.untapAna();
    expect([f.addOff(), f.hint()]).toEqual([true, DICTS.en[HINT]]);
    f.tapAna();
    await (propsOf(f.byId("entrants-add-submit")!).onClick as () => Promise<void>)();
    expect(f.onSubmit).toHaveBeenCalledWith(expect.objectContaining({ members: [expect.objectContaining({ person_id: "p1" })] }));
    expect([f.addOff(), f.hint()], "ready for the next one").toEqual([true, DICTS.en[HINT]]);
  });

  it("creating a player in the panel turns Add on", async () => {
    active.locale = "en";
    const f = mount({ rotatesPlayers: true });
    (propsOf(f.byId("new-player-open")!).onClick as () => void)();
    const panel = propsOf(f.island.tree().find((el) => el.type === NewPlayerDialog)!) as unknown as Parameters<typeof NewPlayerDialog>[0];
    await panel.onCreate({ full_name: "Zoe Ng", dob: null, gender: null, consent: { public_name: false, public_photo: false } }, null);
    expect([f.addOff(), f.hint()]).toEqual([false, null]);
  });

  it("a late join into a drawn session: Add is off with the one late-join hint, never two lines", () => {
    active.locale = "en";
    let checked = 0;
    for (const plan of ["mexicano", { firstRound: 5, lastRound: 7 }] as const) {
      const f = mount({ rotatesPlayers: true, americanoLateJoin: plan });
      f.typeName("Walk In");
      expect(f.addOff()).toBe(true);
      expect(f.byId("entrants-americano-late-pick")).toBeDefined();
      expect(f.hint()).toBeNull();
      f.tapAna();
      expect(f.addOff()).toBe(false);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a team of one is a player too (the session seats it); with nobody in it Add stays off", () => {
    active.locale = "en";
    const f = mount({ rotatesPlayers: true }, "team");
    const name = f.island.tree().find((el) => el.type === "input" && propsOf(el).placeholder === DICTS.en["entrants.add.namePlaceholder.team"])!;
    (propsOf(name).onChange as (e: unknown) => void)({ target: { value: "Solo Side" } });
    expect(f.addOff()).toBe(true);
    f.tapAna();
    expect(f.addOff()).toBe(false);
  });
});
