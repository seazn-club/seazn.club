// Match Day C4 (spec 2026-10-31 §12 Phase C) - the division Settings clean-up. Owner, 2026-10-31: "Rules" (match format, points,
// tie-breaks) LEFT in C2; the entrant kinds move to the Entrants tab (`entrant-kinds-settings.tsx`, its own suite); the Advanced
// overrides JSON is hidden. FMT5 (owner-approved 2026-11-03): "Format" (the stage structure: league / swiss / playoff ...) left
// too, for the Format button on the Fixtures tab's Division rules card (components/v2/rules/__tests__/division-format.test.tsx).
//
// What this file pins on the Settings tab itself, for EVERY sport in the registry (counted; zero swept is a failure):
//   - no Match rules, Standings points, Advanced overrides (JSON), entrant-kind control or Format group is rendered, in any state;
//   - the pointer that replaced the rules names the ONLINE CHESS size only for the divisions that have one there (an online chess
//     division in a club offered online chess), in all four locales.
// The static render cannot open a collapsed Group, so the tree is read through the hook harness, which walks a Group's children.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps, ReactElement } from "react";
import { builtinModules } from "@seazn/engine/sports";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import { DivisionRulesStrip } from "@/components/v2/rules/division-rules-strip";
import { rulesLineDict } from "@/lib/rules-line";
import enPublic from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DivisionSettings } from "@/components/v2/division-settings";
import { SettingsGroup } from "@/components/v2/settings-group";
import { CHESS_SPORT_KEY } from "@/lib/chess-individual-only";
import { onlinePlayShown } from "@/lib/online-chess";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));

const EN = enUi as Record<string, string>;
const LOCALES: [string, Record<string, string>][] = [
  ["en", EN],
  ["es", esUi as Record<string, string>],
  ["fr", frUi as Record<string, string>],
  ["nl", nlUi as Record<string, string>],
];

/** The product's name in each locale (spec 2026-11-23 §10.3), typed here. */
const GAME: Record<string, string> = { en: "Online Chess", es: "Ajedrez en línea", fr: "Échecs en ligne", nl: "Online schaken" };

function props(
  over: Partial<ComponentProps<typeof DivisionSettings>> & { sportKey?: string; config?: Record<string, unknown> } = {},
): ComponentProps<typeof DivisionSettings> {
  const { sportKey = "football", config = {}, ...rest } = over;
  return {
    division: {
      id: "d1",
      name: "Open",
      sport_key: sportKey,
      variant_key: "standard",
      config,
      logo_url: null,
      logo_storage_path: null,
    },
    orgId: "org1",
    canEdit: true,
    divisionPathPrefix: "/o/org/c/comp/d/",
    fixturesHref: "/o/org/c/comp/d/div/fixtures",
    embed: null,
    danger: null,
    autoPosts: false,
    canAutoPost: false,
    showSeeds: true,
    viewerPlan: "community",
    onlineChessOffered: true,
    ...rest,
  };
}

/** Everything a reader of the tab could read: the strings the tree renders AND every group's title and folded-row summary, which the
 *  group takes as PROPS (a text walk alone would miss the title of the very block this task removed). */
function surfaceOf(island: { tree: () => ReactElement[]; text: () => string }): string {
  const heads = island
    .tree()
    .filter((e) => e.type === SettingsGroup)
    .flatMap((e) => [propsOf(e).title, propsOf(e).summary])
    .filter((v): v is string => typeof v === "string");
  expect(heads.length, "premise: the tab has groups, with titles").toBeGreaterThan(3);
  return `${island.text()}\n${heads.join("\n")}`;
}

const testIds = (tree: ReactElement[]): string[] => tree.map((e) => propsOf(e)["data-testid"]).filter((v): v is string => typeof v === "string");

/** Every phrase the removed blocks drew, in English - read from the dictionary's own values so a copy edit moves this with it. */
const REMOVED_PHRASES = [
  "Match rules",
  "Standings points",
  "Advanced overrides",
  "Save match rules",
  "Save entrant settings",
  "Reset to sport default",
  "Squad numbers",
] as const;

beforeEach(() => vi.clearAllMocks());

describe("Settings has no rules, points, JSON overrides or entrant kinds - every sport, every state", () => {
  it("swept over the registry x editor/viewer: none of it is drawn, nor the Format group (FMT5)", () => {
    let checked = 0;
    for (const m of builtinModules) {
      for (const canEdit of [true, false]) {
        const island = renderIsland(DivisionSettings, props({ sportKey: m.key, canEdit }));
        const text = surfaceOf(island);
        const ids = testIds(island.tree());
        const where = `${m.key} canEdit=${canEdit}`;
        // E1 item 2: the pointer's own sentence now opens "Match rules, points and tie-breaks are set on the Fixtures tab", so the removed
        // block's title can only be told apart OUTSIDE it. The pointer is cut out first (and must exist: the cut is the guard's premise).
        const pointerEl = island.tree().find((e) => propsOf(e)["data-testid"] === "division-rules-moved");
        expect(pointerEl, `${where}: premise: the pointer is on the page`).toBeDefined();
        const outsidePointer = text.split(textOf(pointerEl!)).join("");
        expect(outsidePointer.length, `${where}: premise: the cut left the rest of the page`).toBeGreaterThan(100);
        for (const phrase of REMOVED_PHRASES) expect(outsidePointer, `${where}: no "${phrase}"`).not.toContain(phrase);
        expect(text, `${where}: no entrant-kind words`).not.toContain(EN["divset.entrants.kinds"]);
        expect(ids.filter((id) => /^entrants-|rules-(format|points|tiebreaks)|division-rules-panel|advanced|override/i.test(id)), `${where}: no moved or removed test id`).toEqual([]);
        const kindChips = island.tree().filter((e) => propsOf(e)["data-kind"] !== undefined);
        expect(kindChips, `${where}: no entrant-kind chip`).toHaveLength(0);
        // FMT5: the Format group left with its picker, its rebuild and its locked note; no group is titled Format.
        for (const id of ["format-template", "apply-structure", "format-locked", "stage-structure"]) {
          expect(ids, `${where}: no ${id}`).not.toContain(id);
        }
        const titles = island.tree().filter((e) => e.type === SettingsGroup).map((e) => propsOf(e).title);
        expect(titles, `${where}: no Format group`).not.toContain(EN["formatChange.button"]);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: renders swept").toBe(builtinModules.length * 2);
    expect(builtinModules.length, "premise: the registry is not empty").toBeGreaterThan(1);
  });

  it("the other groups survive the clean-up (the positive pair for the removals)", () => {
    const text = surfaceOf(renderIsland(DivisionSettings, props()));
    for (const key of ["divset.general", "divset.requiredTags.title", "divset.news.title", "divset.publicPage.title", "divset.sharing", "divset.danger"]) {
      expect(text, key).toContain(EN[key]);
    }
  });
});

describe("the pointer to Division rules names the Online Chess size only for a division that has one", () => {
  const rulesMovedText = (tree: ReactElement[]): string => {
    const el = tree.find((e) => propsOf(e)["data-testid"] === "division-rules-moved");
    expect(el, "premise: the pointer is on the page").toBeDefined();
    return textOf(el!);
  };

  /** Every sport, the club offered online chess or not, the division stored online or over the board. */
  const cells = builtinModules.flatMap((m) =>
    [true, false].flatMap((offered) => [true, false].map((online) => ({ m, offered, online, config: online ? { onlinePlay: "lichess" } : {} }))),
  );

  it("an online chess division in a club offered online chess: it does; over the board, another sport, or a club not offered it: it does not", () => {
    let checked = 0;
    let named = 0;
    for (const { m, offered, online, config } of cells) {
      const text = rulesMovedText(renderIsland(DivisionSettings, props({ sportKey: m.key, config, onlineChessOffered: offered })).tree());
      const where = `${m.key} offered=${offered} online=${online}`;
      const want = m.key === CHESS_SPORT_KEY && offered && online;
      expect(text.includes(GAME.en!), where).toBe(want);
      expect(text, `${where}: still links to the strip`).toContain(EN["divset.rulesMovedLink"]);
      if (want) named++;
      checked++;
    }
    expect(checked).toBe(builtinModules.length * 4);
    expect(named, "premise: exactly one case names it").toBe(1);
  });

  it("the pointer names the size exactly when the Division rules strip draws it - read off both rendered surfaces (counted)", () => {
    const stripDrawsSize = (m: (typeof builtinModules)[number], offered: boolean, config: Record<string, unknown>): boolean => {
      const markup = renderToStaticMarkup(
        <DictProvider dict={enUi as Dict} locale="en">
          <DivisionRulesStrip
            viewerPlan="pro"
            divisionId="d1"
            sportKey={m.key}
            variantKey={Object.keys(m.variants)[0] ?? null}
            divisionConfig={config}
            divisionTiebreakers={null}
            tableKinds={["league"]}
            canEdit
            ruleDict={rulesLineDict(enPublic as Dict)}
            variants={[]}
            lockedFields={[]}
            onlineChessOffered={offered}
            onlinePackage={{
              planCap: null, held: 0, rounds: 0, cameras: false, creditsPer16: 2, balance: 0, buyMoreHref: "/x",
              stored: { size: 16, paid: null, frozen: false }, receipt: null, buy: { orgId: "org1", currency: "gbp" },
            }}
            initialOpen={["format"]}
          />
        </DictProvider>,
      );
      return markup.includes('data-testid="online-size-select"');
    };
    let checked = 0;
    let drawn = 0;
    for (const { m, offered, online, config } of cells) {
      const strip = stripDrawsSize(m, offered, config);
      const pointer = rulesMovedText(renderIsland(DivisionSettings, props({ sportKey: m.key, config, onlineChessOffered: offered })).tree());
      expect(pointer.includes(GAME.en!), `${m.key} offered=${offered} online=${online}: pointer vs strip`).toBe(strip);
      if (strip) drawn++;
      checked++;
    }
    expect(checked).toBe(builtinModules.length * 4);
    expect(drawn, "premise: the strip draws the size for exactly one case").toBe(1);
  });

  it("onlinePlayShown is true for exactly chess while the club is offered it, over the whole registry (counted)", () => {
    let checked = 0;
    let shown = 0;
    for (const m of builtinModules) {
      for (const offered of [true, false]) {
        const want = m.key === CHESS_SPORT_KEY && offered;
        expect(onlinePlayShown(m.key, offered), `${m.key} offered=${offered}`).toBe(want);
        if (want) shown++;
        checked++;
      }
    }
    expect(checked).toBe(builtinModules.length * 2);
    expect(shown, "premise: exactly one sport can play online").toBe(1);
  });

  it("both sentences exist in every locale, in the locale's own words; only the online one names Online Chess (counted)", () => {
    let checked = 0;
    for (const [loc, dict] of LOCALES) {
      const plain = dict["divset.rulesMoved"];
      const online = dict["divset.rulesMovedOnline"];
      expect(typeof plain === "string" && plain.length > 0, `${loc}: plain sentence`).toBe(true);
      expect(typeof online === "string" && online.length > 0, `${loc}: online sentence`).toBe(true);
      const word = GAME[loc]!.toLowerCase();
      expect(online!.toLowerCase(), `${loc}: names Online Chess`).toContain(word);
      expect(plain!.toLowerCase(), `${loc}: plain does not`).not.toContain(word);
      expect(plain, `${loc}: the two differ`).not.toBe(online);
      if (loc !== "en") {
        expect(plain, `${loc}: translated`).not.toBe(EN["divset.rulesMoved"]);
        expect(online, `${loc}: translated`).not.toBe(EN["divset.rulesMovedOnline"]);
      }
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("the orphaned copy is gone from every locale", () => {
  it("the keys whose last reader left Settings are deleted in en/es/fr/nl (counted)", () => {
    const GONE = ["divset.saveRules", "divset.matchRules", "divset.advanced", "divset.invalidJson", "divset.rulesNote", "divset.entrants.title"];
    let checked = 0;
    for (const [loc, dict] of LOCALES) {
      for (const key of GONE) {
        expect(Object.hasOwn(dict, key), `${loc}: ${key}`).toBe(false);
        checked++;
      }
    }
    expect(checked).toBe(GONE.length * LOCALES.length);
  });
});
