// #254 (owner decision D7) — the Withdraw confirmation's body: ONE sentence for this entrant from the cascade's own decision, and a loading and a failed state
// that say so without ever standing in the way of the button (the dialog's buttons are the confirm provider's, not this body's). Node-only (no DOM): the body
// is a pure function of its state, read through renderToStaticMarkup; the browser half is e2e/withdrawal-walkover.spec.ts, which reads the sentence off the
// real dialog. The expected English is the brief's wording, typed here.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { plural as realPlural, t as realT } from "@/lib/i18n-runtime";
import { withdrawalEffectLine, type WithdrawalPreview } from "@/lib/withdrawal-consequence";
import { WithdrawalEffectBody, type WithdrawalEffectState } from "../withdrawal-effect";

const t = (k: string, v?: Record<string, string | number>) => realT(uiEn as Dict, k as never, v);
const plural = (k: string, n: number, v?: Record<string, string | number>) => realPlural(uiEn as Dict, k, n, "en", v);
const LEAGUE_2_OF_4: WithdrawalPreview = {
  entrant_id: "e1",
  name: "Asha Rao",
  as: "withdrawn",
  started: true,
  cascade: true,
  stages: [
    {
      stage_id: "s1",
      stage_kind: "league",
      mode: "award",
      played: 2,
      scheduled: 4,
      pending: [
        { fixture_id: "f3", opponent: "Bea", round_no: 3 },
        { fixture_id: "f4", opponent: "Cal", round_no: 4 },
      ],
      undo: "restores",
    },
  ],
};
const GENERAL = "In a running table stage their results stand";
const html = (state: WithdrawalEffectState, removable = false) => renderToStaticMarkup(<WithdrawalEffectBody state={state} t={t} removable={removable} />);

describe("the Withdraw dialog's body (#254)", () => {
  it("a read answer is ONE sentence for this entrant, and the general words are gone", () => {
    const line = withdrawalEffectLine(LEAGUE_2_OF_4, t, plural);
    expect(line, "2 of 4 played is half: walkovers for the 2 still to play").toBe(
      "Asha Rao has played 2 of 4. Their results stand, and the 2 matches still to play become walkovers for their opponents.",
    );
    const out = html({ kind: "ready", line });
    expect(out).toContain('data-state="ready"');
    expect(out).toContain(`<p data-testid="withdraw-effect-line" class="text-sm leading-snug text-slate-800">${line}</p>`);
    expect(out).not.toContain(GENERAL);
    expect(out, "no Remove hint for someone who is not removable").not.toContain("withdraw-effect-remove-hint");
    expect(html({ kind: "ready", line }, true), "removable: the Remove hint").toContain(t("withdrawal.effect.useRemove"));
  });

  it("someone who has not played yet is not told their results stand", () => {
    const bracket: WithdrawalPreview = {
      ...LEAGUE_2_OF_4,
      stages: [{ ...LEAGUE_2_OF_4.stages[0]!, stage_kind: "knockout", mode: "bracket_walkover", played: 0, scheduled: 1, pending: [LEAGUE_2_OF_4.stages[0]!.pending[0]!], undo: "waits" }],
    };
    expect(withdrawalEffectLine(bracket, t, plural)).toBe("Asha Rao has not played yet. The match still to play becomes a walkover for their opponent.");
  });

  it("loading and failed say so; a failed read and an answer too big for a sentence keep the general words", () => {
    expect(html({ kind: "loading" })).toContain(t("withdrawal.consequence.loading"));
    expect(html({ kind: "loading" })).not.toContain("withdraw-effect-line");
    const failed = html({ kind: "failed" });
    expect(failed).toContain(t("withdrawal.consequence.failed").replaceAll("'", "&#x27;"));
    expect(failed, "the confirmation is never less truthful than it was").toContain(GENERAL);
    const partial = html({ kind: "ready", line: withdrawalEffectLine({ ...LEAGUE_2_OF_4, partial: true }, t, plural) });
    expect(partial).toContain('data-state="general"');
    expect(partial).toContain(GENERAL);
    expect(partial).not.toContain("withdraw-effect-line");
  });
});
