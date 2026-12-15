// The chess sport page's copy in the four marketing dictionaries (chess page plan, Task 4). The page (Task 5) reads these
// keys by name, so a missing one renders as a leaked key and an English string left in es/fr/nl ships English to a
// Spanish, French or Dutch visitor. i18n:check proves the four files agree on their key SET; this proves the chess keys
// exist, carry their placeholders, differ from English, and keep to the page's anti-goals (spec §2): no player cap, no
// price, no old arbiter address, and no league/group/ladder claim inside the Online Chess section.
//
// Where it lives: beside the other dictionary guards (dictionary-duplicate-keys, dictionary-copy-truth), not in a new
// `dictionaries/__tests__` folder. Every check reports how many items it looked at and fails at zero (TEST-STRATEGY).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CHESS_DEMO_LABEL_KEYS } from "@/components/marketing/product/chess-demo-labels";
import { builtinModules } from "@seazn/engine/sports";

const LOCALES = ["en", "es", "fr", "nl"] as const;
type Locale = (typeof LOCALES)[number];
const ROOT = fileURLToPath(new URL("../../dictionaries/", import.meta.url));
const dict = Object.fromEntries(
  LOCALES.map((l) => [l, JSON.parse(readFileSync(`${ROOT}${l}/marketing.json`, "utf8")) as Record<string, string>]),
) as Record<Locale, Record<string, string>>;

/** Fail at zero, and say how many were looked at. */
function counted(what: string, n: number): void {
  console.info(`chess sport keys: ${what}: ${n} checked`);
  expect(n, `anti-vacuity: ${what} checked nothing`).toBeGreaterThan(0);
}

const NAV_KEYS = ["nav.sport.chess", "nav.desc.sport.chess"] as const;
const chessKeys = (l: Locale) => Object.keys(dict[l]).filter((k) => k.startsWith("sport.chess."));

/**
 * The key list the plan's Task 4 produces (its Interfaces line), not read back from the dictionary. The Online section
 * has two figures: the match room at check-in (`online.fig1`) and a finished game's public match page (`online.fig2`).
 * The camera capture stays omitted, so neither is a camera view.
 */
const REQUIRED: string[] = [
  ...["meta.title", "meta.description", "crumb", "h1", "lede", "try", "start", "closing"],
  "demo.title",
  "demo.note",
  ...CHESS_DEMO_LABEL_KEYS.map((k) => `demo.${k}`),
  "road.title",
  "road.lede",
  ...[1, 2, 3].flatMap((n) => ["h", "who", "p", "cap"].map((f) => `road.${n}.${f}`)),
  "online.title",
  "online.lede",
  ...[1, 2, 3, 4].flatMap((n) => ["h", "p"].map((f) => `online.${n}.${f}`)),
  "online.fig1",
  "online.fig2",
  "otb.title",
  "otb.lede",
  ...[1, 2, 3].flatMap((n) => ["h", "p"].map((f) => `otb.${n}.${f}`)),
  "otb.fig1",
  "otb.fig2",
  ...["title", "body", "kicker", "heading", "scoring", "scoringV", "tables", "tablesV", "formats", "formatsV", "extras", "extrasV", "stubTop", "stubBig", "stubBottom"].map((k) => `ticket.${k}`),
  "club.text",
  "club.alt",
  ...[1, 2, 3, 4, 5].flatMap((n) => ["q", "a"].map((f) => `faq.${n}.${f}`)),
].map((k) => (k.startsWith("sport.chess.") ? k : `sport.chess.${k}`));

describe("chess sport page copy: keys", () => {
  it("every key the page reads is a non-empty string in all four locales (counted)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      for (const k of [...REQUIRED, ...NAV_KEYS]) {
        const v = dict[l][k];
        expect(typeof v === "string" && v.trim().length > 0, `${l} ${k}`).toBe(true);
        checked++;
      }
    }
    counted("required keys x locales", checked);
  });

  it("the four locales carry exactly the same sport.chess.* and nav keys, and no key outside the page's list", () => {
    const want = [...REQUIRED, ...NAV_KEYS].sort();
    let checked = 0;
    for (const l of LOCALES) {
      const have = [...chessKeys(l), ...NAV_KEYS.filter((k) => k in dict[l])].sort();
      expect(have, `${l}: the chess key set`).toEqual(want);
      checked += have.length;
    }
    counted("key set members x locales", checked);
  });

  it("the demo labels the island reads are all present (every CHESS_DEMO_LABEL_KEYS entry, plus the page's own title and note)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      for (const k of [...CHESS_DEMO_LABEL_KEYS, "title", "note"]) {
        expect(dict[l][`sport.chess.demo.${k}`], `${l} sport.chess.demo.${k}`).toMatch(/\S/);
        checked++;
      }
    }
    expect(checked, "every label + title + note, in each of four locales").toBe((CHESS_DEMO_LABEL_KEYS.length + 2) * LOCALES.length);
    counted("demo keys x locales", checked);
  });
});

describe("chess sport page copy: translated, and the placeholders survive", () => {
  // Strings that legitimately read the same as English: a French noun that is also the English one, and a loan word the
  // Dutch dictionary already uses for the same role on every sport page ("Scorer").
  const SAME_AS_EN: Record<Exclude<Locale, "en">, string[]> = {
    es: [],
    fr: ["sport.chess.ticket.formats"],
    nl: ["sport.chess.road.3.who"],
  };

  it("es, fr and nl differ from English for every chess string except the listed ones (counted)", () => {
    let checked = 0;
    let excluded = 0;
    for (const l of ["es", "fr", "nl"] as const) {
      for (const k of [...REQUIRED, ...NAV_KEYS]) {
        if (SAME_AS_EN[l].includes(k)) {
          excluded++;
          continue;
        }
        expect(dict[l][k], `${l} ${k} is still the English string`).not.toBe(dict.en[k]);
        checked++;
      }
    }
    // The exclusions are real: each listed key does read the same, so the list cannot go stale and hide a regression.
    for (const l of ["es", "fr", "nl"] as const) for (const k of SAME_AS_EN[l]) expect(dict[l][k], `${l} ${k} no longer matches English: drop it from the list`).toBe(dict.en[k]);
    console.info(`chess sport keys: ${excluded} strings excluded as legitimately identical`);
    counted("translated strings", checked);
  });

  const PLACEHOLDERS: Record<string, string[]> = {
    "sport.chess.demo.note": ["a", "b"],
    "sport.chess.demo.stepStatus": ["n", "name"],
    "sport.chess.demo.board": ["n"],
    "sport.chess.demo.closes": ["time"],
    "sport.chess.demo.extend": ["minutes", "left"],
    "sport.chess.demo.answer": ["minutes", "board"],
    "sport.chess.demo.after": ["move"],
    "sport.chess.demo.boardLabel": ["state", "white", "black"],
    "sport.chess.demo.validatedLine": ["count"],
    "sport.chess.demo.won": ["name"],
    "sport.chess.demo.ending": ["method", "n"],
    "sport.chess.demo.movedUp": ["n"],
  };

  it("each placeholder the page or the demo island fills is present in every locale, and no other appears anywhere (counted)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      for (const k of [...REQUIRED, ...NAV_KEYS]) {
        const found = [...dict[l][k]!.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
        expect(found, `${l} ${k}: placeholders`).toEqual([...(PLACEHOLDERS[k] ?? [])].sort());
        checked++;
      }
    }
    counted("strings scanned for placeholders", checked);
  });

  it("the H1 carries exactly one *accent* pair in every locale (the page renders it through Accent)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      expect(dict[l]["sport.chess.h1"], `${l} h1`).toMatch(/^[^*]*\*[^*]+\*[^*]*$/);
      checked++;
    }
    counted("h1 accents", checked);
  });

  it("the title and the lede name chess and tournament in each locale; the meta description stays under 160 characters", () => {
    const SEARCH: Record<Locale, RegExp> = {
      en: /chess.*tournament|tournament.*chess/i,
      es: /ajedrez.*torneo|torneo.*ajedrez/i,
      fr: /échecs.*tournoi|tournoi.*échecs/i,
      nl: /schaak.*toernooi|toernooi.*schaak/i,
    };
    let checked = 0;
    for (const l of LOCALES) {
      expect(dict[l]["sport.chess.meta.title"], `${l} meta.title`).toMatch(SEARCH[l]);
      expect(dict[l]["sport.chess.lede"], `${l} lede`).toMatch(SEARCH[l]);
      expect(dict[l]["sport.chess.meta.description"]!.length, `${l} meta.description length`).toBeLessThanOrEqual(160);
      checked += 3;
    }
    counted("search-word and length checks", checked);
  });
});

describe("chess sport page copy: the camera claim is as narrow as the privacy page", () => {
  // legal/privacy/page.tsx section 6: "We do not record the video." The same section says the camera on/off gaps ARE
  // kept with the competition's records, so "nothing is recorded" would over-claim. The copy says the VIDEO is not recorded.
  const privacy = readFileSync(fileURLToPath(new URL("../../app/legal/privacy/page.tsx", import.meta.url)), "utf8");
  const VIDEO_NOT_RECORDED: Record<Locale, RegExp> = {
    en: /video is not recorded/i,
    es: /vídeo no se graba/i,
    fr: /vidéo n'est pas enregistrée/i,
    nl: /video wordt niet opgenomen/i,
  };
  const NOTHING_RECORDED: Record<Locale, RegExp> = {
    en: /nothing (is |gets )?recorded/i,
    es: /no se graba nada|nada se graba/i,
    fr: /rien n'est enregistré|rien n'est conservé/i,
    nl: /niets (wordt )?opgenomen|er wordt niets/i,
  };

  it("the privacy page says the video is not recorded, and that the on/off flags are kept (the premise)", () => {
    expect(privacy).toMatch(/We do not record the video/);
    expect(privacy).toMatch(/flag long gaps/);
    expect(privacy).toMatch(/kept with the competition/);
  });

  it("the Online section says the video is not recorded in every locale, and no chess string says nothing is (counted)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      expect(dict[l]["sport.chess.online.4.p"], `${l} online.4.p`).toMatch(VIDEO_NOT_RECORDED[l]);
      checked++;
      for (const k of Object.keys(dict[l]).filter((x) => x.startsWith("sport.chess."))) {
        expect(dict[l][k], `${l} ${k}`).not.toMatch(NOTHING_RECORDED[l]);
        checked++;
      }
    }
    counted("camera-claim checks", checked);
  });
});

describe("chess sport page copy: the games are played on Seazn and validated on Lichess", () => {
  // Owner ruling (2026-12-15, option B): Online Chess runs on Seazn's board and each game is validated on Lichess. Players
  // link a Lichess account, but no chess string may put the game, or the play, ON Lichess.
  //
  // The guard is structural, not a list of verbs: strip the sanctioned forms, then ban ANY preposition + Lichess that is
  // left ("played on", "plays your games on", "run on", "jouées sur", "jouez sur", "speelt op", "se juegan en" ...).
  const VALIDATED_ON_LICHESS: Record<Locale, RegExp> = {
    en: /validated on Lichess/i,
    es: /valid(ad[oa]s?|a|an) en Lichess/i,
    fr: /valid[ée]e?s? sur Lichess/i,
    nl: /gevalideerd op Lichess|op Lichess (wordt )?gevalideerd/i,
  };
  // The sanctioned forms, stripped before the ban: the 'validated' phrasings, and the division setting's literal label
  // (chess.md: "set Online Chess to Lichess"), which names a menu value, not where play happens.
  const SANCTIONED: Record<Locale, RegExp> = {
    en: /validated on Lichess/gi,
    es: /valid(?:ad[oa]s?|a|an) en Lichess|Ajedrez en línea en Lichess/gi,
    fr: /valid[ée]e?s? sur Lichess|Échecs en ligne sur Lichess/gi,
    nl: /gevalideerde? op Lichess|op Lichess (?:wordt )?gevalideerd|Online schaken op Lichess/gi,
  };
  const PREPOSITION_LICHESS = /(?<![\p{L}])(?:on|at|en|sur|op)\s+Lichess/iu;
  /** Keys allowed to name Lichess with a preposition anyway. Empty on purpose: the account-linking strings read "link a Lichess
   *  account" / "cuenta de Lichess" / "compte Lichess" / "Lichess-account", and the meta title lists "Lichess" as a keyword,
   *  none of which has the preposition. Add a key here BY NAME, with its reason, only if a real mention trips the ban. */
  const ALLOWED_KEYS: string[] = [];

  /** Every `sport.chess.*` and chess nav string in one locale that still puts a preposition in front of Lichess. */
  function playedOnLichessFaults(l: Locale, d: Record<string, string>): { faults: string[]; checked: number } {
    const faults: string[] = [];
    let checked = 0;
    for (const k of [...Object.keys(d).filter((x) => x.startsWith("sport.chess.")), ...NAV_KEYS]) {
      if (!(k in d) || ALLOWED_KEYS.includes(k)) continue;
      checked++;
      if (PREPOSITION_LICHESS.test(d[k]!.replace(SANCTIONED[l], " "))) faults.push(`${l} ${k}: ${d[k]}`);
    }
    return { faults, checked };
  }

  it("no chess string, in any locale, puts a game or its play on Lichess (counted)", () => {
    let checked = 0;
    const faults: string[] = [];
    for (const l of LOCALES) {
      const r = playedOnLichessFaults(l, dict[l]);
      checked += r.checked;
      faults.push(...r.faults);
    }
    expect(faults.length, `${faults.length} strings still say on/at/en/sur/op Lichess: ${faults.map((f) => f.split(": ")[0]).join(", ")}`).toBe(0);
    counted("strings scanned for preposition + Lichess", checked);
  });

  it("the headline strings, the demo's two Lichess lines and the Online section say validated on Lichess in every locale (the positive pair; counted)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      for (const k of ["sport.chess.lede", "sport.chess.meta.description", "nav.desc.sport.chess", "sport.chess.online.title", "sport.chess.online.lede", "sport.chess.online.4.p", "sport.chess.faq.1.a", "sport.chess.ticket.stubBottom", "sport.chess.demo.validatedChip", "sport.chess.demo.validatedLine"]) {
        expect(dict[l][k], `${l} ${k}`).toMatch(VALIDATED_ON_LICHESS[l]);
        checked++;
      }
    }
    counted("validated-on-Lichess strings", checked);
  });
});

describe("chess sport page copy: the demo says where the game is played", () => {
  // The demo's second beat is the game played on Seazn's board, and its third the same moves validated on Lichess. The chip of
  // the second names Seazn in every locale; the demo's note under the third is an illustration, not a claim of a live call.
  it("the 'played' chip names Seazn's board, and the headline names no Lichess (counted)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      expect(dict[l]["sport.chess.demo.played"], `${l} demo.played`).toMatch(/Seazn/);
      expect(dict[l]["sport.chess.demo.title"], `${l} demo.title`).not.toMatch(/Lichess/);
      checked += 2;
    }
    counted("demo played-chip and title checks", checked);
  });
});

describe("chess sport page copy: the tie-break orders are the engine's (Swiss is not the league order)", () => {
  // The engine declares two orders for chess: Swiss opens on the Buchholz family, a league is FIDE's round-robin order
  // (direct encounter first, no Buchholz). The page names a format with every order it lists. Expected orders come from
  // `defaultTiebreakers(kind)`, and the words from the product's own labels (`div.detail.tiebreak.rule.<rung>` in ui.json,
  // per locale), so a change to either moves this test with it.
  const chess = builtinModules.find((m) => m.key === "boardgame");
  if (!chess) throw new Error("the engine's boardgame module (chess) is not in builtinModules");
  const cfg = chess.configSchema.parse({});
  const swiss = chess.defaultTiebreakers("swiss", cfg) as string[];
  const league = chess.defaultTiebreakers("league", cfg) as string[];
  const ui = Object.fromEntries(
    LOCALES.map((l) => [l, JSON.parse(readFileSync(`${ROOT}${l}/ui.json`, "utf8")) as Record<string, string>]),
  ) as Record<Locale, Record<string, string>>;
  /** The product's label for a rung, in one locale. */
  const label = (l: Locale, rung: string): string => {
    const v = ui[l][`div.detail.tiebreak.rule.${rung}`];
    if (typeof v !== "string") throw new Error(`no ${l} label for tie-break rung "${rung}"`);
    return v;
  };
  // The primary key ("points") opens every order and is the standings score, not a tie-break: it is left out of the matching.
  const rungsAfterPrimary = (order: string[]) => order.slice(1);
  const WORD: Record<Locale, { swiss: RegExp; league: RegExp }> = {
    en: { swiss: /swiss/i, league: /league/i },
    es: { swiss: /suiz[oa]s?/i, league: /\bliga\b/i },
    fr: { swiss: /suisse/i, league: /\bligue\b/i },
    nl: { swiss: /zwitsers/i, league: /competitie/i },
  };
  const escapeRe = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  /** The rungs a sentence names, in the order it names them ("Buchholz Cut-1" is matched before "Buchholz"). */
  function rungsNamed(l: Locale, sentence: string): string[] {
    const all = [...new Set([...swiss, ...league])].slice().filter((r) => r !== swiss[0]);
    const byLabelLength = all.map((r) => ({ r, text: label(l, r) })).sort((a, b) => b.text.length - a.text.length);
    const re = new RegExp(byLabelLength.map((x) => escapeRe(x.text)).join("|"), "gi");
    const lowerToRung = new Map(byLabelLength.map((x) => [x.text.toLowerCase(), x.r]));
    return [...sentence.matchAll(re)].map((m) => lowerToRung.get(m[0].toLowerCase())!).filter((r, i, a) => a.indexOf(r) === i);
  }
  const increasing = (named: string[], order: string[]) => named.map((r) => order.indexOf(r)).every((ix, i, a) => ix >= 0 && (i === 0 || a[i - 1]! < ix));
  const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+/);

  it("premise: the engine's Swiss and league orders differ, Swiss opens on Buchholz Cut-1 and has Buchholz that a league lacks", () => {
    expect(swiss[0], "both orders open on the primary").toBe(league[0]);
    expect(swiss, "Swiss and league are different orders").not.toEqual(league);
    const buchholz = swiss.filter((r) => r.startsWith("buchholz"));
    expect(buchholz.length, "the Swiss order has a Buchholz family").toBeGreaterThan(0);
    for (const r of buchholz) expect(league, `a league has no ${r}`).not.toContain(r);
    counted("engine rungs", swiss.length + league.length);
  });

  it("every sentence that lists tie-breaks names its format, and lists them in that format's engine order (counted)", () => {
    let sentencesWithRungs = 0;
    for (const l of LOCALES) {
      for (const k of ["sport.chess.ticket.body", "sport.chess.faq.5.a"]) {
        for (const sentence of sentencesOf(dict[l][k]!)) {
          const named = rungsNamed(l, sentence);
          if (named.length < 2) continue;
          sentencesWithRungs++;
          const isSwiss = WORD[l].swiss.test(sentence);
          const isLeague = WORD[l].league.test(sentence);
          expect(isSwiss !== isLeague, `${l} ${k}: "${sentence}" lists tie-breaks and must name exactly one format`).toBe(true);
          const order = isSwiss ? swiss : league;
          expect(increasing(named, order), `${l} ${k}: "${sentence}" lists ${named.join(", ")}, the ${isSwiss ? "Swiss" : "league"} order is ${rungsAfterPrimary(order).join(", ")}`).toBe(true);
        }
      }
    }
    counted("sentences listing tie-breaks", sentencesWithRungs);
  });

  it("FAQ 5 gives the whole Swiss order and the whole league order, in every locale (the positive pair; counted)", () => {
    let checked = 0;
    for (const l of LOCALES) {
      const sentences = sentencesOf(dict[l]["sport.chess.faq.5.a"]!);
      for (const [name, order, word] of [["Swiss", swiss, WORD[l].swiss], ["league", league, WORD[l].league]] as const) {
        const hit = sentences.find((x) => word.test(x) && rungsNamed(l, x).length >= 2);
        expect(hit, `${l}: no FAQ 5 sentence lists the ${name} order`).toBeDefined();
        expect(rungsNamed(l, hit!), `${l}: FAQ 5's ${name} sentence`).toEqual(rungsAfterPrimary(order));
        checked++;
      }
    }
    counted("FAQ 5 orders", checked);
  });
});

describe("chess sport page copy: the page's anti-goals (spec §2)", () => {
  it("no chess string, in any locale, names the 256 cap, a price, or the old arbiter page (counted)", () => {
    const BANNED = /256|[$£€]\s?\d|arbiter|\/arbiter/i;
    let checked = 0;
    for (const l of LOCALES) {
      for (const k of [...Object.keys(dict[l]).filter((x) => x.startsWith("sport.chess.")), ...NAV_KEYS]) {
        expect(dict[l][k], `${l} ${k}`).not.toMatch(BANNED);
        checked++;
      }
    }
    counted("strings scanned for cap, price, arbiter", checked);
  });

  it("the Online Chess section and the first three FAQs make no league, group or ladder claim (English; counted)", () => {
    // Online Chess runs Swiss and knockout only (chess.md, "Swiss and knockout only"). The words may appear in FAQ 5, which
    // says those formats are over-the-board only.
    const online = Object.keys(dict.en).filter((k) => /^sport\.chess\.(online\.|faq\.[123]\.)/.test(k));
    let checked = 0;
    for (const k of online) {
      expect(dict.en[k], k).not.toMatch(/league|ladder|groups?/i);
      checked++;
    }
    counted("online section and FAQ 1-3 strings", checked);
  });

  it("every locale's Online section and FAQ 1-3 also keep clear of the same claims in its own words (counted)", () => {
    // Whole words only: "obligatoria" contains "liga", which is not a league claim.
    const word = (alternatives: string) => new RegExp(`(?<![\\p{L}])(?:${alternatives})(?![\\p{L}])`, "iu");
    const OWN: Record<Exclude<Locale, "en">, RegExp> = {
      es: word("liga|escalera|grupos?"),
      fr: word("ligue|championnat|échelle|poules?|groupes?"),
      nl: word("competitie|ladder|poules?|groepen|groep"),
    };
    let checked = 0;
    for (const l of ["es", "fr", "nl"] as const) {
      for (const k of Object.keys(dict[l]).filter((x) => /^sport\.chess\.(online\.|faq\.[123]\.)/.test(x))) {
        expect(dict[l][k], `${l} ${k}`).not.toMatch(OWN[l]);
        checked++;
      }
    }
    counted("translated online-section strings", checked);
  });
});
