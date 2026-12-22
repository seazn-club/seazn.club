// Final places (Option A, owner 2026-12-02): what the card SAYS. The places come from the ONE reader (`finalPlacesOf`) fed REAL played
// brackets (server/engine-db/__tests__/helpers/final-places-rig.ts), the words from the real dictionaries; the expected place of every
// entrant comes from the rulebook oracles (`placesRB6`, `bracketProgression.ranks`) via the rig, and the expected chip WORDS from an
// independent English ordinal rule written here - never from the code under test. Node env: read off the markup.
//
// Anti-vacuity: every sweep reports how many brackets, chips and names it checked, and zero is a failure.
import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { FinalPlacesCard } from "../final-places-card";
import { consoleFinalPlacesCopy, finalPlacesView, publicFinalPlacesCopy, type FinalPlacesView } from "@/lib/final-places-view";
import { finalPlacesOf, withoutExits, type FinalPlacesRead } from "@/server/engine-db/competition/final-places";
import { getDictionary } from "@/lib/i18n";
import { msg } from "@/lib/messages";
import { msgFor } from "@/lib/messages-i18n";
import type { Dict } from "@/lib/i18n-constants";
import { decisionsToEnd, doubleElim, idsOf, knockout, placesDoubleElim, placesKnockout, playRows, stageOf, type PlayOpts } from "@/server/engine-db/__tests__/helpers/final-places-rig";
import type { BracketFixture } from "@seazn/engine/competition";

let en: Dict;
beforeAll(async () => {
  en = await getDictionary("en", "public");
});

const seedOf = (id: string): number => Number(id.slice(1));
const CHALK: PlayOpts["choose"] = (h, a) => (seedOf(a) < seedOf(h) ? "away" : "home");
const UPSET: PlayOpts["choose"] = (h, a) => (seedOf(a) > seedOf(h) ? "away" : "home");
const MIXED: PlayOpts["choose"] = (h, a, d) => ((d * 7 + seedOf(h) + seedOf(a)) % 3 === 0 ? "away" : (d + seedOf(h)) % 2 === 0 ? "home" : seedOf(a) < seedOf(h) ? "away" : "home");

/** The English ordinal, written independently of `table.ordinal.*`. */
const ord = (n: number): string => {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${suffix}`;
};
const nameOf = (id: string): string => `Player ${id}`;

const readOf = (kind: "knockout" | "double_elim", n: number, rows: readonly BracketFixture[]): FinalPlacesRead => {
  const r = finalPlacesOf(stageOf(kind, n), rows);
  if (r === null) throw new Error("rig: null read");
  return r;
};
const html = (view: FinalPlacesView | null): string => (view === null ? "" : renderToStaticMarkup(createElement(FinalPlacesCard, { view })));

/** The text React escaped into the markup, back to what a reader sees. */
const decode = (s: string): string => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

interface Parsed {
  chip: string;
  rank: number;
  shared: boolean;
  names: string[];
  subs: string[];
}
/** The card's groups, read off the markup. */
function parse(markup: string): Parsed[] {
  return markup
    .split('data-testid="final-places-group"')
    .slice(1)
    .map((block) => ({
      rank: Number(/data-rank="(\d+)"/.exec(block)![1]),
      shared: /data-shared="(true|false)"/.exec(block)![1] === "true",
      chip: decode(/data-testid="final-places-chip"[^>]*>([^<]*)</.exec(block)![1]!),
      names: [...block.matchAll(/data-testid="final-places-name"[^>]*>([^<]*)</g)].map((m) => decode(m[1]!)),
      subs: [...block.matchAll(/data-testid="final-places-sub"[^>]*>([^<]*)</g)].map((m) => decode(m[1]!)),
    }));
}

/** The rulebook's groups from a place oracle (entrant -> rank): ascending rank, names in seed order, shared where more than one holds it. */
function expectedGroups(places: ReadonlyMap<string, number>, cut?: number): { rank: number; shared: boolean; names: string[] }[] {
  const byRank = new Map<number, string[]>();
  for (const [id, rank] of places) if (cut === undefined || rank <= cut) byRank.set(rank, [...(byRank.get(rank) ?? []), id]);
  return [...byRank.keys()]
    .sort((a, b) => a - b)
    .map((rank) => ({ rank, shared: byRank.get(rank)!.length > 1, names: byRank.get(rank)!.sort((a, b) => seedOf(a) - seedOf(b)).map(nameOf) }));
}

describe("the card says the rulebook's places in the reader's words (public, English)", () => {
  it("a double elimination, n = 2..16 x reset on/off x 3 styles: one chip per place - '5th, shared' where the rulebook shares - over the right names", () => {
    const publicCopy = publicFinalPlacesCopy(en, "en");
    let brackets = 0;
    let chips = 0;
    let names = 0;
    let sharedChips = 0;
    for (let n = 2; n <= 16; n++) {
      for (const reset of [true, false]) {
        for (const choose of [CHALK, UPSET, MIXED]) {
          const { rows } = playRows(doubleElim(n, reset), { choose });
          const view = finalPlacesView(withoutExits(readOf("double_elim", n, rows)), nameOf, publicCopy);
          const markup = html(view);
          const got = parse(markup);
          const want = expectedGroups(placesDoubleElim(rows, idsOf(n)));
          expect(got.map((g) => g.chip), `n=${n} reset=${reset}`).toEqual(want.map((g) => (g.shared ? `${ord(g.rank)}, shared` : ord(g.rank))));
          expect(got.map((g) => g.names), `n=${n} reset=${reset}`).toEqual(want.map((g) => g.names));
          // The staff line is a console fact: it must not exist in a public card, whatever the data.
          expect(markup, `n=${n}`).not.toContain("final-places-sub");
          brackets++;
          chips += got.length;
          names += got.reduce((s, g) => s + g.names.length, 0);
          sharedChips += got.filter((g) => g.shared).length;
        }
      }
    }
    expect(brackets, "brackets checked").toBe(15 * 2 * 3);
    expect(chips, "chips checked").toBeGreaterThan(brackets * 2);
    expect(names, "names checked").toBeGreaterThanOrEqual(15 * 2 * 3 * 2);
    expect(sharedChips, "shared chips checked: the sweep reaches the wording it exists for").toBeGreaterThan(100);
  });

  it("a single knockout, n = 3..16 with and without a play-off: 1st, 2nd and 3rd(-4th) only - nothing below the semi-finals is printed", () => {
    let brackets = 0;
    let withShared3rd = 0;
    for (let n = 3; n <= 16; n++) {
      for (const playOff of [true, false]) {
        if (playOff && n < 4) continue; // a third-place match needs two real semi-finals; n = 3 has one
        const { rows } = playRows(knockout(n, playOff), { choose: CHALK });
        const markup = html(finalPlacesView(withoutExits(readOf("knockout", n, rows)), nameOf, publicFinalPlacesCopy(en, "en")));
        const got = parse(markup);
        const want = expectedGroups(placesKnockout(rows), 4);
        expect(got.map((g) => g.chip), `n=${n} playOff=${playOff}`).toEqual(want.map((g) => (g.shared ? `${ord(g.rank)}, shared` : ord(g.rank))));
        expect(got.map((g) => g.names), `n=${n} playOff=${playOff}`).toEqual(want.map((g) => g.names));
        expect(Math.max(...got.map((g) => g.rank)), `n=${n}`).toBeLessThanOrEqual(4);
        if (got.some((g) => g.rank === 3 && g.shared)) withShared3rd++;
        brackets++;
      }
    }
    expect(brackets, "brackets checked").toBe(14 * 2 - 1);
    expect(withShared3rd, "the shared 3rd is exercised").toBeGreaterThan(5);
  });

  it("a bracket with no final place has no card at all: the empty case is absence, not an empty frame", () => {
    const { rows } = playRows(doubleElim(8, true), { stopAfter: 3 });
    const view = finalPlacesView(readOf("double_elim", 8, rows), nameOf, publicFinalPlacesCopy(en, "en"));
    expect(view).toBeNull();
    expect(html(view)).toBe("");
  });
});

describe("the notes and the vacant title", () => {
  it("knockout: no play-off -> the shared-3rd note; with a play-off -> the plain note; both name the semi-finals boundary", () => {
    const copy = publicFinalPlacesCopy(en, "en");
    const shared = finalPlacesView(readOf("knockout", 8, playRows(knockout(8, false), { choose: CHALK }).rows), nameOf, copy)!;
    const playOff = finalPlacesView(readOf("knockout", 8, playRows(knockout(8, true), { choose: CHALK }).rows), nameOf, copy)!;
    // Owner ruling 2026-12-02: the card lists nothing below the semi-finals, so the note says so (it never promises an order it does not show).
    expect(shared.note).toBe("This stage has no third-place match, so the two semi-final losers share 3rd. Places below the semi-finals aren't decided by a match, so they aren't listed here.");
    expect(playOff.note).toBe("Places below the semi-finals aren't decided by a match, so they aren't listed here.");
    expect(html(shared)).toContain('data-testid="final-places-note"');
  });

  it("a two-entrant knockout is the final alone: 1st and 2nd, and NO note (there are no semi-finals to explain)", () => {
    const { rows } = playRows(knockout(2, false), { choose: CHALK });
    const view = finalPlacesView(readOf("knockout", 2, rows), nameOf, publicFinalPlacesCopy(en, "en"))!;
    expect(parse(html(view)).map((g) => [g.chip, g.names.length])).toEqual([
      ["1st", 1],
      ["2nd", 1],
    ]);
    expect(view.note).toBeNull();
    expect(html(view)).not.toContain('data-testid="final-places-note"');
    // The other side of the same guard: three entrants have a semi-final, so the note IS there.
    const three = finalPlacesView(readOf("knockout", 3, playRows(knockout(3, false), { choose: CHALK }).rows), nameOf, publicFinalPlacesCopy(en, "en"))!;
    expect(three.note).not.toBeNull();
  });

  it("double elimination: the same-round note", () => {
    const view = finalPlacesView(readOf("double_elim", 8, playRows(doubleElim(8, true), { choose: CHALK }).rows), nameOf, publicFinalPlacesCopy(en, "en"))!;
    expect(view.note).toBe("Entrants who went out in the same round share a place, and the next place is skipped.");
  });

  it("a vacant title (RB6-R8): a dashed 'Title vacant' cell with the product's own reason, both finalists '2nd, shared', no 1st chip", () => {
    const gen = doubleElim(8, true);
    const { rows } = playRows(gen, { choose: CHALK, doubleWalkover: new Set(["gf"]) });
    const view = finalPlacesView(withoutExits(readOf("double_elim", 8, rows)), nameOf, publicFinalPlacesCopy(en, "en"))!;
    const markup = html(view);
    const got = parse(markup);
    expect(view.vacant).toEqual({ label: "Title vacant", reason: "Both finalists withdrew" });
    expect(markup).toContain('data-testid="final-places-vacant"');
    expect(markup).toContain("Title vacant");
    expect(markup).toContain("Both finalists withdrew");
    expect(got.some((g) => g.rank === 1), "nobody holds 1st").toBe(false);
    const want = expectedGroups(placesDoubleElim(rows, idsOf(8)));
    expect(got.map((g) => g.chip)).toEqual(want.map((g) => (g.shared ? `${ord(g.rank)}, shared` : ord(g.rank))));
    expect(got[0]!.chip).toBe("2nd, shared");
    expect(got[0]!.names).toHaveLength(2);
    expect(view.note).toBe("Both finalists withdrew before the final, so nobody holds 1st. They share 2nd.");
  });
});

describe("the console's staff line", () => {
  const consoleCopy = consoleFinalPlacesCopy(msg, "en");

  it("double elimination n = 8 (chalk, reset not needed): every holder says where they went out; the public card of the same read says none", () => {
    const { rows } = playRows(doubleElim(8, true), { choose: CHALK });
    const read = readOf("double_elim", 8, rows);
    const staff = parse(html(finalPlacesView(read, nameOf, consoleCopy)));
    const subsByRank = new Map(staff.map((g) => [g.rank, g.subs]));
    // The n = 8 losers' bracket has four rounds, the last of them the losers' final: seen once in the engine's own round-role naming.
    expect(subsByRank.get(1)).toEqual(["Won the grand final"]);
    expect(subsByRank.get(2)).toEqual(["Lost the grand final"]);
    expect(subsByRank.get(3)).toEqual(["Out in losers' final"]);
    expect(subsByRank.get(4)).toEqual(["Out in losers' round 3"]);
    expect(subsByRank.get(5)).toEqual(["Out in losers' round 2", "Out in losers' round 2"]);
    expect(subsByRank.get(7)).toEqual(["Out in losers' round 1", "Out in losers' round 1"]);
    expect(staff.reduce((s, g) => s + g.subs.length, 0), "a line per placed entrant").toBe(8);
    const publicMarkup = html(finalPlacesView(withoutExits(read), nameOf, publicFinalPlacesCopy(en, "en")));
    expect(publicMarkup).not.toContain("final-places-sub");
    expect(publicMarkup).not.toMatch(/Out in|Won the|Lost the/);
  });

  it("P2 #347, double elimination n = 8: a withdrawn player reads 'Withdrew', and 2nd after a played reset reads 'Lost the grand final reset'", () => {
    // Withdrawn in winners' round 2 (they had won round 1): the line used to read "Out in losers' round 2", a round they never played.
    const gen = doubleElim(8, true);
    const line = playRows(gen, { choose: CHALK }).rows.find((x) => x.bracket === "WB" && x.round === 1)!;
    const withdrawn = playRows(gen, { choose: CHALK, withdraw: new Map([[line.id, line.away!]]) }).rows;
    const staff = parse(html(finalPlacesView(readOf("double_elim", 8, withdrawn), nameOf, consoleCopy)));
    const subs = staff.flatMap((g) => g.subs);
    expect(subs.filter((s) => s === "Withdrew"), "one withdrawn player, one 'Withdrew'").toHaveLength(1);

    // The losers' champion wins the first grand final (with the reset void, the grand final is chalk's last decision); the reset is then
    // played and the winners' champion takes it.
    const gfDecision = decisionsToEnd(gen, { choose: CHALK }) - 1;
    const lbWinsFirst: PlayOpts["choose"] = (h, a, d) => (d === gfDecision ? "away" : CHALK(h, a, d));
    const played = playRows(gen, { choose: lbWinsFirst }).rows;
    const reset = played.find((x) => x.conditional === true)!;
    expect(reset.status, "premise: the reset was played").toBe("decided");
    const reads = new Map(parse(html(finalPlacesView(readOf("double_elim", 8, played), nameOf, consoleCopy))).map((g) => [g.rank, g.subs]));
    expect(reads.get(2)).toEqual(["Lost the grand final reset"]);
    expect(reads.get(1)).toEqual(["Won the grand final"]);
  });

  it("a public COPY never builds the staff line even from a read that still carries exits (the second door)", () => {
    const { rows } = playRows(doubleElim(8, true), { choose: CHALK });
    const withExits = readOf("double_elim", 8, rows);
    expect(withExits.groups.flatMap((g) => g.holders).every((h) => h.exit !== null), "premise: the read carries exits").toBe(true);
    expect(html(finalPlacesView(withExits, nameOf, publicFinalPlacesCopy(en, "en")))).not.toContain("final-places-sub");
  });

  it("single knockout n = 8: the final, the play-off and the rounds it went out in", () => {
    const { rows } = playRows(knockout(8, true), { choose: CHALK });
    const staff = parse(html(finalPlacesView(readOf("knockout", 8, rows), nameOf, consoleCopy)));
    const subs = new Map(staff.map((g) => [g.rank, g.subs]));
    expect(subs.get(1)).toEqual(["Won the final"]);
    expect(subs.get(2)).toEqual(["Lost the final"]);
    expect(subs.get(3)).toEqual(["Won the third-place match"]);
    expect(subs.get(4)).toEqual(["Lost the third-place match"]);
    const noPlayOff = parse(html(finalPlacesView(readOf("knockout", 8, playRows(knockout(8, false), { choose: CHALK }).rows), nameOf, consoleCopy)));
    expect(noPlayOff.find((g) => g.rank === 3)!.subs).toEqual(["Out in semi-finals", "Out in semi-finals"]);
  });
});

describe("a Plate's card is titled 'Plate places' (owner ruling 2026-12-02); every other stage keeps 'Final places'", () => {
  it("public and console, English: the Plate read -> 'Plate places' (title, aria-label and heading); a main stage -> 'Final places'; the places are the same either way", () => {
    const { rows } = playRows(knockout(8, true), { choose: CHALK });
    const read = readOf("knockout", 8, rows);
    const plate = { ...read, plate: true };
    const copies = [publicFinalPlacesCopy(en, "en"), consoleFinalPlacesCopy(msg, "en")];
    expect(copies.length).toBe(2);
    for (const copy of copies) {
      const main = finalPlacesView(read, nameOf, copy)!;
      const plated = finalPlacesView(plate, nameOf, copy)!;
      expect(main.title).toBe("Final places");
      expect(plated.title).toBe("Plate places");
      const markup = html(plated);
      expect(markup, "the heading and the region's accessible name both carry it").toContain(">Plate places</h4>");
      expect(markup).toContain('aria-label="Plate places"');
      expect(markup).not.toContain("Final places");
      expect(parse(markup).map((g) => g.chip), "only the title differs").toEqual(parse(html(main)).map((g) => g.chip));
    }
  });
});

describe("the words in every locale", () => {
  it("the shared chip, the title and the count come from each locale's own dictionary", async () => {
    const { rows } = playRows(doubleElim(8, true), { choose: CHALK });
    const read = withoutExits(readOf("double_elim", 8, rows));
    const want: Record<string, { first: string; shared: string; title: string; plateTitle: string }> = {
      fr: { first: "1er", shared: "5e, ex æquo", title: "Classement final", plateTitle: "Classement du Plate" },
      es: { first: "1.º", shared: "5.º, compartido", title: "Clasificación final", plateTitle: "Clasificación del Plate" },
      nl: { first: "1e", shared: "5e, gedeeld", title: "Eindplaatsen", plateTitle: "Plate-eindplaatsen" },
    };
    for (const [locale, w] of Object.entries(want)) {
      const view = finalPlacesView(read, nameOf, publicFinalPlacesCopy(await getDictionary(locale as "fr", "public"), locale))!;
      const chips = parse(html(view)).map((g) => g.chip);
      expect(chips[0], locale).toBe(w.first);
      expect(chips, locale).toContain(w.shared);
      expect(view.title, locale).toBe(w.title);
      const plated = finalPlacesView({ ...read, plate: true }, nameOf, publicFinalPlacesCopy(await getDictionary(locale as "fr", "public"), locale))!;
      expect(plated.title, `${locale}: the Plate's title`).toBe(w.plateTitle);
      expect(chips.every((c) => !/shared/.test(c)), `${locale}: no English word left`).toBe(true);
    }
    // The console copy, in a locale: the staff line is the locale's too.
    const fr = consoleFinalPlacesCopy((k, v) => msgFor("fr", k, v), "fr");
    const staff = parse(html(finalPlacesView(readOf("double_elim", 8, rows), nameOf, fr)));
    expect(staff[0]!.subs).toEqual(["A gagné la grande finale"]);
    expect(staff[staff.length - 1]!.subs[0]).toMatch(/^Éliminé en ronde des perdants 1$/);
  });
});

describe("a 43-character name never widens the card", () => {
  it("every box from the card to the name carries min-w-0, the name truncates with its full text on title, and the staff line wraps", () => {
    const longName = (id: string): string => `${id.toUpperCase()}-${"Wolfeschlegelsteinhausenbergerdorff".padEnd(40, "x")}`.slice(0, 43);
    const { rows } = playRows(doubleElim(8, true), { choose: CHALK });
    const markup = html(finalPlacesView(readOf("double_elim", 8, rows), longName, consoleFinalPlacesCopy(msg, "en")));
    expect(longName("e1")).toHaveLength(43);
    const classOf = (testid: string): string[] => [...markup.matchAll(new RegExp(`data-testid="${testid}"[^>]*?class="([^"]*)"`, "g"))].map((m) => m[1]!);
    for (const testid of ["final-places", "final-places-group", "final-places-holder", "final-places-name", "final-places-sub"]) {
      const classes = classOf(testid);
      expect(classes.length, `${testid} rendered`).toBeGreaterThan(0);
      for (const c of classes) expect(c, testid).toMatch(/(^|\s)min-w-0(\s|$)/);
    }
    for (const c of classOf("final-places-name")) expect(c, "a name truncates").toMatch(/(^|\s)truncate(\s|$)/);
    // The staff line is a short sentence, not a name: it WRAPS (never ellipsised - "Out in semi-fina..." at 320px, review round 2), and an unbreakable
    // word in another locale still breaks rather than widening the card.
    const subClasses = classOf("final-places-sub");
    expect(subClasses.length, "staff lines rendered").toBeGreaterThan(0);
    for (const c of subClasses) {
      expect(c, "a staff line does not truncate").not.toMatch(/(^|\s)(truncate|text-ellipsis|whitespace-nowrap)(\s|$)/);
      expect(c, "a staff line wraps, breaking a long word").toMatch(/(^|\s)break-words(\s|$)/);
    }
    // The lists between the group and its holders are the unmarked boxes: every <ul>/<ol> of the card has it too.
    const lists = [...markup.matchAll(/<(ul|ol) class="([^"]*)"/g)].map((m) => m[2]!);
    expect(lists.length).toBeGreaterThanOrEqual(2);
    for (const c of lists) expect(c).toMatch(/(^|\s)min-w-0(\s|$)/);
    expect(markup).toContain(`title="${longName("e1")}"`);
  });

  it("the card is the container its own width queries read (a viewport or console rail never decides its columns)", () => {
    const { rows } = playRows(doubleElim(8, true), { choose: CHALK });
    const markup = html(finalPlacesView(readOf("double_elim", 8, rows), nameOf, publicFinalPlacesCopy(en, "en")));
    const root = /<section[^>]*?class="([^"]*)"/.exec(markup)![1]!;
    expect(root).toMatch(/(^|\s)@container(\s|$)/);
    // Every `@min-[..]:` class in the markup is answered by that one container: no other element declares one.
    expect([...markup.matchAll(/class="([^"]*)"/g)].filter((m) => /(^|\s)@container(\s|$)/.test(m[1]!))).toHaveLength(1);
    expect(markup.match(/@min-\[601px\]:/g)?.length ?? 0, "the wide layout is declared").toBeGreaterThan(0);
  });
});
