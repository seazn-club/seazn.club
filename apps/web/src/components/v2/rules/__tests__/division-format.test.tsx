// FMT5 (owner-approved 2026-11-03): the Format button on the Fixtures tab's Division rules card, and the dialog it opens.
//
// The dialog is the C9 builder's picker (`formatPickerFields`, shared, not forked) over the division's own stored format,
// and its Save is three PUTs on one route: a dry run (`?dry_run=1`) that answers what the change would clear; then either a
// plain PUT (nothing generated: nothing to confirm) or, after the organiser confirms the list, `?clear=<token>`. The server
// side of each is server/usecases/__tests__/format-change.test.ts (real database) and the route's is
// app/api/v1/divisions/[id]/stages/__tests__/route.test.ts; this file drives the CLIENT through the hook harness and reads
// what it sends and says.
//
// Expected copy comes from the en dictionary (filled by hand here, never through the component's own formatter), expected
// counts from the preview the test hands the dialog, and expected stages from the templates' own builder.
// Ported here from Settings › Format (removed by FMT5): a stored three-leg league is kept on a save, never clamped; a stored Swiss opens at its rounds and an unpicked one at the field's recommendation
// (division-settings-derived-rounds.test.tsx). The bounds sweep and the stored-legs case moved with the rest of the
// bounds, into lib/__tests__/format-bounds.test.ts.
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { expandWithHooks, propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { UpgradeGate } from "@/components/upgrade-gate";
import { WithReasonTip } from "@/components/v2/desk/reason-tip";
import { LegsChoice } from "@/components/v2/legs-choice";
import { pickTemplate, pickedTemplate } from "@/components/v2/__tests__/_division-builder-driver";
import { DivisionFormatButton, DivisionFormatDialog, formatChipText, type DivisionFormatProps, type DivisionFormatStage } from "@/components/v2/rules/division-format";
import { DivisionRulesStrip } from "@/components/v2/rules/division-rules-strip";
import { ApiV1Error } from "@/lib/client-v1";
import { OPENING_PLAN } from "@/lib/division-builder/model";
import { ThirdPlaceChoice } from "@/components/v2/third-place-choice";
import { GrandFinalChoice } from "@/components/v2/grand-final-choice";
import { THIRD_PLACE_MIN } from "@/lib/third-place";
import { FORMAT_BOUNDS } from "@/lib/format-bounds";
import { FORMAT_CHANGE_REFUSALS, type FormatChangePreview } from "@/lib/format-change";
import { buildTemplateStages, templatesForSport } from "@/lib/format-templates";
import { rulesLineDict } from "@/lib/rules-line";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import enPublic from "@/dictionaries/en/public.json";
import { engineEntrantKinds } from "@/lib/__tests__/_engine-entrant-kinds";

const { apiV1Mock, refresh } = vi.hoisted(() => ({ apiV1Mock: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/div",
}));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/i18n/dict-provider")>()),
  useLocale: () => "en" as const,
}));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: apiV1Mock,
}));

const en = enUi as Record<string, string>;
/** The en sentence for a key, its placeholders filled by hand. */
function say(key: string, vars: Record<string, string | number> = {}): string {
  const raw = en[key];
  if (raw === undefined) throw new Error(`no en copy for ${key}`);
  return Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), raw);
}
const sayN = (key: string, n: number, vars: Record<string, string | number> = {}) => say(`${key}.${n === 1 ? "one" : "other"}`, { count: n, ...vars });

const SPORT = "badminton";
const KINDS = engineEntrantKinds(SPORT);
const OFFER = templatesForSport(SPORT, KINDS).map((t) => t.key);
const URL_BASE = "/api/v1/divisions/d1/stages";

const stagesOf = (template: string, knobs: Partial<{ qualified: number; swissRounds: number; poolCount: number; legs: number }> = {}): DivisionFormatStage[] =>
  buildTemplateStages(template, { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1, ...knobs }).map((d) => ({
    name: d.name,
    kind: d.kind,
    config: d.config ?? null,
    progression: d.progression ?? null,
  }));

function props(over: Partial<DivisionFormatProps> = {}): DivisionFormatProps {
  return {
    divisionId: "d1",
    sportKey: SPORT,
    stages: [],
    offer: OFFER,
    entrantKinds: KINDS,
    templateLocks: {},
    carryAllowed: true,
    viewerPlan: "community",
    entrants: 6,
    places: 2,
    matchMinutes: 30,
    locked: false,
    canEdit: true,
    ...over,
  };
}

/** The tree, with the Modal's footer (a prop, not a child) and the shared legs control opened. */
function expand(node: ReactNode): ReactElement[] {
  return walk(node).flatMap((el) => {
    if (el.type === Modal) return [el, ...expand(propsOf(el).footer as ReactNode)];
    if (el.type === LegsChoice) return [el, ...expand(expandWithHooks(LegsChoice, propsOf(el) as Parameters<typeof LegsChoice>[0]))];
    return [el];
  });
}

const mountDialog = (over: Partial<DivisionFormatProps> = {}, onClose = vi.fn()) => ({
  h: renderIsland(DivisionFormatDialog, { ...props(over), onClose }, expand),
  onClose,
});
type Island = ReturnType<typeof mountDialog>["h"];

const byId = (h: Island, id: string) => h.tree().find((e) => propsOf(e)["data-testid"] === id);
const click = (h: Island, id: string) => {
  const el = byId(h, id);
  if (!el) throw new Error(`no ${id}`);
  (propsOf(el).onClick as () => void)();
};
async function flush() {
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}
const modalTitle = (h: Island) => String(propsOf(h.tree().find((e) => e.type === Modal)!).title);
const boundInput = (h: Island, field: string) => h.tree().find((e) => propsOf(e)["data-format-bound"] === field && e.type === "input");
const type = (h: Island, field: string, value: string) => (propsOf(boundInput(h, field)!).onChange as (e: { target: { value: string } }) => void)({ target: { value } });

type Sent = { seq: number; kind: string; name: string; config?: Record<string, unknown> | null }[];
const calls = () => apiV1Mock.mock.calls.map(([url, init]) => ({ url: String(url), method: (init as { method?: string }).method, json: (init as { json?: Sent }).json }));

const PREVIEW: FormatChangePreview = {
  dry_run: true,
  stages: [
    { id: "s1", name: "Group stage" },
    { id: "s2", name: "Knockout" },
  ],
  fixtures: 12,
  slots: 10,
  courts: 2,
  officials: 0,
  lineups: 0,
  device_links: 0,
  calls: 0,
  voided_scores: 0,
  token: "t0k",
};
const NOTHING: FormatChangePreview = { ...PREVIEW, stages: [], fixtures: 0, slots: 0, courts: 0, token: null };
const refusal = (code: keyof typeof FORMAT_CHANGE_REFUSALS, extra: Record<string, unknown> = {}) =>
  new ApiV1Error(FORMAT_CHANGE_REFUSALS[code].message, 409, code, extra);

beforeEach(() => {
  apiV1Mock.mockReset();
  refresh.mockReset();
});

describe("the Format button (FMT5)", () => {
  it("a reader gets nothing at all", () => {
    expect(renderIsland(DivisionFormatButton, props({ canEdit: false })).tree()).toEqual([]);
  });

  it("open: the purple Format button, which opens the dialog on this division's props", () => {
    const h = renderIsland(DivisionFormatButton, props());
    const button = h.tree().find((e) => propsOf(e)["data-testid"] === "division-rules-format")!;
    expect(textOf(button)).toBe(say("formatChange.button"));
    expect(String(propsOf(button).className)).toContain("bg-purple-600");
    expect(propsOf(button)["aria-disabled"]).toBeUndefined();
    expect(h.tree().some((e) => e.type === DivisionFormatDialog), "closed until pressed").toBe(false);
    (propsOf(button).onClick as () => void)();
    const dialog = h.tree().filter((e) => e.type === DivisionFormatDialog);
    expect(dialog).toHaveLength(1);
    expect(propsOf(dialog[0]!).divisionId).toBe("d1");
    // Closing it from inside: the button is back alone.
    (propsOf(dialog[0]!).onClose as () => void)();
    expect(h.tree().some((e) => e.type === DivisionFormatDialog)).toBe(false);
  });

  it("locked (a result exists): greyed, aria-disabled, the house reason in its bubble, and nothing opens - not even from the old address", () => {
    const h = renderIsland(DivisionFormatButton, props({ locked: true, initialOpen: true }));
    const button = h.tree().find((e) => propsOf(e)["data-testid"] === "division-rules-format")!;
    expect(propsOf(button)["aria-disabled"]).toBe("true");
    expect(propsOf(button).onClick, "no handler to press").toBeUndefined();
    expect(String(propsOf(button).className)).not.toContain("bg-purple-600");
    const tip = h.tree().find((e) => e.type === WithReasonTip)!;
    expect(propsOf(tip).reason).toBe(say(FORMAT_CHANGE_REFUSALS.FORMAT_LOCKED.key));
    expect(say(FORMAT_CHANGE_REFUSALS.FORMAT_LOCKED.key), "the owner's words").toBe("Format is locked once scoring starts.");
    expect(propsOf(tip).reasonTestId).toBe("division-rules-format-reason");
    expect(propsOf(button)["aria-describedby"]).toBe(propsOf(tip).id);
    expect(h.tree().some((e) => e.type === DivisionFormatDialog)).toBe(false);
  });

  // Fix round 1 (review I2): this was titled "a void unlocks it on refresh", which only the server can prove - it is now
  // proved there (format-change.test.ts, "score, void, score again"). What THIS test drives is the button's half: handed
  // `locked` false on a later render (the page's re-read of the predicate), it is live, and it does not pop open.
  it("the prop flips from locked to open on a later render: the button is live to press, and the dialog does not pop open by itself", () => {
    const h = renderIsland(DivisionFormatButton, props({ locked: true, initialOpen: true }));
    expect(h.tree().some((e) => e.type === DivisionFormatDialog)).toBe(false);
    h.rerender(props({ locked: false, initialOpen: true }));
    const button = h.tree().find((e) => propsOf(e)["data-testid"] === "division-rules-format")!;
    expect(propsOf(button)["aria-disabled"], "now open to press").toBeUndefined();
    expect(h.tree().some((e) => e.type === DivisionFormatDialog), "but not opened for the organiser").toBe(false);
  });

  it("the old Settings › Format address (initialOpen) opens the dialog on first render; without it, closed", () => {
    expect(renderIsland(DivisionFormatButton, props({ initialOpen: true })).tree().some((e) => e.type === DivisionFormatDialog)).toBe(true);
    expect(renderIsland(DivisionFormatButton, props({ initialOpen: false })).tree().some((e) => e.type === DivisionFormatDialog)).toBe(false);
  });
});

describe("the card's chip names the current format", () => {
  const msg = (key: string) => say(key);
  it("no stages: 'No format yet'; a template's stages: its name; a hand-built graph: 'Custom format'", () => {
    expect(formatChipText([], msg as never)).toBe(say("formatChange.chip.none"));
    expect(formatChipText(stagesOf("league_ko"), msg as never)).toBe(say("format.template.league_ko.label"));
    expect(formatChipText(stagesOf("swiss"), msg as never)).toBe(say("format.template.swiss.label"));
    const custom = [...stagesOf("league"), { name: "Odd", kind: "ladder", config: {}, progression: null }];
    expect(formatChipText(custom, msg as never)).toBe(say("formatChange.chip.custom"));
  });

  it("the Division rules card draws the chip and the Format button FIRST, only when handed a format and never in the builder's draft", () => {
    const strip = (format: DivisionFormatProps | undefined) =>
      renderToStaticMarkup(
        <DictProvider dict={enUi as Dict} locale="en">
          <DivisionRulesStrip
            viewerPlan="pro"
            divisionId="d1"
            sportKey={SPORT}
            variantKey={null}
            divisionConfig={{}}
            divisionTiebreakers={null}
            tableKinds={["league"]}
            canEdit
            ruleDict={rulesLineDict(enPublic as Dict)}
            variants={[]}
            lockedFields={[]}
            onlineChessOffered={false}
            format={format}
          />
        </DictProvider>,
      );
    const html = strip(props({ stages: stagesOf("league_ko") }));
    expect(html).toContain('data-testid="division-rules-format-chip"');
    expect(html).toContain(say("format.template.league_ko.label"));
    const formatAt = html.indexOf('data-testid="division-rules-format"');
    expect(formatAt).toBeGreaterThan(-1);
    let toggles = 0;
    for (const id of ["format", "points", "tiebreaks"]) {
      const at = html.indexOf(`data-testid="division-rules-toggle-${id}"`);
      if (at === -1) continue;
      expect(formatAt, `Format comes before the ${id} toggle`).toBeLessThan(at);
      toggles++;
    }
    expect(toggles, "premise: Match rules, Points and Tie-breaks are drawn beside it").toBe(3);
    const none = strip(undefined);
    expect(none).not.toContain('data-testid="division-rules-format-chip"');
    expect(none).not.toContain('data-testid="division-rules-format"');
  });
});

describe("the Format dialog: the picker over the division's own format", () => {
  it("opens on the stored format and its knobs (league_ko with Top 6), with the lead counting the division's field and courts", () => {
    const { h } = mountDialog({ stages: stagesOf("league_ko", { qualified: 6 }) });
    expect(pickedTemplate(h as never)).toBe("league_ko");
    expect(Number(propsOf(boundInput(h, "qualify")!).value)).toBe(6);
    expect(textOf(byId(h, "division-format-lead")!)).toBe(sayN("formatChange.lead", 6, { places: sayN("divBuilder.places.court", 2) }));
    expect(modalTitle(h)).toBe(say("formatChange.button"));
  });

  it("the empty case: no stages, no entrants - the builder's opening plan stands in, and the lead says so", () => {
    const { h } = mountDialog({ stages: [], entrants: 0, places: 0 });
    expect(pickedTemplate(h as never), "an opening format is picked").toBeDefined();
    expect(textOf(byId(h, "division-format-lead")!)).toBe(
      say("formatChange.lead.noEntrants", { count: OPENING_PLAN.entrants, places: sayN("divBuilder.places.court", 1) }),
    );
  });

  it("a hand-built graph says Save replaces it, and opens on the opening format", () => {
    const custom = [...stagesOf("league"), { name: "Odd", kind: "ladder", config: {}, progression: null }];
    const { h } = mountDialog({ stages: custom });
    expect(h.text()).toContain(say("formatChange.customNote"));
    expect(pickedTemplate(h as never)).toBeDefined();
    // A template's stages carry no such note.
    expect(mountDialog({ stages: stagesOf("league") }).h.text()).not.toContain(say("formatChange.customNote"));
  });

  it("a stored Swiss opens at its rounds; an unpicked Swiss at the field's recommendation, under the field's guidance (X-SW-16)", () => {
    const { h } = mountDialog({ stages: stagesOf("swiss", { swissRounds: 7 }), entrants: 20 });
    expect(Number(propsOf(boundInput(h, "swissRounds")!).value)).toBe(7);

    // X-SW-16 (engine rulebook row, signed 252): the recommended count is the smaller of the field-size band and the safe
    // maximum floor(n/2); the hard maximum is n-1 for an even field, n for an odd one. Written here from the row's text,
    // never read back from lib/swiss-rounds.ts or the dialog.
    const band = (n: number) => (n <= 8 ? 3 : n <= 16 ? 4 : n <= 32 ? 5 : n <= 64 ? 6 : 7);
    const safeMax = (n: number) => Math.floor(n / 2);
    const hardMax = (n: number) => (n % 2 === 0 ? n - 1 : n);
    // n=2..5 are the cap's witnesses: the safe maximum is BELOW the band, so only min(band, floor(n/2)) answers (n=5: band 3,
    // safe maximum 2 -> 2; the bare band, or ceil(log2 5) = 3, would say 3). The rest sit on the band edges and past the
    // last one, where the band is the smaller (n=20: band 5, safe maximum 10 -> 5).
    const fields = [2, 3, 4, 5, 8, 9, 16, 17, 20, 32, 33, 64, 65];
    let capped = 0;
    let banded = 0;
    for (const n of fields) {
      const want = Math.min(band(n), safeMax(n));
      if (safeMax(n) < band(n)) capped += 1;
      else banded += 1;
      const { h: fresh } = mountDialog({ stages: stagesOf("league"), entrants: n });
      pickTemplate(fresh as never, "swiss");
      expect(Number(propsOf(boundInput(fresh, "swissRounds")!).value), `n=${n}: the Rounds box opens at the recommendation`).toBe(want);
      expect(textOf(byId(fresh, "builder-swiss-rounds-guidance")!), `n=${n}: the guidance line says it`).toBe(
        sayN("swiss.rounds.guidance", want, { n, hardMax: hardMax(n) }),
      );
    }
    // Anti-vacuity: the sweep ran every field, and both sides of the min() were reached.
    expect(capped + banded).toBe(fields.length);
    expect(capped, "fields where the cap bites (n=2..5)").toBe(4);
    expect(banded, "fields where the band is the smaller").toBeGreaterThan(0);
  });
});

// P1 G3 (#76): a Swiss whose rounds are automatic stores a placeholder (5) the draw replaces. Re-applying the format must
// not turn that placeholder into a fixed count.
describe("P1 G3: the Format dialog keeps an automatic Swiss automatic until a number is typed", () => {
  const automatic = () => stagesOf("swiss", { swissRounds: 5 }).map((st) => ({ ...st, config: { ...st.config, roundsAuto: true } }));
  // X-SW-16, eight entrants: band 3, safe maximum 4 - so 3, never the placeholder's 5.
  const ENTRANTS = 8;
  const DEFAULT = 3;
  const save = async (stages: DivisionFormatStage[], typed: string | null) => {
    apiV1Mock.mockReset();
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages, entrants: ENTRANTS });
    const opened = Number(propsOf(boundInput(h, "swissRounds")!).value);
    if (typed !== null) type(h, "swissRounds", typed);
    click(h, "division-format-save");
    await flush();
    const sent = calls();
    expect(sent.length, "the dry run and the write").toBe(2);
    expect(sent[1]!.json).toEqual(sent[0]!.json);
    return { opened, config: sent[1]!.json![0]!.config! };
  };

  it("opens at the field's count, and an unchanged Save sends the flag, not a fixed 5", async () => {
    const { opened, config } = await save(automatic(), null);
    expect(opened).toBe(DEFAULT);
    expect(config).toMatchObject({ rounds: DEFAULT, roundsAuto: true });
  });

  it("a typed number is fixed, even when it is the number the box already showed", async () => {
    let checked = 0;
    for (const typed of ["4", String(DEFAULT)]) {
      const { config } = await save(automatic(), typed);
      expect(config.rounds, `typed ${typed}`).toBe(Number(typed));
      expect(config, `typed ${typed}`).not.toHaveProperty("roundsAuto");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(2);
  });

  it("a Swiss with a fixed count is sent as it is, and gains no flag", async () => {
    const { opened, config } = await save(stagesOf("swiss", { swissRounds: 7 }), null);
    expect(opened).toBe(7);
    expect(config.rounds).toBe(7);
    expect(config).not.toHaveProperty("roundsAuto");
  });
});

// T15 F10 (review m-7): Save on the format the division already has must not undo what its settings card stores.
describe("T15 F10 m-7 re-applying an americano or mexicano keeps the card's courts and rounds", () => {
  const stored = (mode: "americano" | "mexicano", over: Record<string, unknown>) => stagesOf(mode).map((s) => ({ ...s, config: { ...s.config, ...over } }));
  const sentConfig = async (stages: DivisionFormatStage[], pick: string | null) => {
    apiV1Mock.mockReset();
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages, entrants: 16, places: 4 });
    if (pick !== null) pickTemplate(h as never, pick);
    click(h, "division-format-save");
    await flush();
    const sent = calls();
    expect(sent.length, "the dry run and the write").toBe(2);
    return sent[1]!.json![0]!.config as { mode: string; courtCount: number; rounds: number };
  };

  it("the stored 3 courts and 11 rounds are sent back; another format starts at its own (16 players on 4 courts: 4, the template's 7)", async () => {
    // differential: today { courtCount: 4, rounds: 7 } for the same format - the card's 3 and 11 were overwritten, unsaid.
    const offer = props().offer;
    expect([offer.includes("americano"), offer.includes("mexicano")], "premise: both are offered").toEqual([true, true]);
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      const other = mode === "americano" ? "mexicano" : "americano";
      expect(await sentConfig(stored(mode, { courtCount: 3, rounds: 11 }), null), `${mode} again`).toMatchObject({ mode, courtCount: 3, rounds: 11 });
      expect(await sentConfig(stored(mode, { courtCount: 3, rounds: 11 }), other), `${mode} to ${other}`).toMatchObject({ mode: other, courtCount: 4, rounds: 7 });
      expect(await sentConfig(stored(mode, { courtCount: undefined, rounds: undefined }), null), `${mode}, nothing stored`).toMatchObject({ mode, courtCount: 4, rounds: 7 });
      checked += 3;
    }
    expect(checked).toBe(6);
  });
});

// T15 fix round 2 (re-review section C, F9): the sign-ups so far are not the field. Generate fits the stored courts to who is there.
describe("T15 fix round 2: an americano picked in the Format dialog stores the division's courts, not what the sign-ups so far fill", () => {
  it("8 of 32 signed up on 8 courts stores 8; nobody yet, 5 courts, stores 5; 11 courts stores the most a session takes (32 players: 8)", async () => {
    // differential: today 8 sign-ups store 2, so 32 players are later drawn on 2 courts; with nobody signed up the template's 2 is stored.
    let checked = 0;
    for (const mode of ["americano", "mexicano"] as const) {
      for (const [entrants, places, want] of [[8, 8, 8], [0, 5, 5], [32, 11, 8], [16, 1, 1]] as const) {
        apiV1Mock.mockReset();
        apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
        const { h } = mountDialog({ stages: [], entrants, places });
        pickTemplate(h as never, mode);
        click(h, "division-format-save");
        await flush();
        expect((calls()[1]!.json![0]!.config as { courtCount: number }).courtCount, `${mode}: ${entrants} signed up, ${places} courts`).toBe(want);
        checked++;
      }
    }
    expect(checked).toBe(8);
  });
});

// P1 G3: the dialog keeps the group count a Groups -> Super groups -> Knockout already has, so a Save does not reshape it to
// whoever has signed up since.
describe("P1 G3: a stored super groups division keeps its group count on Save", () => {
  it("six groups stay six with 14 signed up, and Save sends the three stages", async () => {
    const stages: DivisionFormatStage[] = buildTemplateStages("groups_super_ko", { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1, superGroups: 6 }).map((d) => ({
      name: d.name,
      kind: d.kind,
      config: d.config,
      progression: d.progression,
    }));
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages, entrants: 14 });
    expect(pickedTemplate(h as never), "it opens on its own format").toBe("groups_super_ko");
    click(h, "division-format-save");
    await flush();
    const sent = calls()[1]!.json as { kind: string; config: { pools?: { count: number } } }[];
    expect(sent.map((x) => x.kind)).toEqual(["group", "group", "knockout"]);
    expect(sent[0]!.config.pools).toEqual({ count: 6 });
  });

  // Review I1: the count can be changed here - the draw refuses a count the sign-ups cannot fill, and this is its control.
  it("shows the stored count in the Pools box, and Save sends the count typed there", async () => {
    const stages: DivisionFormatStage[] = buildTemplateStages("groups_super_ko", { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1, superGroups: 6 }).map((d) => ({
      name: d.name,
      kind: d.kind,
      config: d.config,
      progression: d.progression,
    }));
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages, entrants: 11 });
    expect(propsOf(boundInput(h, "pools")!).value).toBe(6);
    (propsOf(boundInput(h, "pools")!).onChange as (e: unknown) => void)({ target: { value: "5" } });
    click(h, "division-format-save");
    await flush();
    expect((calls()[1]!.json as { config: { pools?: { count: number } } }[])[0]!.config.pools).toEqual({ count: 5 });
  });

  // Owner ruling: only new divisions are drawn group-mates apart. One drawn with a snake keeps it on Save.
  it("keeps the draw the division has: a stored snake stays a snake", async () => {
    const stages: DivisionFormatStage[] = buildTemplateStages("groups_super_ko", { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1, superGroups: 4 }).map((d, i) => ({
      name: d.name,
      kind: d.kind,
      config: d.config,
      progression: i === 1 ? { sources: d.progression!.sources, placement: "snake" as const, timing: "setup" as const } : d.progression,
    }));
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages, entrants: 16 });
    click(h, "division-format-save");
    await flush();
    const sent = (calls()[1]!.json as unknown as { progression: unknown }[])[1]!.progression;
    expect(sent).toEqual(stages[1]!.progression);
  });
});

describe("Save: the dry run, then the write (FMT5)", () => {
  it("no fixtures: the dry run answers no token, so ONE plain PUT of the same body follows - no confirm - and the page refreshes", async () => {
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h, onClose } = mountDialog({ stages: [] });
    pickTemplate(h as never, "league_ko");
    click(h, "division-format-save");
    await flush();
    const sent = calls();
    expect(sent.map((c) => [c.method, c.url])).toEqual([
      ["PUT", `${URL_BASE}?dry_run=1`],
      ["PUT", URL_BASE],
    ]);
    expect(sent[1]!.json).toEqual(sent[0]!.json);
    const want = buildTemplateStages("league_ko", { qualified: 4, swissRounds: 5, poolCount: 2, legs: 1 });
    expect(sent[1]!.json!.map((s) => [s.seq, s.kind, s.name])).toEqual(want.map((d, i) => [i + 1, d.kind, d.name]));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(byId(h, "division-format-confirm")).toBeUndefined();
  });

  it("fixtures: the confirm lists what goes - N stages by name, M unplayed fixtures, K slots on C courts - and nothing is written yet", async () => {
    apiV1Mock.mockResolvedValueOnce(PREVIEW);
    const { h, onClose } = mountDialog({ stages: stagesOf("groups_ko") });
    pickTemplate(h as never, "league");
    click(h, "division-format-save");
    await flush();
    expect(calls()).toHaveLength(1);
    expect(byId(h, "division-format-confirm")).toBeDefined();
    expect(modalTitle(h)).toBe(say("formatChange.confirm.title", { format: say("format.template.league.label") }));
    const items = walk(byId(h, "division-format-clears")!).filter((e) => e.type === "li");
    expect(items.map((e) => [propsOf(e)["data-clear"], textOf(e)])).toEqual([
      ["stages", sayN("formatChange.confirm.stages", 2, { names: "Group stage, Knockout" })],
      ["fixtures", sayN("formatChange.confirm.fixtures", 12)],
      ["slots", sayN("formatChange.confirm.slots", 10, { places: sayN("divBuilder.places.court", 2) })],
    ]);
    expect(h.text()).toContain(say("formatChange.confirm.safe"));
    expect(h.text()).toContain(say("formatChange.confirm.stay"));
    expect(h.text(), "no device link: nothing about printed sheets").not.toContain(say("formatChange.confirm.sheetsStop"));
    expect(textOf(byId(h, "division-format-keep")!)).toBe(say("formatChange.confirm.keep", { format: say("format.template.groups_ko.label") }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("the setup it clears is listed only where there is some, and live remote-scoring links are named with the sheets that stop", async () => {
    apiV1Mock.mockResolvedValueOnce({ ...PREVIEW, slots: 3, courts: 0, officials: 2, lineups: 1, device_links: 4, calls: 1 });
    const { h } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    const items = walk(byId(h, "division-format-clears")!).filter((e) => e.type === "li");
    expect(items.map((e) => propsOf(e)["data-clear"])).toEqual(["stages", "fixtures", "slots", "officials", "lineups", "remoteLinks", "calls"]);
    expect(textOf(items[2]!)).toBe(sayN("formatChange.confirm.slotsNoCourt", 3));
    expect(textOf(items[5]!)).toBe(sayN("formatChange.confirm.remoteLinks", 4));
    expect(textOf(items[6]!)).toBe(sayN("formatChange.confirm.calls", 1));
    expect(h.text()).toContain(say("formatChange.confirm.sheetsStop"));
  });

  // Re-review r1-m1: a board whose only scores were all voided is open (ruling I2), but the clear deletes those entries.
  // The lead then names them instead of "Nothing has been played yet"; at none, the plain lead stands.
  it("voided scores: the lead says how many will be deleted, never 'nothing has been played'; none: the plain lead", async () => {
    for (const n of [3, 1]) {
      apiV1Mock.mockResolvedValueOnce({ ...PREVIEW, voided_scores: n });
      const { h } = mountDialog({ stages: stagesOf("league") });
      click(h, "division-format-save");
      await flush();
      expect(textOf(byId(h, "division-format-safe")!), `${n} voided`).toBe(sayN("formatChange.confirm.safeVoided", n));
      expect(h.text(), `${n} voided`).not.toContain(say("formatChange.confirm.safe"));
    }
    apiV1Mock.mockResolvedValueOnce({ ...PREVIEW, voided_scores: 0 });
    const { h } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    expect(textOf(byId(h, "division-format-safe")!)).toBe(say("formatChange.confirm.safe"));
  });

  // Controller ruling I1 (fix round 1): a live remote-scoring link is not refused; the confirm says how many stop working,
  // and only when there is one. The server counts live links only (format-change.test.ts), so one, then none.
  it("one live remote-scoring link: its own line, in the singular; none: no line and no sheets warning", async () => {
    apiV1Mock.mockResolvedValueOnce({ ...PREVIEW, device_links: 1 });
    const { h } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    const line = walk(byId(h, "division-format-clears")!).find((e) => propsOf(e)["data-clear"] === "remoteLinks");
    expect(textOf(line!)).toBe(say("formatChange.confirm.remoteLinks.one", { count: 1 }));

    apiV1Mock.mockResolvedValueOnce({ ...PREVIEW, device_links: 0 });
    const { h: none } = mountDialog({ stages: stagesOf("league") });
    click(none, "division-format-save");
    await flush();
    const kinds = walk(byId(none, "division-format-clears")!).filter((e) => e.type === "li").map((e) => propsOf(e)["data-clear"]);
    expect(kinds, "anti-vacuity: the list itself is drawn").toContain("fixtures");
    expect(kinds).not.toContain("remoteLinks");
    expect(none.text()).not.toContain(say("formatChange.confirm.sheetsStop"));
  });

  it("Clear sends the previewed body with its token, ONE write, then closes and refreshes", async () => {
    apiV1Mock.mockResolvedValueOnce(PREVIEW).mockResolvedValueOnce([]);
    const { h, onClose } = mountDialog({ stages: stagesOf("groups_ko") });
    pickTemplate(h as never, "league");
    click(h, "division-format-save");
    await flush();
    click(h, "division-format-clear");
    await flush();
    const sent = calls();
    expect(sent.map((c) => c.url)).toEqual([`${URL_BASE}?dry_run=1`, `${URL_BASE}?clear=t0k`]);
    expect(sent[1]!.json).toEqual(sent[0]!.json);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("Keep closes and writes nothing", async () => {
    apiV1Mock.mockResolvedValueOnce(PREVIEW);
    const { h, onClose } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    click(h, "division-format-keep");
    await flush();
    expect(calls()).toHaveLength(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("the board moved under the open confirm: the STALE refusal's fresh counts replace the list, said so; the second Clear sends the NEW token", async () => {
    const fresh: FormatChangePreview = { ...PREVIEW, fixtures: 14, slots: 12, token: "n3w" };
    apiV1Mock
      .mockResolvedValueOnce(PREVIEW)
      .mockRejectedValueOnce(refusal("FORMAT_CHANGE_STALE", { preview: fresh }))
      .mockResolvedValueOnce([]);
    const { h, onClose } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    expect(byId(h, "division-format-stale")).toBeUndefined();
    click(h, "division-format-clear");
    await flush();
    expect(textOf(byId(h, "division-format-stale")!)).toBe(say("formatChange.err.FORMAT_CHANGE_STALE"));
    const fixtures = walk(byId(h, "division-format-clears")!).find((e) => propsOf(e)["data-clear"] === "fixtures")!;
    expect(textOf(fixtures)).toBe(sayN("formatChange.confirm.fixtures", 14));
    expect(onClose, "still open for the second look").not.toHaveBeenCalled();
    click(h, "division-format-clear");
    await flush();
    expect(calls().map((c) => c.url)).toEqual([`${URL_BASE}?dry_run=1`, `${URL_BASE}?clear=t0k`, `${URL_BASE}?clear=n3w`]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a refusal at the dry run is said in words on the picker, and nothing else is sent (locked; a live stream names its match)", async () => {
    apiV1Mock.mockRejectedValueOnce(refusal("FORMAT_LOCKED"));
    const { h, onClose } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    expect(textOf(byId(h, "division-format-error")!)).toBe(say("formatChange.err.FORMAT_LOCKED"));
    expect(byId(h, "division-format-confirm")).toBeUndefined();
    expect(calls()).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    // Review m6b: a first result landed while the dialog was open - the page re-reads the lock, so the button behind greys.
    expect(refresh, "FORMAT_LOCKED refreshes the page").toHaveBeenCalledTimes(1);

    apiV1Mock.mockRejectedValueOnce(refusal("FORMAT_STREAM_LIVE", { fixture_no: 7 }));
    click(h, "division-format-save");
    await flush();
    expect(textOf(byId(h, "division-format-error")!)).toBe(say("formatChange.err.FORMAT_STREAM_LIVE", { match: say("rules.err.match", { n: 7 }) }));
    expect(refresh, "any other refusal leaves the page as it is").toHaveBeenCalledTimes(1);
  });

  // Review m6a (fix round 1): the dry run found nothing to clear, but fixtures were generated before the plain PUT landed. That
  // PUT is refused FORMAT_CHANGE_CONFIRM with the board as it is now; the dialog opens the confirm on it, flagged as changed,
  // instead of an error asking for a confirm step it never showed. The confirm's Clear then sends that preview's token.
  it("fixtures appear between the dry run and the plain save: the CONFIRM refusal opens the confirm on its own counts; Clear sends its token", async () => {
    const appeared: FormatChangePreview = { ...PREVIEW, stages: [{ id: "s1", name: "League" }], fixtures: 6, slots: 0, courts: 0, token: "l4te" };
    apiV1Mock
      .mockResolvedValueOnce(NOTHING)
      .mockRejectedValueOnce(refusal("FORMAT_CHANGE_CONFIRM", { preview: appeared }))
      .mockResolvedValueOnce([]);
    const { h, onClose } = mountDialog({ stages: stagesOf("league") });
    pickTemplate(h as never, "league_ko");
    click(h, "division-format-save");
    await flush();
    expect(byId(h, "division-format-error"), "no error sentence").toBeUndefined();
    expect(byId(h, "division-format-confirm")).toBeDefined();
    expect(textOf(byId(h, "division-format-stale")!)).toBe(say("formatChange.err.FORMAT_CHANGE_STALE"));
    const items = walk(byId(h, "division-format-clears")!).filter((e) => e.type === "li");
    expect(items.map((e) => [propsOf(e)["data-clear"], textOf(e)])).toEqual([
      ["stages", sayN("formatChange.confirm.stages", 1, { names: "League" })],
      ["fixtures", sayN("formatChange.confirm.fixtures", 6)],
    ]);
    expect(onClose).not.toHaveBeenCalled();
    click(h, "division-format-clear");
    await flush();
    const sent = calls();
    expect(sent.map((c) => c.url)).toEqual([`${URL_BASE}?dry_run=1`, URL_BASE, `${URL_BASE}?clear=l4te`]);
    expect(sent[2]!.json, "the body the organiser saved").toEqual(sent[0]!.json);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // Review m2's client half: someone else's change emptied the board under the open confirm, so the STALE refusal's preview
  // has no fixture and no token. The list names the stages alone (no "0 unplayed fixtures"), and Clear sends no token.
  it("the board was emptied under the open confirm: the fresh list has no fixture line, and Clear sends no token", async () => {
    const emptied: FormatChangePreview = { ...NOTHING, stages: [{ id: "s9", name: "Knockout" }] };
    apiV1Mock
      .mockResolvedValueOnce(PREVIEW)
      .mockRejectedValueOnce(refusal("FORMAT_CHANGE_STALE", { preview: emptied }))
      .mockResolvedValueOnce([]);
    const { h, onClose } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    click(h, "division-format-clear");
    await flush();
    const items = walk(byId(h, "division-format-clears")!).filter((e) => e.type === "li");
    expect(items.map((e) => [propsOf(e)["data-clear"], textOf(e)])).toEqual([["stages", sayN("formatChange.confirm.stages", 1, { names: "Knockout" })]]);
    click(h, "division-format-clear");
    await flush();
    expect(calls().map((c) => c.url)).toEqual([`${URL_BASE}?dry_run=1`, `${URL_BASE}?clear=t0k`, URL_BASE]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a plan gate answers with the upgrade card, not a sentence", async () => {
    apiV1Mock.mockRejectedValueOnce(new ApiV1Error("payment required", 402, "PAYMENT_REQUIRED", { feature_key: "formats.double_elim" }));
    const { h } = mountDialog({ stages: stagesOf("league") });
    click(h, "division-format-save");
    await flush();
    const gate = h.tree().find((e) => e.type === UpgradeGate && propsOf(e).feature === "formats.double_elim");
    expect(gate).toBeDefined();
    expect(byId(h, "division-format-error")).toBeUndefined();
  });

  it("a knob outside its bounds is refused before anything is sent; back inside, the save goes", async () => {
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    // A division as large as the widest Top N, so the field (W5 T12b: a cut the field cannot supply is refused too) is not what refuses the save.
    const { h } = mountDialog({ stages: stagesOf("league_ko"), entrants: FORMAT_BOUNDS.qualify.max });
    type(h, "qualify", String(FORMAT_BOUNDS.qualify.max + 8));
    click(h, "division-format-save");
    await flush();
    expect(calls(), "nothing sent").toHaveLength(0);
    expect(textOf(byId(h, "division-format-error")!)).toBe(
      say("wizard.err.formatBound", { field: say("wizard.qualify"), min: FORMAT_BOUNDS.qualify.min, max: FORMAT_BOUNDS.qualify.max }),
    );
    type(h, "qualify", String(FORMAT_BOUNDS.qualify.max));
    click(h, "division-format-save");
    await flush();
    expect(calls()).toHaveLength(2);
    expect(byId(h, "division-format-error")).toBeUndefined();
  });
});

describe("X-BD-1 the dialog judges the division's own field, as the builder judges its plan", () => {
  // differential: Save accepted 4 pools for a division of 7 (only the 2..8 bounds were read); the server's first Generate then refused it.
  it("7 entrants in 4 pools is refused before anything is sent, naming 3; 3 pools (floor(7/3)=2) saves", async () => {
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages: stagesOf("groups_ko", { poolCount: 4 }), entrants: 7 });
    click(h, "division-format-save");
    await flush();
    expect(calls(), "nothing sent").toHaveLength(0);
    expect(textOf(byId(h, "division-format-error")!)).toBe(say("wizard.err.poolSize", { field: say("wizard.pools"), pools: 4, required: 8, entrants: 7, suggested: 3 }));
    type(h, "pools", "3");
    click(h, "division-format-save");
    await flush();
    expect(calls()).toHaveLength(2);
    expect(byId(h, "division-format-error")).toBeUndefined();
  });

  it("a division with no field yet (under 2 entrants) is not judged against it: the builder's stand-in plan is no field", async () => {
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages: stagesOf("groups_ko", { poolCount: 4 }), entrants: 0 });
    click(h, "division-format-save");
    await flush();
    expect(calls(), "the save goes").toHaveLength(2);
    expect(byId(h, "division-format-error")).toBeUndefined();
  });
});

describe("X-BD-8 the dialog judges the division's own cut against its own field", () => {
  // differential: Save accepted a top 8 for a division of 6 (only the 2..32 bounds were read); the server met it at Complete.
  it("a top 8 of 6 entrants is refused before anything is sent, naming 6; 6 of 6 saves", async () => {
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages: stagesOf("league_ko"), entrants: 6 });
    type(h, "qualify", "8");
    click(h, "division-format-save");
    await flush();
    expect(calls(), "nothing sent").toHaveLength(0);
    expect(textOf(byId(h, "division-format-error")!)).toBe(say("wizard.err.cutExceedsField", { field: say("wizard.qualify"), qualified: 8, entrants: 6, pools: 1, max: 6 }));
    type(h, "qualify", "6");
    click(h, "division-format-save");
    await flush();
    expect(calls()).toHaveLength(2);
    expect(byId(h, "division-format-error")).toBeUndefined();
  });

  it("a division with no field yet is not judged against it (the empty case)", async () => {
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages: stagesOf("league_ko"), entrants: 0 });
    type(h, "qualify", "8");
    click(h, "division-format-save");
    await flush();
    expect(calls(), "the save goes").toHaveLength(2);
  });
});

describe("a stored format is kept as it is, never clamped (ported from Settings › Format)", () => {
  it("a stored three-leg league opens picked as League with its 3 legs shown (a league has no template of its own for its legs) and a save keeps them", async () => {
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    // differential: today detectTemplate answered a retired template key for legs >= 3
    const stored: DivisionFormatStage[] = [{ kind: "league", name: "League", config: { legs: 3 }, progression: null }];
    const { h } = mountDialog({ stages: stored, offer: templatesForSport(SPORT, KINDS, "league").map((t) => t.key) });
    expect(pickedTemplate(h as never)).toBe("league");
    const legs = h.tree().find((e) => e.type === LegsChoice);
    expect(legs, "the legs control is drawn").toBeTruthy();
    expect((propsOf(legs!) as { value: number }).value, "its stored count is the one shown").toBe(3);
    click(h, "division-format-save");
    await flush();
    expect(calls()[1]!.json!.map((s) => [s.kind, (s.config as { legs?: number }).legs])).toEqual([["league", 3]]);
  });
});

describe("X-DE-9: a re-Apply of the Format dialog carries the LIVE Grand final setting (Task 9's carry)", () => {
  // `replaceStages` keeps a stored `bracketReset` only when the incoming key is ABSENT; the double_elim template's own draft carries an explicit true.
  // So the dialog must open on what is STORED and send it back - or a re-Apply over a Single match would silently turn the reset on.
  const storedDe = (config: Record<string, unknown> | null): DivisionFormatStage[] => [{ kind: "double_elim", name: "Double elimination", config, progression: null }];
  const sentReset = async (config: Record<string, unknown> | null, choose?: boolean) => {
    apiV1Mock.mockReset();
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages: storedDe(config), offer: OFFER });
    const control = h.tree().find((e) => e.type === GrandFinalChoice);
    expect(control, "the Grand final control is drawn for a stored double elimination").toBeTruthy();
    const opened = (propsOf(control!) as { value: boolean }).value;
    if (choose !== undefined) (propsOf(control!) as { onChange: (v: boolean) => void }).onChange(choose);
    click(h, "division-format-save");
    await flush();
    expect(calls(), "the dry run, then the save").toHaveLength(2);
    return { opened, sent: (calls()[1]!.json![0]!.config as { bracketReset?: boolean }).bracketReset };
  };

  it("the dialog opens on the stored setting and an untouched Save sends it back: Single match stays false, Reset if needed stays true (counts)", async () => {
    let checked = 0;
    for (const [config, want] of [[{ bracketReset: false }, false], [{ bracketReset: true }, true], [{}, false], [null, false]] as const) {
      const { opened, sent } = await sentReset(config as Record<string, unknown> | null);
      expect(opened, JSON.stringify(config)).toBe(want);
      expect(sent, `${JSON.stringify(config)} re-applied`).toBe(want);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a choice made in the dialog is what the Save sends, both ways", async () => {
    expect((await sentReset({ bracketReset: true }, false)).sent).toBe(false);
    expect((await sentReset({ bracketReset: false }, true)).sent).toBe(true);
  });

  it("a division on another format opens at the default a new double elimination is created with, and switching to one sends it", async () => {
    apiV1Mock.mockReset();
    apiV1Mock.mockResolvedValueOnce(NOTHING).mockResolvedValueOnce([]);
    const { h } = mountDialog({ stages: stagesOf("league"), offer: OFFER });
    expect(h.tree().find((e) => e.type === GrandFinalChoice), "no double elimination picked: no control").toBeUndefined();
    pickTemplate(h, "double_elim");
    const control = h.tree().find((e) => e.type === GrandFinalChoice);
    expect((propsOf(control!) as { value: boolean }).value).toBe(true);
    click(h, "division-format-save");
    await flush();
    expect((calls()[1]!.json![0]!.config as { bracketReset?: boolean }).bracketReset).toBe(true);
  });
});

describe("M-5: the Format dialog offers the Play-off on the division's REAL field, never the opening plan's stand-in", () => {
  it("under 2 entrants the picker is handed 0 (Play-off not offered), not the builder's opening 16; from 2 up it is handed the count", () => {
    let seen = 0;
    for (const entrants of [0, 1, 3, THIRD_PLACE_MIN, 6]) {
      const { h } = mountDialog({ stages: stagesOf("knockout"), entrants });
      const choice = h.tree().find((e) => e.type === ThirdPlaceChoice);
      expect(choice, `${entrants} entrants: the third place control is drawn`).toBeTruthy();
      const counted = entrants >= 2 ? entrants : 0;
      expect(propsOf(choice!).offer, `${entrants} entrants`).toEqual({ offered: counted >= THIRD_PLACE_MIN, entrants: counted });
      seen++;
    }
    expect(seen).toBe(5);
    expect(OPENING_PLAN.entrants, "premise: the stand-in field would have offered it").toBeGreaterThanOrEqual(THIRD_PLACE_MIN);
  });
});

describe("P1 g2 #172: a team sport's dialog keeps League in view", () => {
  const football = { sportKey: "football", entrantKinds: ["team"], offer: templatesForSport("football", ["team"]).map((t) => t.key), entrants: 16, matchMinutes: 90 };
  const shownCard = (h: Island, key: string) => {
    const card = h.tree().find((e) => e.type === "label" && propsOf(e)["data-template"] === key)!;
    return !/(^|\s)hidden(\s|$)/.test(String(propsOf(card).className));
  };

  it("League is shown without Show more", () => {
    expect(shownCard(mountDialog({ ...football, teamSport: true }).h, "league")).toBe(true);
    // Premise: without it, football's ranking folds League away.
    expect(shownCard(mountDialog(football).h, "league")).toBe(false);
  });
});
