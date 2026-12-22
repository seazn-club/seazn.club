// W3 T10 (coordinator, no-new-issues rule): "Add late player" sends organisers through the Entrants tab's add form, so
// the form speaks the reader's language — its heading, fields, placeholders, the players picker's hint and the CSV
// controls were English literals. Rendered whole (static markup, the server's first paint) inside each locale's
// provider; every expected string is read from that locale's own catalogue.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DictProvider } from "@/components/i18n/dict-provider";
import { EntrantsPanel, ExistingTeamFields, NewEntrantFields, type EntrantsPanelEligibility } from "@/components/v2/entrants-panel";
import type { Dict, Locale } from "@/lib/i18n-constants";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import enConsole from "@/dictionaries/en/console.json";
import esConsole from "@/dictionaries/es/console.json";
import frConsole from "@/dictionaries/fr/console.json";
import nlConsole from "@/dictionaries/nl/console.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const DICTS: Record<Locale, Record<string, string>> = { en, es, fr, nl } as never;
const LOCALES = Object.keys(DICTS) as Locale[];
/** What each locale's MENU calls the place Players lives in (the console's nav, not the page title). */
const NAV_DIRECTORY: Record<Locale, string> = {
  en: (enConsole as Record<string, string>)["nav.directory"]!,
  es: (esConsole as Record<string, string>)["nav.directory"]!,
  fr: (frConsole as Record<string, string>)["nav.directory"]!,
  nl: (nlConsole as Record<string, string>)["nav.directory"]!,
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

const NO_ELIGIBILITY: EntrantsPanelEligibility = { category: null, age_min: null, age_max: null, eligibility_note: null };
const model = (kinds: EffectiveEntrantModel["kinds"]): EffectiveEntrantModel => ({
  kinds,
  defaultKind: kinds[0]!,
  squadNumbers: false,
  captain: false,
  maxTeamMembers: null,
});

const panel = (locale: Locale, kinds: EffectiveEntrantModel["kinds"]) =>
  renderToStaticMarkup(
    <DictProvider locale={locale} dict={DICTS[locale] as unknown as Dict}>
      <EntrantsPanel
        divisionId="div-1"
        entrants={[]}
        canEdit
        positionGroups={[]}
        roles={[]}
        eligibility={NO_ELIGIBILITY}
        entrantModel={model(kinds)}
        viewerPlan="community"
        divisionStatus="setup"
      />
    </DictProvider>,
  );

/** The form alone, as `NewEntrantFields` draws it for one kind once Players has (or has not) loaded and holds nobody. */
const fields = (locale: Locale, kind: EffectiveEntrantModel["kinds"][number], personsReady: boolean, persons: Parameters<typeof NewEntrantFields>[0]["persons"] = []) =>
  renderToStaticMarkup(
    <DictProvider locale={locale} dict={DICTS[locale] as unknown as Dict}>
      <NewEntrantFields persons={persons} personsReady={personsReady} entrantModel={model([kind])} busy={false} onSubmit={async () => undefined} />
    </DictProvider>,
  );

/** The literals the form used to hard-code — none may survive into another locale's render. */
const ENGLISH_LITERALS = [
  "Search players…",
  "No players yet — use + New player below, add them in the Directory (Players tab), or import a CSV.",
  "Sample CSV",
  "Import CSV",
];

describe("the add-entrant form speaks the reader's language (W3 T10)", () => {
  it("an individual division's form: heading, fields, placeholder, picker hint, submit and CSV controls", () => {
    const KEYS = [
      "entrants.add.title",
      "entrants.add.name",
      "entrants.add.seed",
      "entrants.add.namePlaceholder.individual",
      "entrants.add.searchPlayers",
      "entrants.add.submit",
      "entrants.import.button",
      "entrants.import.sample",
    ];
    let checked = 0;
    for (const locale of LOCALES) {
      const html = panel(locale, ["individual"]);
      for (const key of KEYS) {
        expect(html, `${locale} ${key}`).toContain(esc(DICTS[locale][key]!));
        checked++;
      }
      if (locale !== "en") for (const literal of ENGLISH_LITERALS) expect(html, `${locale}: "${literal}" left in English`).not.toContain(esc(literal));
    }
    expect(checked, "anti-vacuity: every key in every locale").toBe(KEYS.length * LOCALES.length);
  });

  it("G5 #64: the empty-directory line is said once Players has loaded and held nobody, in every locale, and never while it loads", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const line = esc(DICTS[locale]["entrants.add.noPlayers"]!);
      expect(fields(locale, "individual", true), `${locale}: loaded and empty`).toContain(line);
      expect(fields(locale, "individual", false), `${locale}: still loading`).not.toContain(line);
      // The whole panel's first paint is the loading state: it must not flash the line either.
      expect(panel(locale, ["individual"]), `${locale}: the panel's first paint`).not.toContain(line);
      // The place the line sends the organiser to is the one the menu calls it, in the reader's language.
      expect(DICTS[locale]["entrants.add.noPlayers"], `${locale}: names the Directory`).toContain(NAV_DIRECTORY[locale]);
      // And the button right below it, spelled as the button spells itself.
      expect(DICTS[locale]["entrants.add.noPlayers"], `${locale}: names the New player button`).toContain(`+ ${DICTS[locale]["entrants.add.newPlayer.label"]!}`);
      if (locale !== "en") for (const literal of ENGLISH_LITERALS) expect(fields(locale, "individual", true), `${locale}: "${literal}" left in English`).not.toContain(esc(literal));
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("G5 pair form (option B): a pair's form names its player seats, the search and the hint, in every locale", () => {
    const KEYS = ["entrants.add.pairPlayers", "entrants.add.pairPlayer1", "entrants.add.pairPlayer2", "entrants.add.searchPlayers", "entrants.add.pairNameHint"];
    let checked = 0;
    for (const locale of LOCALES) {
      const html = fields(locale, "pair", true);
      for (const key of KEYS) {
        expect(html, `${locale} ${key}`).toContain(esc(DICTS[locale][key]!));
        checked++;
      }
    }
    expect(checked).toBe(KEYS.length * LOCALES.length);
  });

  it("G5 pair form (option B, chosen): the search box's placeholder counts the players in every locale, singular and plural", () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p-${i}`, full_name: `Player ${i}`, dob: null, gender: null, created_at: "2026-12-01T10:00:00.000Z" }));
    let checked = 0;
    for (const locale of LOCALES) {
      const sixteen = fields(locale, "pair", true, some(16));
      expect(sixteen, `${locale}: sixteen`).toContain(`placeholder="${esc(DICTS[locale]["entrants.add.pairSearch.other"]!.replace("{count}", "16"))}"`);
      const one = fields(locale, "pair", true, some(1));
      expect(one, `${locale}: one`).toContain(`placeholder="${esc(DICTS[locale]["entrants.add.pairSearch.one"]!.replace("{count}", "1"))}"`);
      // Nobody to count: the plain label, never "0 players".
      expect(fields(locale, "pair", true), `${locale}: none`).toContain(`placeholder="${esc(DICTS[locale]["entrants.add.searchPlayers"]!)}"`);
      // No locale ships the English sentence.
      if (locale !== "en") expect(sixteen, `${locale}: English left in`).not.toContain("Search 16 players");
      checked += 3;
    }
    expect(checked).toBe(3 * LOCALES.length);
  });

  it("G5 individual form (one picker for every kind): the Player legend and a search box that counts the players, in every locale", () => {
    const some = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p-${i}`, full_name: `Player ${i}`, dob: null, gender: null, created_at: "2026-12-01T10:00:00.000Z" }));
    let checked = 0;
    for (const locale of LOCALES) {
      const sixteen = fields(locale, "individual", true, some(16));
      expect(sixteen, `${locale}: legend`).toContain(`<legend class="label">${esc(DICTS[locale]["entrants.add.player"]!)}</legend>`);
      expect(sixteen, `${locale}: sixteen`).toContain(`placeholder="${esc(DICTS[locale]["entrants.add.pairSearch.other"]!.replace("{count}", "16"))}"`);
      expect(fields(locale, "individual", true, some(1)), `${locale}: one`).toContain(`placeholder="${esc(DICTS[locale]["entrants.add.pairSearch.one"]!.replace("{count}", "1"))}"`);
      expect(fields(locale, "individual", true), `${locale}: none`).toContain(`placeholder="${esc(DICTS[locale]["entrants.add.searchPlayers"]!)}"`);
      if (locale !== "en") expect(sixteen, `${locale}: English left in`).not.toContain("Search 16 players");
      checked += 4;
    }
    expect(checked).toBe(4 * LOCALES.length);
  });

  it("a team division's form names its members picker and its team placeholder", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const html = panel(locale, ["team"]);
      for (const key of ["entrants.add.members", "entrants.add.namePlaceholder.team"]) {
        expect(html, `${locale} ${key}`).toContain(esc(DICTS[locale][key]!));
        checked++;
      }
    }
    expect(checked).toBe(2 * LOCALES.length);
  });

  it("the existing-team picker's empty line and its controls", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const html = renderToStaticMarkup(
        <DictProvider locale={locale} dict={DICTS[locale] as unknown as Dict}>
          <ExistingTeamFields teams={[]} enteredTeamIds={new Set()} busy={false} onSubmit={async () => undefined} />
        </DictProvider>,
      );
      for (const key of ["entrants.add.noTeams", "entrants.add.searchTeams", "entrants.add.searchTeams.label", "entrants.add.copyRoster", "entrants.add.enroll"]) {
        expect(html, `${locale} ${key}`).toContain(esc(DICTS[locale][key]!));
        checked++;
      }
    }
    expect(checked).toBe(5 * LOCALES.length);
  });

  it("every prose key is translated: no locale ships the English sentence", () => {
    const PROSE = [
      "entrants.add.members",
      "entrants.add.searchPlayers",
      "entrants.add.noPlayers",
      "entrants.add.pairNameHint",
      "entrants.add.pairLoadFailed",
      "entrants.add.pairRemove",
      "entrants.add.pairSearch.one",
      "entrants.add.pairSearch.other",
      "entrants.add.pairNoMatch",
      "entrants.add.noTeams",
      "entrants.add.copyRoster",
      "entrants.add.enrolledDropped.other",
      "entrants.import.noRows",
    ];
    let checked = 0;
    for (const key of PROSE) {
      const values = LOCALES.map((l) => DICTS[l][key]);
      for (const v of values) expect(v, key).toBeTruthy();
      expect(new Set(values).size, `${key}: two locales share a string`).toBe(LOCALES.length);
      checked++;
    }
    expect(checked).toBe(PROSE.length);
  });
});
