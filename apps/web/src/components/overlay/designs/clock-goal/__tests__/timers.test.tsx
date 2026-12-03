// Groups 1-2 G4b — the TIMERS (hockey suspensions, ice hockey power play): re-derived from the latest read each time, measured against the
// LATER of the core's reading and the fold's own stamp (the pad's `laterAsOf`), hidden when there is nothing true to count.
//
// Frames are REAL ledgers through the loader's own chain. The remaining seconds are derived from the ENGINE's own summary
// (`detail.suspensions[].expiresAt`) less the reading the test set up (the ledger stamps and `clockAfterS` it chose) — never from the design.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { disciplineLabel } from "@/lib/public-site";
import { AWAY, HOME, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { clockOfSeconds, timersOf } from "../timers";
import { group1Frame, msgOf } from "./_group1-frames";
import { started } from "./_break-frames";
import { englishRunsIn, forbiddenIn } from "./_english-runs";

const en = msgOf("en");
const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
const labels = (html: string): string[] =>
  [...html.matchAll(/data-testid="ovl-timer-label"[^>]*>([^<]*)</g)].map((m) => m[1]!);
type Susp = { side: string; classKey: string; permanent: boolean; expiresAt?: { period: string; elapsed: number } };
const suspensionsOf = (rig: LedgerRig): Susp[] => (rig.summary().detail as { suspensions?: Susp[] }).suspensions ?? [];

describe("hockey suspensions", () => {
  const at = { period: "Q1", elapsed: 100 };

  it("counts down to the engine's own expiry, against the reading", () => {
    const rig = started("hockey");
    rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at });
    const expires = suspensionsOf(rig)[0]!.expiresAt!;
    expect(expires.period, "premise: expires in the period the clock reads").toBe("Q1");
    const frame = group1Frame(rig, { clockAfterS: 150 });
    expect(frame.clock.reading, "premise: the reading is ahead of the fold's stamp").toMatchObject({ period: "Q1", elapsed: 150 });
    const html = draw("hockey", frame);
    expect(labels(html)).toEqual([en("overlay.timer.outFor", { time: clockOfSeconds(expires.elapsed - 150) })]);
    expect(html).toContain('data-class="yellow"');
  });

  it("measures against the LATER of reading and the fold's stamp: a stale reading never inflates the countdown (the pad's rule)", () => {
    const rig = started("hockey");
    rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at });
    const expires = suspensionsOf(rig)[0]!.expiresAt!;
    const frame = group1Frame(rig, { clockAfterS: 0 });
    expect(frame.clock.reading!.elapsed, "premise: the reading is BEHIND the stamp").toBeLessThan(frame.live.clockAsOf!.elapsed);
    expect(labels(draw("hockey", frame))).toEqual([en("overlay.timer.outFor", { time: clockOfSeconds(expires.elapsed - frame.live.clockAsOf!.elapsed) })]);
  });

  it("an expiry in ANOTHER period than the clock stands in shows the class word, not a made-up countdown", () => {
    const rig = started("hockey");
    rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at: { period: "Q1", elapsed: 800 } });
    expect(suspensionsOf(rig)[0]!.expiresAt!.period, "premise: the engine carries it into Q2").toBe("Q2");
    const frame = group1Frame(rig, { clockAfterS: 810 });
    expect(labels(draw("hockey", frame))).toEqual([disciplineLabel("yellow", (k) => en(k))]);
  });

  it("a permanent class is off for the match; one that has run out is gone; ended early leaves the stack and a voided end brings it back", () => {
    const rig = started("hockey");
    rig.add("hockey.suspension.start", { by: HOME, person: "H-p6", class: "red", at });
    expect(labels(draw("hockey", group1Frame(rig, { clockAfterS: 150 })))).toEqual([en("overlay.timer.offForMatch")]);
    const y = rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at: { period: "Q1", elapsed: 150 } });
    expect(labels(draw("hockey", group1Frame(rig, { clockAfterS: 160 }))).length, "red + yellow").toBe(2);
    const expiry = suspensionsOf(rig).find((s) => s.classKey === "yellow")!.expiresAt!.elapsed;
    expect(labels(draw("hockey", group1Frame(rig, { clockAfterS: expiry + 10 }))), "the yellow has run out").toEqual([en("overlay.timer.offForMatch")]);
    const end = rig.add("hockey.suspension.end", { by: AWAY, person: "A-p5", class: "yellow", at: { period: "Q1", elapsed: 200 } });
    expect(labels(draw("hockey", group1Frame(rig, { clockAfterS: 210 }))), "ended early").toEqual([en("overlay.timer.offForMatch")]);
    rig.voidOf(end);
    expect(labels(draw("hockey", group1Frame(rig, { clockAfterS: 210 }))).length, "the end was voided: it is back").toBe(2);
    rig.voidOf(y);
    expect(labels(draw("hockey", group1Frame(rig, { clockAfterS: 210 }))), "the start was voided: it is gone").toEqual([en("overlay.timer.offForMatch")]);
  });

  it("no clock reading: no timers (a remaining time measured against nothing is invented); no suspension: none", () => {
    const rig = started("hockey");
    rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at });
    const frame = group1Frame(rig, { clockAfterS: 150 });
    expect(timersOf(frame).length, "premise").toBe(1);
    expect(timersOf({ ...frame, clock: { label: null, reading: null } })).toEqual([]);
    expect(timersOf(group1Frame(started("hockey")))).toEqual([]);
    expect(draw("hockey", group1Frame(started("hockey")))).not.toContain("ovl-timers");
  });
});

describe("football draws no timers (R35: the sin bin is not drawn this round); ice hockey draws the power play", () => {
  it("football: after a card and a sin-bin start, still none", () => {
    const rig = started("football");
    rig.add("football.card", { by: AWAY, person: "A-p2", color: "yellow", at: { period: "H1", elapsed: 100 } });
    expect(draw("football", group1Frame(rig, { clockAfterS: 150 }))).not.toContain("ovl-timers");
  });

  it("a minor makes it 5 v 4 with the engine's own countdown beside it; at 5 v 5, or once the minor has run out, there is none", () => {
    const rig = started("icehockey");
    rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 443 } });
    const s = suspensionsOf(rig)[0]!;
    const strength = (rig.summary().detail as { strength: string }).strength;
    expect(strength, "premise: the engine states 5v4").toBe("5v4");
    const frame = group1Frame(rig, { clockAfterS: 450 });
    const html = draw("icehockey", frame);
    const [a, b] = strength.split("v").map(Number) as [number, number];
    expect(html).toContain(`>${en("overlay.timer.strength", { a, b })}<`);
    expect([...html.matchAll(/data-testid="ovl-timer-time"[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([clockOfSeconds(s.expiresAt!.elapsed - 450)]);
    expect(labels(html)).toEqual([en("overlay.timer.powerPlay")]);
    // The power play is the OPPONENT's: side 1 is short (away), so the pill names side 0.
    expect(timersOf(frame)[0]).toMatchObject({ kind: "powerPlay", side: 0 });
    expect(draw("icehockey", group1Frame(rig, { clockAfterS: s.expiresAt!.elapsed + 30 })), "the minor has run out").not.toContain("ovl-timers");
    expect(draw("icehockey", group1Frame(started("icehockey"), { clockAfterS: 100 })), "5 v 5").not.toContain("ovl-timers");
  });
});

describe("R62 — the timers' words in es / fr / nl carry no English run", () => {
  it("power play, strength, off-for-the-match, out-for", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const msg = msgOf(locale);
      const texts: string[] = [];
      const hk = started("hockey");
      hk.add("hockey.suspension.start", { by: HOME, person: "H-p6", class: "red", at: { period: "Q1", elapsed: 100 } });
      hk.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at: { period: "Q1", elapsed: 150 } });
      const ih = started("icehockey");
      ih.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 443 } });
      for (const [sport, rig, after] of [["hockey", hk, 160], ["icehockey", ih, 450]] as const) {
        const html = draw(sport, group1Frame(rig, { msg, clockAfterS: after }));
        texts.push(...labels(html), ...[...html.matchAll(/data-testid="ovl-timer-strength"[^>]*>([^<]*)</g)].map((m) => m[1]!));
      }
      const r = englishRunsIn(texts, forbiddenIn(locale), []);
      expect(r.hits, locale).toEqual([]);
      scanned += r.scanned;
    }
    expect(scanned, "anti-vacuity: 3 locales x (2 + 2) texts").toBeGreaterThanOrEqual(12);
  });
});
