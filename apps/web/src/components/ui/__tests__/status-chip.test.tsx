// "Draft · not listed" (#237, owner 2026-12-13): a draft competition is on no listing, so its chip says so. The word "draft"
// alone suggests privacy it does not give and listing it does not have.
//
// The line this file holds: the chip state "draft" is read off a competition's DIVISIONS (`competitionChipState`), so a
// PUBLISHED competition with nothing under way reads "draft" too - and that one IS listed. Only the competition's own status
// may add "not listed". A division's chip passes no competition status and keeps its plain "Draft".
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StatusChip, competitionChipState, divisionChipState, type CompetitionChipSignals } from "../status-chip";
import { NEW_COMPETITION_STATUS } from "@/lib/competition-listing";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { LOCALES, type Locale } from "@/lib/i18n-constants";

const DICT: Record<Locale, Record<string, string>> = { en, es, fr, nl };
const word = (html: string) => html.replace(/<[^>]*>/g, "");

const QUIET: CompetitionChipSignals = {
  inPlay: 0,
  registrationOpen: false,
  divisions: 1,
  divisionsActive: 0,
  divisionsCompleted: 0,
  played: 0,
};

const chipOfCompetition = (status: string, signals: CompetitionChipSignals = QUIET, locale: Locale = "en") =>
  renderToStaticMarkup(
    <StatusChip state={competitionChipState(status, signals)} competitionStatus={status} locale={locale} />,
  );

describe("StatusChip - a draft competition is not listed", () => {
  it("a competition as it is born (draft) reads 'Draft · not listed'", () => {
    expect(word(chipOfCompetition(NEW_COMPETITION_STATUS))).toBe("Draft · not listed");
  });

  it("in every locale, from its own catalog", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const expected = DICT[locale]["compset.status.draftNotListed"];
      expect(expected, `${locale}: the key exists`).toBeTruthy();
      expect(expected, `${locale}: says more than the plain word`).not.toBe(DICT[locale]["chip.draft"]);
      expect(word(chipOfCompetition("draft", QUIET, locale)), locale).toBe(expected);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a PUBLISHED competition with nothing under way reads plain 'Draft' - it IS listed", () => {
    const html = chipOfCompetition("published");
    expect(html).toContain('data-chip="draft"');
    expect(word(html)).toBe(en["chip.draft"]);
  });

  it("a DIVISION in draft reads plain 'Draft'", () => {
    const html = renderToStaticMarkup(<StatusChip state={divisionChipState("setup")} />);
    expect(html).toContain('data-chip="draft"');
    expect(word(html)).toBe(en["chip.draft"]);
  });

  it("a draft competition whose chip is something else keeps that word", () => {
    const html = chipOfCompetition("draft", { ...QUIET, registrationOpen: true });
    expect(html).toContain('data-chip="registration"');
    expect(word(html)).toBe(en["chip.registration"]);
  });
});
