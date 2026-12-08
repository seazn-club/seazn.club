// The playing-area word on the americano panel follows the sport, as main's `{venue}` keys do (lib/venue.ts): Americano and Mexicano are offered
// in table tennis (a table) and carrom (a board) as well as the court sports. Expected words come from `venueWords` over the real dictionaries,
// and a literal "{venue}" on screen is the failure this file exists to catch.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { renderIsland, propsOf } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { venueNoun, venueWords } from "@/lib/venue";

const h = vi.hoisted(() => ({ view: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: async () => h.view,
}));

import { AmericanoPanel, MatchRow, SettingsCard } from "../americano-panel";

const LOCALES = [["en", en], ["es", es], ["fr", fr], ["nl", nl]] as const;
// One sport for each noun Americano reaches (help: Any other game, badminton, carrom, table tennis, tennis).
const SPORTS = ["badminton", "tabletennis", "carrom"] as const;
const side = (id: string, label: string) => ({ entrant_id: id, label, score: null, players: [{ person_id: `${id}a`, name: label }] });
const match = { fixture_id: "fx1", fixture_no: 14, href: "/f/14", expunged: false, court: 2, status: "scheduled", team1: side("e1", "Ana / Bo"), team2: side("e2", "Cy / Di") };
const settings = { byeCredit: "average" as const, matchLength: "game_out" as const, roundMinutes: null };
const text = (html: string) => html.replace(/&#x27;/g, "'");

describe("the americano panel names the sport's own playing area", () => {
  it("premise: the three sports reach three different words", () => {
    expect(new Set(SPORTS.map(venueNoun)).size).toBe(3);
  });

  it("the court row and the settings card, every locale x sport: the sport's word, no placeholder left", () => {
    let checked = 0;
    for (const [locale, d] of LOCALES) {
      const dict = d as unknown as Dict;
      for (const sport of SPORTS) {
        const w = venueWords((key, vars) => t(dict, key, vars), venueNoun(sport));
        const html = text(
          renderToStaticMarkup(
            <DictProvider locale={locale} dict={dict}>
              <MatchRow match={match as never} sportKey={sport} canEdit onRecorded={async () => {}} />
              <SettingsCard stageId="s1" sportKey={sport} settings={settings} locked={false} canEdit onSaved={async () => {}} plan={{ rounds: 7, courts: 2, players: 12, drawn: true }} />
              <SettingsCard stageId="s2" sportKey={sport} settings={settings} locked={false} canEdit onSaved={async () => {}} plan={{ rounds: 7, courts: 1, players: 5, drawn: false }} />
            </DictProvider>,
          ),
        );
        const at = `${locale}/${sport}`;
        expect(html, `${at}: a literal placeholder`).not.toMatch(/\{\w+\}/);
        expect(html, `${at}: the row's heading`).toContain(`${w.singularCap} 2`);
        expect(html, `${at}: the link's name`).toMatch(new RegExp(`aria-label="[^"]* ${w.singular} 2 ?: Ana / Bo`));
        expect(html, `${at}: the stepper's label`).toContain(`>${w.pluralCap}</p>`);
        expect(html, `${at}: two on the value`).toContain(`>2 ${w.plural}</output>`);
        expect(html, `${at}: one on the value`).toContain(`>1 ${w.singular}</output>`);
        expect(html.split(w.plural).length - 1, `${at}: the stepper's value, buttons, hint and drawn line`).toBeGreaterThanOrEqual(3);
        for (const other of SPORTS.map((s) => venueWords((key) => t(dict, key), venueNoun(s))).filter((o) => o.singular !== w.singular))
          expect(html.toLowerCase(), `${at}: another sport's word`).not.toMatch(new RegExp(`\\b${other.singular}\\b`));
        checked++;
      }
    }
    expect(checked, "4 locales x 3 sports").toBe(12);
  });

  it("the mounted panel hands its sport to the settings card and to every row", async () => {
    h.view = { stage_id: "s1", mode: "americano", settings, leaderboard: [], rounds: [{ round_no: 1, matches: [match] }], court_count: 2, field_size: 8, planned_rounds: 7 };
    const island = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "tabletennis", canEdit: true, revision: "r" });
    await new Promise((r) => setTimeout(r, 5));
    const children = island.tree().filter((e) => e.type === MatchRow || e.type === SettingsCard);
    expect(children.map((e) => propsOf(e).sportKey)).toEqual(["tabletennis", "tabletennis"]);
    island.unmount?.();
  });
});
