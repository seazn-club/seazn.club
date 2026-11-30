// W6 double elimination, app PR A, Task 14d fixes 2 and 3 (sign-off screens 6a, 8a, 10), through the REAL StagesPanel:
//  - fix 2: a player the card's waiting strip lists is not ALSO named by the roster-drift banner with a Rebuild; with nobody else drifted the banner
//    is not drawn. One predicate (`withoutWaiting`) for every stage the desk draws a strip on: a knockout, a double elimination, a league, a group.
//  - fix 3: the stage pill and the Add stage format list say the kind from the dictionary, in every locale - never `double elim` / `Double Elim`.
// Expected copy is the dictionaries' own entries (the format names `format.template.<kind>.label`, an independent family the template gallery and the
// builder already read), never the helper's output. Every sweep reports how many rows it checked; zero is a failure.
import { describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StagesPanel } from "@/components/v2/stages-panel";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { StageKind } from "@/server/api-v1/schemas/common";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

const DICTS: [Locale, Dict][] = [
  ["en", enUi as Dict],
  ["es", esUi as Dict],
  ["fr", frUi as Dict],
  ["nl", nlUi as Dict],
];
const S = "s1";
const stageRow = (kind: string, name = "Stage") => ({ id: S, seq: 1, kind, name, config: {}, progression: null, status: "active" });
const baseProps = {
  divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div",
  fixtures: [],
  entrantNames: { e9: "Fio Marchetti", e8: "Dara Nolan" },
  canEdit: true,
  tz: "UTC",
  orgTz: "UTC",
  canExport: false,
  viewerPlan: "community" as const,
  divisionStatus: "active",
};
const panel = (over: Record<string, unknown>, locale: Locale = "en", dict: Dict = enUi as Dict): string =>
  renderToStaticMarkup(
    <DictProvider dict={dict} locale={locale}>
      <StagesPanel {...({ ...baseProps, ...over } as unknown as ComponentProps<typeof StagesPanel>)} />
    </DictProvider>,
  );
const count = (html: string, testId: string): number => html.split(`data-testid="${testId}"`).length - 1;

const FIO = { id: "e9", display_name: "Fio Marchetti" };
const DARA = { id: "e8", display_name: "Dara Nolan" };
const waiting = (kind: string) => ({ entrantId: "e9", stageId: S, name: "Fio Marchetti", paid: false, kind });

// The kinds whose card draws a waiting strip, and the prop that feeds it (page.tsx: `knockoutWaiting` for the root knockout kinds, `tableWaiting` for the
// table kinds) with the strip's own testid. Single-sport: the card reads no sport field here.
const STRIP_KINDS = [
  { kind: "double_elim", prop: "knockoutWaiting", strip: "knockout-waiting" },
  { kind: "knockout", prop: "knockoutWaiting", strip: "knockout-waiting" },
  { kind: "league", prop: "tableWaiting", strip: "table-waiting" },
  { kind: "group", prop: "tableWaiting", strip: "table-waiting" },
] as const;

describe("W6 one truth for a waiting newcomer: the strip, not the Rebuild banner", () => {
  let checked = 0;
  for (const row of STRIP_KINDS) {
    it(`W6 ${row.kind}: the strip names her and the drift banner is not drawn when she is the only drift`, () => {
      const html = panel({ stages: [stageRow(row.kind)], rosterDrift: { [S]: { ghosts: [], unplaced: [FIO], vacantLines: 0 } }, [row.prop]: [waiting(row.kind)] });
      expect(count(html, row.strip), `the strip is drawn (${row.prop})`).toBe(1);
      expect(html, "and names her").toContain("Fio Marchetti");
      expect(count(html, "roster-drift-banner"), "no banner").toBe(0);
      expect(count(html, "roster-drift-rebuild"), "no Rebuild beside the strip's tap").toBe(0);
      checked++;
    });

    it(`W6 ${row.kind}: positive pair - the same drift with nobody waiting still draws the banner and its Rebuild`, () => {
      const html = panel({ stages: [stageRow(row.kind)], rosterDrift: { [S]: { ghosts: [], unplaced: [FIO], vacantLines: 0 } }, [row.prop]: [] });
      expect(count(html, row.strip), "no strip").toBe(0);
      expect(count(html, "roster-drift-banner")).toBe(1);
      expect(html).toContain("Fio Marchetti");
      checked++;
    });

    it(`W6 ${row.kind}: another unplaced player, or a ghost, keeps the banner - and the banner no longer names the waiting one`, () => {
      const other = panel({ stages: [stageRow(row.kind)], rosterDrift: { [S]: { ghosts: [], unplaced: [FIO, DARA], vacantLines: 0 } }, [row.prop]: [waiting(row.kind)] });
      expect(count(other, "roster-drift-banner")).toBe(1);
      const banner = other.slice(other.indexOf('data-testid="roster-drift-banner"'), other.indexOf('data-testid="roster-drift-rebuild"'));
      expect(banner, "the banner names the player the strip does not").toContain("Dara Nolan");
      expect(banner, "and not the one it does").not.toContain("Fio Marchetti");
      const ghost = panel({ stages: [stageRow(row.kind)], rosterDrift: { [S]: { ghosts: [DARA], unplaced: [FIO], vacantLines: 0 } }, [row.prop]: [waiting(row.kind)] });
      expect(count(ghost, "roster-drift-banner"), "a ghost is drift the strip never covers").toBe(1);
      checked++;
    });
  }
  it("W6 the sweep checked every row (anti-vacuity)", () => {
    expect(STRIP_KINDS.length).toBeGreaterThan(0);
    expect(checked).toBe(STRIP_KINDS.length * 3);
  });
});

describe("W6 a stage's kind is said from the dictionary in every locale", () => {
  const FORMAT_LABEL = (d: Dict, kind: string): string | undefined => (d as unknown as Record<string, string>)[`format.template.${kind}.label`];

  it("W6 double_elim: the stage pill reads the format's own name per locale, never the raw token", () => {
    let checked = 0;
    for (const [locale, dict] of DICTS) {
      const want = FORMAT_LABEL(dict, "double_elim");
      expect(want, `premise: ${locale} names the format`).toBeTruthy();
      const html = panel({ stages: [stageRow("double_elim", "Bracket")] }, locale, dict);
      expect(html, `${locale}: the pill, verbatim (no title-casing class)`).toContain(`<span class="chip normal-case" data-testid="stage-kind-pill">${want}</span>`);
      expect(html, `${locale}: no raw token`).not.toMatch(/double[ _]elim\b/i);
      checked++;
    }
    expect(checked).toBe(4);
    expect((esUi as Record<string, string>)["format.template.double_elim.label"], "premise: Spanish is not English").not.toBe(
      (enUi as Record<string, string>)["format.template.double_elim.label"],
    );
  });

  it("W6 every stage kind of the wire's enum gets a pill that is not its snake_case token, in 4 locales (sweep)", () => {
    let checked = 0;
    for (const kind of StageKind.options) {
      for (const [locale, dict] of DICTS) {
        const html = panel({ stages: [stageRow(kind, "Stage X")] }, locale, dict);
        // The kind pill by its own testid (never "the first chip", which need not be it), and with the class that keeps the dictionary's casing.
        const pillMatch = /<span class="chip normal-case" data-testid="stage-kind-pill">([^<]*)<\/span>/.exec(html);
        expect(count(html, "stage-kind-pill"), `${kind}/${locale}: exactly one kind pill`).toBe(1);
        const pill = pillMatch?.[1];
        expect(pill, `${kind}/${locale}: a kind pill is drawn`).toBeTruthy();
        expect(pill, `${kind}/${locale}: not the raw token`).not.toBe(kind);
        expect(pill, `${kind}/${locale}: no underscore`).not.toContain("_");
        expect(pill, `${kind}/${locale}: not the spaced token`).not.toBe(kind.replace(/_/g, " "));
        // Verbatim: the dictionary's own string for the kind (STAGE_KIND_LABEL_KEY is covered in lib/__tests__/stage-kind-label.test.ts), so a
        // multi-word name keeps its sentence case ("Fase de grupos", never "Fase De Grupos").
        expect(pill, `${kind}/${locale}: the string the dictionary holds`).toBe(
          (dict as unknown as Record<string, string>)[`templates.stageKind.${kind === "double_elim" ? "doubleElim" : kind === "page_playoff" ? "pagePlayoff" : kind}`],
        );
        checked++;
      }
    }
    expect(checked, "9 kinds x 4 locales").toBe(StageKind.options.length * 4);
    expect(StageKind.options.length).toBeGreaterThan(0);
  });
});
