// Groups 1-2 G4b — the SHOOT-OUT TRACKER (football, hockey, ice hockey): a dot per kick in the order taken, the tally, whose turn it is,
// sudden death, and the void-resolved kick list the wire carries. Frames are REAL ledgers through the loader's own chain; the number of
// kicks and the scored/missed outcomes are the SCRIPT the ledger was written from, the attempts are the cfg's own.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { AWAY, HOME, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { trackerRowsOf } from "../tracker";
import { group1Frame, msgOf } from "./_group1-frames";
import { SPORTS, started } from "./_break-frames";
import { englishRunsIn, forbiddenIn } from "./_english-runs";

const en = msgOf("en");
const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
const dotsOf = (html: string, side: "home" | "away"): string[] => {
  const row = new RegExp(`data-testid="ovl-tracker-row-${side}"[\\s\\S]*?</div>`).exec(html)?.[0] ?? "";
  return [...row.matchAll(/data-dot="(\w+)"/g)].map((m) => m[1]!);
};
const textOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, ""));

/** A ledger in its shoot-out (the engine's own route there): football level after full time, the period kernels by `nextAdvance`. */
function inShootout(sport: ClockGoalSport): LedgerRig {
  if (sport === "football") {
    const rig = started("football", { ...((SIM_CONFIGS.football ?? {}) as object), shootout: true, extraTime: { enabled: false, halfMinutes: 15 } });
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    return rig;
  }
  const rig = started(sport);
  for (let i = 0; i < 12; i++) {
    const d = rig.summary().detail as { phase: string; nextAdvance?: string };
    if (d.phase === "SHOOTOUT" || d.nextAdvance === undefined) break;
    rig.add(`${sport}.period.advance`, { to: d.nextAdvance });
  }
  return rig;
}
const kick = (rig: LedgerRig, by: string, scored: boolean, extra: object = {}) =>
  rig.add(rig.key === "football" ? "football.shootout.kick" : `${rig.key}.shootout.attempt`, rig.key === "football" ? { by, person: `${by}-p9`, scored, ...extra } : { by, person: `${by}-p9`, goalkeeper: `${by === HOME ? AWAY : HOME}-p1`, scored, ...extra });

/** The next kick, taken by whoever the ENGINE says is next (its own reader, on the wire) — the order is its rule, not the test's. */
function kickNext(rig: LedgerRig, scored: boolean): "home" | "away" {
  const so = group1Frame(rig).live.shootout!;
  // Nobody has kicked first before the first kick (the reader answers null), so the first is the home side's; after it, the engine's.
  const next = so.kicks.length === 0 ? "home" : so.next;
  if (next === null) throw new Error("premise: the shoot-out is still undecided");
  kick(rig, next === "home" ? HOME : AWAY, scored);
  return next;
}

describe("the tracker follows the kicks, per sport", () => {
  it("no kick yet: no tracker (the break card and the SHOOT-OUT word cover the gap); after kicks: a dot each, ring for those to come, tally and turn", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = inShootout(sport);
      const empty = group1Frame(rig);
      expect(empty.live.shootout, `${sport}: premise — the shoot-out is entered`).toMatchObject({ kicks: [] });
      expect(draw(sport, empty), `${sport}: nothing to track yet`).not.toContain("ovl-tracker");
      kick(rig, HOME, true);
      kick(rig, AWAY, false);
      kick(rig, HOME, true);
      const frame = group1Frame(rig);
      const html = draw(sport, frame);
      const attempts = frame.live.shootout!.attempts;
      expect(attempts, `${sport}: premise — the cfg declares attempts`).toBeGreaterThan(2);
      expect(dotsOf(html, "home"), sport).toEqual(["scored", "scored", ...Array(attempts - 2).fill("todo")]);
      expect(dotsOf(html, "away"), sport).toEqual(["missed", ...Array(attempts - 1).fill("todo")]);
      expect(textOf(html, "ovl-tracker-tally-home"), sport).toEqual(["2"]);
      expect(textOf(html, "ovl-tracker-tally-away"), sport).toEqual(["0"]);
      expect(textOf(html, "ovl-tracker-next"), `${sport}: whose turn`).toEqual([en("overlay.shootout.next", { side: "Riverside Royals" })]);
      expect(html, sport).toContain('data-sudden="false"');
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("a voided kick leaves the tracker (Undo), a retaken one (`void: true`) never enters it: the dots are the wire's void-resolved list", () => {
    for (const sport of ["hockey", "football"] as const) {
      const rig = inShootout(sport);
      kick(rig, HOME, true);
      // Only the period sports record a retake (`void: true` on the attempt); football's kick schema has no such key.
      if (sport === "hockey") kick(rig, AWAY, true, { void: true });
      const third = kick(rig, AWAY, true);
      expect(dotsOf(draw(sport, group1Frame(rig)), "away").filter((d) => d !== "todo"), `${sport}: the retake is not a dot`).toEqual(["scored"]);
      rig.voidOf(third);
      const after = group1Frame(rig);
      expect(dotsOf(draw(sport, after), "away").filter((d) => d !== "todo"), `${sport}: Undo takes the dot back`).toEqual([]);
      expect(textOf(draw(sport, after), "ovl-tracker-tally-away"), sport).toEqual(["0"]);
    }
  });

  it("sudden death: pairs beyond the declared attempts append dots and mark the title; the tally keeps counting", () => {
    const rig = inShootout("hockey");
    const attempts = group1Frame(rig).live.shootout!.attempts;
    // The SCRIPT: who kicked and whether it scored, recorded as taken (the engine decides who is next, sudden death included).
    const script: ["home" | "away", boolean][] = [];
    for (let i = 0; i < attempts * 2; i++) script.push([kickNext(rig, true), true]);
    script.push([kickNext(rig, true), true]);
    script.push([kickNext(rig, false), false]);
    const tally = (side: "home" | "away"): number => script.filter(([s, scored]) => s === side && scored).length;
    const frame = group1Frame(rig);
    const html = draw("hockey", frame);
    expect(frame.live.shootout!.kicks.length, "premise: more kicks than the attempts").toBe(attempts * 2 + 2);
    expect(dotsOf(html, "home").length).toBe(attempts + 1);
    expect(html).toContain('data-sudden="true"');
    expect(textOf(html, "ovl-tracker-sd")).toEqual([en("overlay.shootout.suddenDeath")]);
    expect(textOf(html, "ovl-tracker-tally-home")).toEqual([String(tally("home"))]);
    expect(textOf(html, "ovl-tracker-tally-away")).toEqual([String(tally("away"))]);
    expect(tally("home") + tally("away"), "premise: the pair differs, so the script is not symmetric").toBe(attempts * 2 + 1);
    expect(trackerRowsOf(frame, frame.live.shootout!).map((r) => r.suddenDeathFrom)).toEqual([attempts, attempts]);
  });

  it("never a person id; a masked taker is as the consent layer left it; the title is the sport's own word", () => {
    const rig = inShootout("hockey");
    kick(rig, HOME, true);
    const html = draw("hockey", group1Frame(rig, { masked: new Set(["H-p9"]) }));
    expect(html, "no raw person id on the tracker").not.toContain("H-p9");
    expect(textOf(html, "ovl-tracker-title")).toEqual([en("overlay.shootout.title.hockey", { n: 5 }).replace("5", String(group1Frame(rig).live.shootout!.attempts))]);
  });

  it("not another sport's: a sport without a shoot-out title draws no tracker even if a wire carried one", () => {
    const frame = group1Frame(inShootout("hockey"));
    const other = { ...frame, sportKey: "badminton", live: { ...frame.live, shootout: { attempts: 5, next: "home" as const, kicks: [{ seq: 1, side: "home" as const, scored: true }] } } };
    expect(renderToStaticMarkup(createElement(clockGoalDesign("hockey").Component, { frame: other }))).not.toContain("ovl-tracker");
  });
});

describe("R62 — the tracker's words in es / fr / nl carry no English run", () => {
  it("title, sudden death, turn and kick labels", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const forbidden = forbiddenIn(locale);
      const texts: string[] = [];
      for (const sport of SPORTS) {
        const rig = inShootout(sport);
        const attempts = group1Frame(rig).live.shootout!.attempts;
        for (let i = 0; i < attempts * 2 + 1; i++) kickNext(rig, true);
        const html = draw(sport, group1Frame(rig, { msg: msgOf(locale) }));
        for (const id of ["ovl-tracker-title", "ovl-tracker-sd", "ovl-tracker-next", "ovl-tracker-kick-home", "ovl-tracker-kick-away"]) texts.push(...textOf(html, id));
      }
      const r = englishRunsIn(texts, forbidden, ["Harbour Hawks", "Riverside Royals"]);
      expect(r.hits, locale).toEqual([]);
      scanned += r.scanned;
    }
    expect(scanned, "anti-vacuity").toBeGreaterThanOrEqual(3 * SPORTS.length * 5);
  });
});
