// Groups 1-2 G4b review (owner calls 3 and 4, plus the plain match's missing word) — what the clock-and-goal bug SAYS once a match is decided:
//   A. a credited result (forfeit, withdrawal, retirement, disqualification, double walkover) says which in the legacy `forfeitTag` words:
//      the cell keeps the status word the write path gives it ("Forfeited"), the line under the bug carries the SENTENCE that tells a
//      walkover from a withdrawal (a fixture the write path did not store as `forfeited` says the tag word instead);
//   B. a match the SHOOT-OUT decided shows the tally in the cell (`3 – 0` over the sport's PENS / SO / GWS word) and on the MATCH WON slab
//      (`3 – 0 PENS` under the winner), from the summary's own `detail.shootout`;
//   C. a plain decided match says its whistle: FT, AET after extra time, END OT after an overtime period.
// Frames are REAL ledgers through the loader's own chain (`_group1-frames.ts`); expected words are the locale dictionary's own values, and
// the shoot-out tally is the SCRIPT's (`_shootout-rigs.ts`), never read back from what the design draws. Every sweep reports its count.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AWARD_REASONS } from "@seazn/engine/core";
import { matchWonMoment } from "@/lib/overlay-match-won";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { AWAY, newLedger } from "@/server/overlay/__tests__/_ledgers";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { clockCellOf } from "../clock-cell";
import { SPORTS, VARIANT, started } from "./_break-frames";
import { SIDES, dictOf, group1Frame, msgOf, withMoment } from "./_group1-frames";
import { decidedByShootout } from "./_shootout-rigs";
import { barlowSemiBold } from "./_font-measure";
import { pxOf } from "./_clock-goal-css";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
const decode = (s: string): string => s.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => decode(m[2]!.replace(/<[^>]*>/g, "")));
const fill = (template: string, vars: Record<string, string | number>): string =>
  Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), template);

/** Each forfeit kind a `core.forfeit` can record, with the dictionary keys the product words it with (the legacy footer's own). */
const REASONS = [
  { reason: "walkover", sentence: "forfeit.sentence.walkover", tag: "forfeit.tag.walkover" },
  { reason: "withdrew", sentence: "forfeit.sentence.withdrew", tag: "forfeit.tag.walkover" },
  { reason: "retired", sentence: "forfeit.sentence.retired", tag: "forfeit.tag.retired" },
  { reason: "disqualified", sentence: "forfeit.sentence.disqualified", tag: "forfeit.tag.disqualified" },
] as const;
const loser = SIDES[1].name;

/** A ledger the forfeit is recorded on: a walkover (a side that did not turn up) is recorded BEFORE the whistle - the engine refuses it
 *  mid-play ("allowed here: retired, disqualified, withdrew") - so it goes on a ledger that never started; the others go on a live one. */
function forfeitRig(sport: ClockGoalSport, reason: (typeof REASONS)[number]["reason"], by: string) {
  const rig = reason === "walkover" ? newLedger(sport, { variant: VARIANT[sport] }) : started(sport);
  // One literal per reason, so the closed-vocabulary scan (`forfeit-vocabulary-scan.test.ts`, X-RS-1) reads every payload it writes: a
  // `{ by, reason }` built from a variable is a write that scan cannot see.
  switch (reason) {
    case "walkover":
      rig.add("core.forfeit", { by, reason: "walkover" });
      break;
    case "withdrew":
      rig.add("core.forfeit", { by, reason: "withdrew" });
      break;
    case "retired":
      rig.add("core.forfeit", { by, reason: "retired" });
      break;
    case "disqualified":
      rig.add("core.forfeit", { by, reason: "disqualified" });
      break;
  }
  return rig;
}

describe("A. a credited result says which, in the legacy forfeit words", () => {
  it("the rows cover every award reason the engine declares but the bye (a bye is no forfeit and keeps today's copy)", () => {
    expect([...REASONS.map((r) => r.reason)].sort()).toEqual(AWARD_REASONS.filter((r) => r !== "bye").sort());
  });

  it("every reason x sport x locale: the line under the bug is that reason's SENTENCE naming the side that did not play, and no two reasons share one", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const locale of LOCALES) {
        const msg = msgOf(locale);
        const dict = dictOf(locale);
        const drawn = new Set<string>();
        for (const row of REASONS) {
          const rig = forfeitRig(sport, row.reason, AWAY);
          const frame = group1Frame(rig, { status: "forfeited", msg });
          expect(frame.live.outcome, `${sport}/${row.reason}: premise - the engine recorded an award over the away side`).toMatchObject({ kind: "award", loser: AWAY });
          const html = draw(sport, frame);
          const sentence = fill(dict[row.sentence]!, { loser });
          expect(textsOf(html, "ovl-forfeit-sentence"), `${sport}/${locale}/${row.reason}`).toEqual([sentence]);
          expect(html, `${sport}/${locale}/${row.reason}: the line's kind`).toContain(`data-kind="${row.reason}"`);
          // The cell keeps the write path's status word (the legacy header said "Forfeited" for every kind); the SENTENCE tells them apart.
          expect(clockCellOf(frame), `${sport}/${locale}/${row.reason}: the cell`).toEqual({ kind: "word", word: dict["overlay.status.forfeited"]!, source: "status" });
          drawn.add(textsOf(html, "ovl-forfeit-sentence")[0]!);
          checked++;
        }
        expect(drawn.size, `${sport}/${locale}: a walkover, a withdrawal, a retirement and a disqualification each read their own sentence`).toBe(REASONS.length);
      }
    }
    console.log(`credited-result lines checked: ${checked}`);
    expect(checked, "sports x locales x reasons").toBe(SPORTS.length * LOCALES.length * REASONS.length);
  });

  it("a double walkover reads its own sentence (neither side named), every sport x locale", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const locale of LOCALES) {
        const rig = forfeitRig(sport, "walkover", "both");
        const frame = group1Frame(rig, { status: "forfeited", msg: msgOf(locale) });
        expect(frame.live.outcome, `${sport}: premise`).toMatchObject({ kind: "double_walkover" });
        const html = draw(sport, frame);
        expect(textsOf(html, "ovl-forfeit-sentence"), `${sport}/${locale}`).toEqual([dictOf(locale)["forfeit.sentence.doubleWalkover"]!]);
        expect(html).toContain('data-kind="double_walkover"');
        checked++;
      }
    }
    expect(checked).toBe(SPORTS.length * LOCALES.length);
  });

  it("a fixture NOT stored as `forfeited` (a finalized award) says the TAG word in the cell, per locale: w/o, ret., DQ", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const locale of LOCALES) {
        for (const row of REASONS) {
          const rig = forfeitRig(sport, row.reason, AWAY);
          const frame = group1Frame(rig, { status: "finalized", msg: msgOf(locale) });
          expect(frame.model.header.context, `${sport}: premise - finalized carries no status word`).toBe("");
          expect(clockCellOf(frame), `${sport}/${locale}/${row.reason}`).toEqual({ kind: "word", word: dictOf(locale)[row.tag]!, source: "forfeit" });
          checked++;
        }
      }
    }
    expect(checked).toBe(SPORTS.length * LOCALES.length * REASONS.length);
  });

  it("the negative pairs: a PLAYED decided match draws no line; a forfeit still IN PLAY (not decided) draws none; the line steps aside for a scene card", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = newLedger(sport, { variant: VARIANT[sport] });
      const probe = newLedger(sport, { variant: VARIANT[sport] });
      for (const ev of walkToDecision(sport, probe.module, probe.cfg, probe.lineups, 1)) rig.add(ev.type, ev.payload);
      const played = group1Frame(rig, { status: "decided" });
      expect(played.model.decided, `${sport}: premise - decided`).toBe(true);
      expect(draw(sport, played), `${sport}: a played match`).not.toContain("ovl-forfeit-line");

      const forfeit = forfeitRig(sport, "retired", AWAY);
      const live = group1Frame(forfeit, { status: "in_play" });
      expect(live.model.decided, `${sport}: premise - in play is not decided`).toBe(false);
      expect(draw(sport, live), `${sport}: not decided`).not.toContain("ovl-forfeit-line");

      const ended = group1Frame(forfeit, { status: "forfeited" });
      expect(draw(sport, ended), `${sport}: premise - the line is drawn when nothing else is on air`).toContain("ovl-forfeit-line");
      const withCard = { ...ended, scene: { ...ended.scene, card: "result" as const } };
      expect(draw(sport, withCard), `${sport}: a scene card is the item - the line steps aside`).not.toContain("ovl-forfeit-line");
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("B. a decided shoot-out shows its tally in the cell and on the MATCH WON slab", () => {
  it("every sport x locale: the cell reads the SCRIPT's tally over the sport's own shoot-out word; the slab carries the same tally line beside the match score", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { rig, scored } = decidedByShootout(sport);
      expect(scored.home, `${sport}: premise - the script scored for home`).toBeGreaterThan(0);
      for (const locale of LOCALES) {
        const msg = msgOf(locale);
        const dict = dictOf(locale);
        const frame = group1Frame(rig, { status: "decided", msg });
        expect(frame.live.outcome, `${sport}/${locale}: premise - the shoot-out decided it`).toMatchObject({ kind: "win", method: "shootout" });
        const word = dict[`overlay.clock.shootout.${sport}`]!;
        const tally = `${scored.home} – ${scored.away}`;
        expect(clockCellOf(frame), `${sport}/${locale}: the cell`).toEqual({ kind: "reading", reading: tally, period: word, source: "pens" });
        const html = draw(sport, frame);
        expect(html).toContain('data-cell="pens"');
        expect(textsOf(html, "cg-clock-reading"), `${sport}/${locale}: drawn tally`).toEqual([tally]);
        expect(textsOf(html, "cg-clock-period"), `${sport}/${locale}: drawn word`).toEqual([word]);

        const moment = matchWonMoment({ live: frame.live, baselineSeq: 0, departed: false, msg });
        expect(moment, `${sport}/${locale}: the real producer raises MATCH WON`).not.toBeNull();
        const slab = draw(sport, withMoment(frame, moment!));
        const template = dict["overlay.matchWon.pens"]!;
        for (const hole of ["{home}", "{away}", "{word}"]) expect(template, `${locale}: the template places ${hole} itself`).toContain(hole);
        expect(textsOf(slab, "overlay-moment-pens"), `${sport}/${locale}: the slab's tally line`).toEqual([fill(template, { home: scored.home, away: scored.away, word })]);
        expect(textsOf(slab, "overlay-moment-time"), `${sport}/${locale}: the match score keeps its place`).toEqual([`${frame.model.sides[0].big} – ${frame.model.sides[1].big}`]);
        expect(textsOf(slab, "overlay-moment-side"), `${sport}/${locale}: the winner is named`).toEqual([SIDES[0].name]);
        checked++;
      }
    }
    console.log(`decided shoot-out frames checked: ${checked}`);
    expect(checked).toBe(SPORTS.length * LOCALES.length);
  });

  it("the negative pair: a regulation win shows FT and no tally line; a shoot-out whose tally the summary lacks degrades to FT, never to a made-up tally", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const probe = newLedger(sport, { variant: VARIANT[sport] });
      let plain: ReturnType<typeof group1Frame> | null = null;
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const rig = newLedger(sport, { variant: VARIANT[sport] });
        for (const ev of walkToDecision(sport, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
        const frame = group1Frame(rig, { status: "decided" });
        if ((frame.live.outcome as { kind?: string; method?: string } | null)?.method === "regulation") {
          plain = frame;
          break;
        }
      }
      expect(plain, `${sport}: premise - a regulation win was walked`).not.toBeNull();
      expect(clockCellOf(plain!)).toEqual({ kind: "word", word: "FT", source: "final" });
      const moment = matchWonMoment({ live: plain!.live, baselineSeq: 0, departed: false, msg: plain!.msg });
      expect(draw(sport, withMoment(plain!, moment!)), `${sport}: no tally line on a played win`).not.toContain("overlay-moment-pens");

      const { rig } = decidedByShootout(sport);
      const decided = group1Frame(rig, { status: "decided" });
      const stripped = { ...decided, live: { ...decided.live, summary: { ...decided.live.summary!, detail: { ...(decided.live.summary!.detail as object), shootout: undefined } } } };
      expect(clockCellOf(stripped as typeof decided), `${sport}: no tally in the summary`).toEqual({ kind: "word", word: "FT", source: "final" });
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("a match decided by anything BUT the shoot-out never reads a tally, even when the summary still carries a shoot-out's (a settle over it)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const { rig } = decidedByShootout(sport);
      const decided = group1Frame(rig, { status: "decided" });
      expect(decided.live.summary!.detail, `${sport}: premise - the summary carries the shoot-out`).toMatchObject({ shootout: expect.anything() });
      const settled = { ...decided, live: { ...decided.live, outcome: { ...decided.live.outcome!, method: "regulation" } } };
      expect(clockCellOf(settled), `${sport}: not a shoot-out decision`).toEqual({ kind: "word", word: "FT", source: "final" });
      const moment = matchWonMoment({ live: settled.live, baselineSeq: 0, departed: false, msg: settled.msg });
      expect(draw(sport, withMoment(settled, moment!)), `${sport}: no tally line`).not.toContain("overlay-moment-pens");
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("the slab's tally line fits the winner's column in every locale (the widest shoot-out word beside two-digit tallies, at the sheet's own size)", () => {
    const size = pxOf(".cg-slab-detail", "font-size");
    const spacing = pxOf(".cg-slab-detail", "letter-spacing");
    const room = pxOf(".cg-slab-text", "max-width") - pxOf(".cg-slab-text", "padding-left");
    let checked = 0;
    for (const locale of LOCALES) {
      const dict = dictOf(locale);
      for (const sport of SPORTS) {
        const line = fill(dict["overlay.matchWon.pens"]!, { home: 88, away: 88, word: dict[`overlay.clock.shootout.${sport}`]! }).toUpperCase();
        expect(barlowSemiBold.missing(line), `${locale}/${sport}: glyphs`).toEqual([]);
        expect(barlowSemiBold.width(line, size, spacing), `${locale}/${sport} "${line}"`).toBeLessThanOrEqual(room);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * SPORTS.length);
  });
});

describe("C. a plain decided match says its whistle", () => {
  // The rulebook's form per sport: football's extra time is AET, hockey's and ice hockey's overtime period is END OT.
  const AFTER_EXTRA: Record<ClockGoalSport, string> = { football: "overlay.clock.aet", hockey: "overlay.clock.endOt", icehockey: "overlay.clock.endOt" };

  it("regulation and drawn matches say FT; a match decided in extra time says AET / END OT - every sport x locale, found by walking real decisions", () => {
    let ft = 0;
    let extra = 0;
    const extraSports = new Set<string>();
    for (const sport of SPORTS) {
      const cfgs: unknown[] = [undefined, ...(sport === "football" ? [{ extraTime: { enabled: true, halfMinutes: 15 }, shootout: true }] : [])];
      for (const cfg of cfgs) {
        for (let seed = 1; seed <= 12; seed++) {
          const probe = newLedger(sport, cfg === undefined ? { variant: VARIANT[sport] } : { cfg: { ...(newLedger(sport).cfg as object), ...(cfg as object) } });
          const rig = newLedger(sport, cfg === undefined ? { variant: VARIANT[sport] } : { cfg: probe.cfg });
          for (const ev of walkToDecision(sport, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
          for (const locale of LOCALES) {
            const frame = group1Frame(rig, { status: "decided", msg: msgOf(locale) });
            const method = (frame.live.outcome as { method?: string } | null)?.method;
            if (method === "shootout") continue; // part B's: the tally, not the whistle
            const cell = clockCellOf(frame);
            const key = method === "extra_time" ? AFTER_EXTRA[sport] : "overlay.clock.ft";
            expect(cell, `${sport}/${locale}/seed ${seed} (${method ?? "no method"})`).toEqual({ kind: "word", word: dictOf(locale)[key]!, source: "final" });
            expect(draw(sport, frame), `${sport}: drawn`).toContain('data-cell="final"');
            if (method === "extra_time") {
              extra++;
              extraSports.add(sport);
            } else ft++;
          }
        }
      }
    }
    console.log(`whistle words checked: ${ft} FT, ${extra} extra time over ${[...extraSports].join("/")}`);
    expect(ft, "anti-vacuity: FT frames").toBeGreaterThan(0);
    expect(extra, "anti-vacuity: extra-time frames").toBeGreaterThan(0);
    expect([...extraSports].sort(), "the extra-time word is checked for football (AET) and ice hockey (END OT)").toEqual(expect.arrayContaining(["football", "icehockey"]));
  });
});
