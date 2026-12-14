// P1 G3 #78 (owner 14 Dec): a bye reads by the stage kind and never says anyone won. A knockout kind (the engine's own
// `BRACKET_STAGE_KINDS`) reads "goes straight to the next round"; every other kind reads "no match this round".
import { describe, expect, it } from "vitest";
import { BRACKET_STAGE_KINDS } from "@seazn/engine/competition";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import enPublic from "@/dictionaries/en/public.json";
import esPublic from "@/dictionaries/es/public.json";
import frPublic from "@/dictionaries/fr/public.json";
import nlPublic from "@/dictionaries/nl/public.json";
import { byeSitter, byeWordKey } from "@/lib/bye-words";
import { byeAward } from "@/lib/fixture-bye";
import { outcomeText } from "@/lib/outcome-text";
import { StageKind } from "@/server/api-v1/schemas/common";
import { renderDecidedOutcome, decidedOutcomeTemplates } from "@/lib/scoring-vocab";

const DICTS: Record<string, { ui: Record<string, string>; pub: Record<string, string> }> = {
  en: { ui: en, pub: enPublic },
  es: { ui: es, pub: esPublic },
  fr: { ui: fr, pub: frPublic },
  nl: { ui: nl, pub: nlPublic },
};
const msgOf = (dict: Record<string, string>) =>
  ((key: string, vars?: Record<string, string | number>) =>
    (dict[key] ?? `MISSING:${key}`).replace(/\{(\w+)\}/g, (_m, k: string) => String(vars?.[k] ?? `{${k}}`))) as Parameters<typeof outcomeText>[0];
const NAMES = { e1: "Alpha", e2: "Bravo" };
/** The rulebook's word for the kind, not the module's: the engine declares which kinds are brackets. */
const expectedKey = (kind: string) => (BRACKET_STAGE_KINDS.has(kind) ? "schedule.outcome.byeAdvance" : "schedule.outcome.byeRound");

describe("#78: a bye reads by the stage kind and never says won", () => {
  it("a bye never says won, and each stage kind gets its own sentence", () => {
    expect([en["schedule.outcome.byeAdvance" as keyof typeof en], en["schedule.outcome.byeRound" as keyof typeof en]], "the owner's words").toEqual([
      "Bye — goes straight to the next round",
      "Bye — no match this round",
    ]);
    let checked = 0;
    for (const [locale, { ui, pub }] of Object.entries(DICTS)) {
      const msg = msgOf(ui);
      const won = (ui["schedule.outcome.wonWo"] ?? "").replace("{name}", "").replace(/\(.*\)/, "").trim();
      expect(won, `${locale}: premise, the locale has a word for won`).not.toBe("");
      expect(ui["schedule.outcome.byeAdvance"], `${locale}: two different sentences`).not.toBe(ui["schedule.outcome.byeRound"]);
      for (const kind of StageKind.options) {
        const text = outcomeText(msg, byeAward("e1"), NAMES, kind);
        expect(byeWordKey(kind), kind).toBe(expectedKey(kind));
        expect(text, `${locale} ${kind}`).toBe(ui[expectedKey(kind)]);
        expect(text, `${locale} ${kind}: nobody won`).not.toContain(won);
        expect(text, `${locale} ${kind}: and names nobody`).not.toContain("Alpha");
        // The public dictionary carries the same two sentences, word for word.
        expect(pub[expectedKey(kind)], `${locale} ${kind}: public copy`).toBe(ui[expectedKey(kind)]);
        checked++;
      }
    }
    console.log(`[#78] bye sentences: ${checked} (locale, kind) pairs checked`);
    expect(checked).toBe(Object.keys(DICTS).length * StageKind.options.length);
    expect(checked).toBeGreaterThan(0);
    // The result sentence (`renderDecidedOutcome`: the overlay, the live score, the match page's title) says nothing for a bye.
    expect(renderDecidedOutcome(byeAward("e1"), NAMES, decidedOutcomeTemplates(msgOf(en)))).toBeNull();
  });

  it("a walkover still says who won", () => {
    const msg = msgOf(en);
    const walkover = { kind: "award", winner: "e1", loser: "e2", reason: "walkover" };
    for (const kind of StageKind.options) expect(outcomeText(msg, walkover, NAMES, kind)).toContain("Alpha won");
    expect(renderDecidedOutcome(walkover, NAMES, decidedOutcomeTemplates(msg))).toContain("Alpha");
    // A pre-W2b award stored with no reason keeps its words too.
    expect(outcomeText(msg, { kind: "award", winner: "e1" }, NAMES, "league")).toBe("Alpha won (w/o)");
  });
});

describe("#78: byeSitter names the side that sits out", () => {
  const BYE = { key: "bracket.slot.bye", params: {} };
  const row = (o: Partial<Parameters<typeof byeSitter>[0]>) => ({
    outcome: null as unknown,
    home_entrant_id: null as string | null,
    away_entrant_id: null as string | null,
    home_slot_label: null as unknown,
    away_slot_label: null as unknown,
    ...o,
  });

  it("either side: before the award, and after it; a walkover over a dead seat and a line with no bye are not byes", () => {
    const cases: [string, Parameters<typeof byeSitter>[0], "home" | "away" | null][] = [
      ["home waiting on a bye away", row({ home_slot_label: { key: "slot.winner_match" }, away_slot_label: BYE }), "home"],
      ["away seated, bye home", row({ away_entrant_id: "e1", home_slot_label: BYE }), "away"],
      ["awarded, seat home", row({ outcome: byeAward("e1"), home_entrant_id: "e1", away_slot_label: BYE }), "home"],
      ["awarded, no bye label (a stored award alone)", row({ outcome: byeAward("e1"), away_entrant_id: "e1" }), "away"],
      ["both labelled bye: a void line", row({ home_slot_label: BYE, away_slot_label: BYE }), null],
      ["two entrants", row({ home_entrant_id: "e1", away_entrant_id: "e2" }), null],
      ["waiting, no bye label", row({ home_slot_label: { key: "slot.winner_match" } }), null],
      [
        "a walkover over a withdrawn winner's dead seat",
        row({ outcome: { kind: "award", winner: "e1", loser: "e3", reason: "withdrew" }, home_entrant_id: "e1", away_slot_label: BYE }),
        null,
      ],
    ];
    for (const [name, f, want] of cases) expect(byeSitter(f), name).toBe(want);
    expect(cases.length).toBeGreaterThan(0);
  });
});
