// Groups 1-2 G4b review (Minor), widened by G8: the visual manifest's overlay rows wait for a testid before they photograph the page
// (`e2e/visual/manifest.json`), against the fixture THEIR GROUP's seed kind builds (`e2e/visual/seeds.ts`). A row that waits for an
// element the design never draws for that state times out in CI, so this drives each overlay seed's state through the real loader chain
// and the real design the sport maps to (`designFor`), and holds every row's awaited selector to ITS OWN seed's markup. Playwright is not
// run here: this is the unit that stands in for "the seed draws what the manifest waits for".
//
// Keyed by the manifest's own `SeedKind` (a `Record`, so a kind added to `SEED_KINDS` fails `tsc` here until it is given a proof, or an
// explicit `null` = "hosts no overlay row"), and by the GROUP the row sits in - never by the route alone: G4b held every
// `/overlay/fixtures/{fixtureId}` row to the hockey seed, which went red the day G8 added the badminton `overlay-set-fixture` rows.
// Two kinds today:
//   - `overlay-fixture`     - hockey (`fih-outdoor`), started, one suspension per card class, a PAUSED clock at Q1 1:00 -> the clock-and-goal
//                             design's timer pills (`seedFor` -> `overlayFixture`).
//   - `overlay-set-fixture` - badminton (`bwf`), individuals, started, rallies home/home/away -> the set design's score box
//                             (`seedFor` -> `overlaySetFixture`).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseManifest, SEED_KINDS, type SeedKind } from "../../../../../../e2e/visual/manifest";
import { overlaySideKindOf } from "@/lib/overlay-model";
import { newLedger } from "@/server/overlay/__tests__/_ledgers";
import { designFor, LEGACY_BUG_DESIGN } from "../../index";
import { AWAY, HOME, setFrame, startedLedger } from "../../set/__tests__/_set-frames";
import { group1Frame } from "./_group1-frames";

const MANIFEST = join(dirname(fileURLToPath(import.meta.url)), "../../../../../../e2e/visual/manifest.json");
const OVERLAY_ROUTE = "/overlay/fixtures/{fixtureId}";

/** The state one seed kind leaves on its fixture, as the page would draw it. */
interface SeedDrawn {
  /** The engine sport the seed's fixture plays: the design is the one `designFor` maps it to. */
  sport: string;
  html: string;
  /** What THIS seed's state must draw beyond the awaited testids (the pill per suspension, the live points). */
  prove: (html: string) => void;
}

/** How many elements carry `data-testid="<testid>"`. */
const countOf = (html: string, testid: string): number => (html.match(new RegExp(`data-testid="${testid}"`, "g")) ?? []).length;

/** The hockey seed: `seedOverlayFixture` (`e2e/overlay-kit.ts`) + `overlayFixture`'s paused clock. */
function hockeySeed(): SeedDrawn {
  const rig = newLedger("hockey", { variant: "fih-outdoor" });
  rig.add("core.start", {});
  const classes = ["green", "yellow", "red"] as const;
  for (const [i, classKey] of classes.entries()) {
    rig.add("hockey.suspension.start", { by: AWAY, person: `A-p${5 + i}`, class: classKey });
  }
  rig.add("hockey.clock", { running: false, at: { period: "Q1", elapsed: 60 } });
  const design = designFor("hockey");
  expect(design, "hockey draws its own design, not the legacy bug").not.toBe(LEGACY_BUG_DESIGN);
  const html = renderToStaticMarkup(createElement(design.Component, { frame: group1Frame(rig) }));
  return {
    sport: "hockey",
    html,
    prove: (h) => expect(countOf(h, "ovl-timer"), "a timer pill per seeded suspension").toBe(classes.length),
  };
}

/** The set seed: `seedUndoOverlayFixture({ sportKey: "badminton", variantKey: "bwf", entrantKind: "individual" })` + `overlaySetFixture`'s rallies. */
function setSeed(): SeedDrawn {
  const rig = startedLedger("badminton", { variant: "bwf" });
  for (const wonBy of [HOME, HOME, AWAY]) rig.add("badminton.rally", { wonBy });
  const design = designFor("badminton");
  expect(design, "badminton draws its own design, not the legacy bug").not.toBe(LEGACY_BUG_DESIGN);
  // The seed's entrants are `individual`; the side kind the page door hands the design is that entrant kind through the door's own mapping.
  const kind = overlaySideKindOf("individual");
  const frame = setFrame(rig, {
    sides: [
      { id: HOME, name: "Home Seed", kind, masked: false },
      { id: AWAY, name: "Away Seed", kind, masked: false },
    ],
  });
  const html = renderToStaticMarkup(createElement(design.Component, { frame }));
  // The live points the box must show come from the ENGINE's own summary of the same ledger, never from the design's reading of it. The
  // rallies leave the sides at DIFFERENT scores, so a box that swapped its sides or drew idle cells could not pass.
  const { home, away } = (rig.summary() as unknown as { detail: { points: { home: number; away: number } } }).detail.points;
  return {
    sport: "badminton",
    html,
    prove: (h) => {
      expect(home, "premise: the rallies leave the sides apart").not.toBe(away);
      expect(countOf(h, "st-box"), "one score box").toBe(1);
      const cell = (side: 0 | 1): string | undefined => new RegExp(`data-testid="st-cell-${side}-points"[^>]*>([^<]*)<`).exec(h)?.[1];
      expect(cell(0), "home's points cell").toBe(String(home));
      expect(cell(1), "away's points cell").toBe(String(away));
    },
  };
}

/** Every `SeedKind` has an entry: a proof, or `null` = no overlay row may sit in a group of that kind. */
const OVERLAY_SEEDS: Record<SeedKind, (() => SeedDrawn) | null> = {
  none: null,
  "public-fixture": null,
  "overlay-fixture": hockeySeed,
  "overlay-set-fixture": setSeed,
};

describe("the visual manifest's overlay rows wait for something THEIR seed really draws", () => {
  it("the table covers exactly the manifest's seed kinds, and two of them draw an overlay (counted)", () => {
    expect(Object.keys(OVERLAY_SEEDS).sort()).toEqual([...SEED_KINDS].sort());
    expect(Object.values(OVERLAY_SEEDS).filter((f) => f !== null)).toHaveLength(2);
  });

  it("each overlay seed's state draws its own proof, and nothing of the other design's (so keying by seed is load-bearing)", () => {
    const hockey = hockeySeed();
    const set = setSeed();
    hockey.prove(hockey.html);
    set.prove(set.html);
    // Two designs, two vocabularies: the set box is not on the clock-and-goal page, the timer pill is not on the set page - so a row held
    // to the wrong seed's markup reds, which is the defect this test was widened to remove.
    expect(countOf(hockey.html, "st-box"), "hockey draws no set box").toBe(0);
    expect(countOf(set.html, "ovl-timer"), "badminton draws no timer pill").toBe(0);
    expect(hockey.html).toContain(`data-sport="${hockey.sport}"`);
    expect(set.html).toContain(`data-sport="${set.sport}"`);
  });

  it("every overlay row's awaited testid is in the markup of the seed its group declares, counted per kind", () => {
    const doc = parseManifest(JSON.parse(readFileSync(MANIFEST, "utf8")));
    const checkedByKind = new Map<SeedKind, number>();
    for (const group of doc.groups) {
      const rows = group.rows.filter((r) => r.route === OVERLAY_ROUTE);
      if (rows.length === 0) continue;
      const seed = OVERLAY_SEEDS[group.seed];
      expect(seed, `${group.id}: its seed kind ${group.seed} hosts overlay rows but has no seed-state proof in this test`).not.toBeNull();
      const drawn = seed!();
      drawn.prove(drawn.html);
      for (const row of rows) {
        const wanted = /^\[data-testid=([\w-]+)\]$/.exec(row.awaitSelector ?? "")?.[1];
        expect(wanted, `${group.id}/${row.id}: awaits a testid`).toBeDefined();
        expect(drawn.html, `${group.id}/${row.id}: the ${drawn.sport} seed (${group.seed}) draws ${wanted}`).toContain(`data-testid="${wanted}"`);
        checkedByKind.set(group.seed, (checkedByKind.get(group.seed) ?? 0) + 1);
      }
    }
    // Anti-vacuity: BOTH overlay kinds still have rows in the manifest (a kind whose rows were all removed would otherwise check nothing).
    let kinds = 0;
    for (const kind of SEED_KINDS) {
      if (OVERLAY_SEEDS[kind] === null) continue;
      expect(checkedByKind.get(kind) ?? 0, `${kind}: overlay rows checked`).toBeGreaterThanOrEqual(3);
      kinds++;
    }
    expect(kinds).toBe(2);
    expect([...checkedByKind.values()].reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(8);
  });
});
