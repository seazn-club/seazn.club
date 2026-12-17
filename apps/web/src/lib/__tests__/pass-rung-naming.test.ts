// The rung-letter rule, pinned against LITERAL counts.
//
// Why this file exists separately from the surfaces that obey the rule: every assertion on `/upgrade` and `/pricing` derives its
// expectation from `rungNamingRequired(PASS_KEYS.length)` — the same call production makes — so a mutation to the predicate moves the
// expectation with it and none of those tests could witness it. They prove the CALL SITES apply the rule; this proves the rule.
//
// Background: one Event Pass rung is sold, and the owner approved dropping the size suffix from every surface that SELLS a pass.
// The rule stays rung-generic (a size is named only when there is another size to be confused with), so the cases that need a
// second rung use a synthetic stand-in key: no second rung exists in the catalogue.
import { describe, expect, it } from "vitest";
import {
  heldRungName,
  heldRungNeedsNaming,
  offeredRungName,
  PASS_RUNG_NAME_KEY,
  passActiveLabel,
  rungNamingRequired,
} from "../pass-ladder";
import { PASS_KEYS, type PassKey } from "@/lib/currency";
import { t } from "@/lib/i18n-runtime";
import uiEn from "@/dictionaries/en/ui.json";

/** A second rung that does not exist in the catalogue: the rule is about a SET of rungs, so witnessing it needs two. */
const OTHER = "rung_other" as PassKey;

describe("rungNamingRequired", () => {
  it("names a size only when there is another size to be confused with", () => {
    // Literal counts, deliberately: this is the one place the `> 1` is
    // asserted rather than consulted.
    expect(rungNamingRequired(0)).toBe(false);
    expect(rungNamingRequired(1)).toBe(false);
    expect(rungNamingRequired(2)).toBe(true);
    expect(rungNamingRequired(3)).toBe(true);
  });

  it("answers the same at zero as at one — an empty catalogue is not a special case", () => {
    // Stated first and on its own because an empty set satisfies a
    // "contains" ladder vacuously: with nothing on sale there is no selling
    // surface to name a rung on, so the honest answer is the same "no", not
    // an unreachable "yes" waiting for a caller that never comes.
    expect(rungNamingRequired(0)).toBe(rungNamingRequired(1));
  });
});

describe("offeredRungName", () => {
  // The two answers must DIFFER, or every assertion below is satisfied by a
  // function that ignores its count argument entirely.
  const PLAIN = t(uiEn, "upgrade.rung.plain");
  const NAMED_M = t(uiEn, PASS_RUNG_NAME_KEY.event_pass);

  it("drops the letter with one rung on sale and restores it with two", () => {
    expect(offeredRungName(uiEn, "event_pass", 1)).toBe(PLAIN);
    expect(offeredRungName(uiEn, "event_pass", 2)).toBe(NAMED_M);
    expect(PLAIN).not.toBe(NAMED_M);
    // …and the named form is the plain one PLUS something, which is what makes
    // `toContain(PLAIN)` on a rendered page unable to witness the letter's
    // return on its own. Every surface asserting the plain name owes a
    // matching negative; this is why.
    expect(NAMED_M.startsWith(PLAIN)).toBe(true);
  });

  it("keeps every rung that is sold nameable", () => {
    let checked = 0;
    for (const rung of PASS_KEYS) {
      expect(t(uiEn, PASS_RUNG_NAME_KEY[rung])).not.toBe("");
      checked++;
    }
    expect(checked, "anti-vacuity: every sold rung was named").toBe(PASS_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("today's catalogue", () => {
  it("sells exactly one rung, so the surfaces' derived assertions are not vacuous", () => {
    // The anchor for every `if (rungNamingRequired(PASS_KEYS.length))` in the page suites: if this number moved to 2 unnoticed,
    // those tests would quietly start asserting the OTHER branch and report green either way. This is the line that has to be
    // read when it changes.
    expect(PASS_KEYS.length).toBe(1);
    expect(rungNamingRequired(PASS_KEYS.length)).toBe(false);
  });
});

describe("heldRungNeedsNaming", () => {
  it("names a held rung UNLESS it is exactly the one rung on sale", () => {
    // Literal sets, so this is the place the rule is asserted rather than
    // consulted — every surface below derives its expectation from the same
    // function and could not witness a mutation to it.
    expect(heldRungNeedsNaming("event_pass", ["event_pass"])).toBe(false);
    expect(heldRungNeedsNaming(OTHER, ["event_pass"])).toBe(true);
    // Two rungs on sale: both are ambiguous against each other, so both are
    // named — this is the state the rule returns to on its own if a second rung is sold.
    expect(heldRungNeedsNaming("event_pass", ["event_pass", OTHER])).toBe(true);
    expect(heldRungNeedsNaming(OTHER, ["event_pass", OTHER])).toBe(true);
    // Nothing on sale: a held rung has no sibling being offered to confuse it
    // with, but it is also not "the one rung on sale", so it keeps its name.
    // Stated rather than left to fall out, because an empty set silently
    // satisfies most set rules.
    expect(heldRungNeedsNaming("event_pass", [])).toBe(true);
  });

  it("differs from the OFFER rule, which is the whole reason both exist", () => {
    // With one rung sold: nothing is named on a selling surface, but a held rung that is NOT the one sold still is. A single shared
    // predicate would have to pick one of those answers and be wrong about the other.
    expect(rungNamingRequired(PASS_KEYS.length)).toBe(false);
    expect(heldRungNeedsNaming(OTHER, PASS_KEYS)).toBe(true);
    expect(heldRungNeedsNaming("event_pass", PASS_KEYS)).toBe(false);
  });
});

describe("heldRungName / passActiveLabel", () => {
  it("drops the letter for the rung that is sold", () => {
    const plain = t(uiEn, "upgrade.rung.plain");
    expect(heldRungName(uiEn, "event_pass")).toBe(plain);
    // The positive pair: the named form exists and differs, so "drops the letter" is witnessed against something.
    expect(plain).not.toBe(t(uiEn, PASS_RUNG_NAME_KEY.event_pass));
  });

  it("carries that through to the active marker a buyer actually reads", () => {
    // The defect this closes: the buy button says "Buy the pass", and paying
    // used to produce "Event Pass M active" — a size the buyer had never been
    // shown, appearing only after the money moved. Stripe's own product name
    // for this rung is "Seazn Sports Event Pass", with no letter, so the app now
    // agrees with the receipt as well as with the button.
    const active = passActiveLabel(uiEn, "event_pass");
    expect(active).toContain(t(uiEn, "upgrade.rung.plain"));
    expect(active).not.toContain(t(uiEn, PASS_RUNG_NAME_KEY.event_pass));
  });
});
