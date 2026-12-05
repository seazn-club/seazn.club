// Groups 1-2 G5b fix round (review I-1, I-3) - WHO the set design's break card and match tag NAME: every side kind (a team, a person, a
// pair, a masked person, a masked pair, a name whose first letter is outside the BMP) through the card's two sides, the tag's line and
// a timeout's calling side, in all four sports; and the R36 doubles serving side. The expected NAMES are R37's own words (a team in full, a
// person initial + surname, a pair each partner joined as it arrived, a masked name whole), written out below; each row also holds
// `sideName`'s answer to them, so a raw `side.name` in the card or the tag cannot pass: every row that is not a team or a masked name
// names a side whose raw name differs from what air shows. The calling side of a timeout is the LEDGER's own `by` (the rig wrote it).
// Counted: every sweep reports how many it checked and zero is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OverlaySideInput } from "@/lib/overlay-model";
import { sideName } from "../../shared/names";
import { SetBreakCard } from "../break-card";
import { matchTagPartsOf, SetMatchTag } from "../match-tag";
import type { OverlayFrame } from "../../types";
import { breakCardsOf, cardFrame, loadedSetWalks, onAirBreakCard, setWalks } from "./_set-card-frames";
import { AWAY, HOME, SET_SPORTS, engineOf, msgOf, points, setFrame, startedLedger, winSet, withMoment } from "./_set-frames";

const unescape = (t: string): string => t.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(SetBreakCard, { frame }));
/** The text of the element carrying `data-testid="id"` (a Fit span: no child elements). */
const textOf = (html: string, id: string): string | null => {
  const m = new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html);
  return m === null ? null : unescape(m[1]!);
};

const side = (id: string, name: string, kind: OverlaySideInput["kind"], masked = false): OverlaySideInput => ({ id, name, kind, masked });

interface NameRow {
  what: string;
  sides: [OverlaySideInput, OverlaySideInput];
  /** R37's answer for each side, as the ruling words it. */
  shown: [string, string];
}
const ROWS: readonly NameRow[] = [
  { what: "persons: initial + surname", sides: [side(HOME, "Nadira Okonkwo", "person"), side(AWAY, "Elin Marsh", "person")], shown: ["N. Okonkwo", "E. Marsh"] },
  {
    what: "pairs: each partner, joined as it arrived (a slash, an ampersand)",
    sides: [side(HOME, "Nadira Okonkwo / Tom Ashdown", "pair"), side(AWAY, "Elin Marsh & Rory Penn", "pair")],
    shown: ["N. Okonkwo / T. Ashdown", "E. Marsh & R. Penn"],
  },
  { what: "masked persons: whole, never re-initialled", sides: [side(HOME, "Kit M.", "person", true), side(AWAY, "Lee P.", "person", true)], shown: ["Kit M.", "Lee P."] },
  { what: "a masked pair: whole", sides: [side(HOME, "Kit M. & Lee P.", "pair", true), side(AWAY, "Ari S. / Dev R.", "pair", true)], shown: ["Kit M. & Lee P.", "Ari S. / Dev R."] },
  {
    what: "letterless: a first name outside the BMP is cut by code point, a one-word name is left whole",
    sides: [side(HOME, "\u{20BB7}田 太郎", "person"), side(AWAY, "Madonna", "person")],
    shown: ["\u{20BB7}. 太郎", "Madonna"],
  },
  { what: "a team in full beside a person", sides: [side(HOME, "Harbour Hawks", "team"), side(AWAY, "Elin Marsh", "person")], shown: ["Harbour Hawks", "E. Marsh"] },
];

describe("the card and the tag name each side as R37 words it (every side kind; every sport; counted)", () => {
  it("premise: R37's words are what sideName answers, and every initialled row differs from the raw name (a raw `side.name` cannot pass)", () => {
    let differing = 0;
    for (const row of ROWS) {
      expect([sideName(row.sides[0]), sideName(row.sides[1])], row.what).toEqual(row.shown);
      row.sides.forEach((s, i) => {
        if (s.name !== row.shown[i]) differing++;
      });
    }
    expect(differing, "sides whose air name differs from the raw one").toBeGreaterThanOrEqual(6);
  });

  it("the break card draws sideName for both sides, in every sport and every row", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const walk = setWalks().find((w) => w.sport === sport)!;
      for (const row of ROWS) {
        const html = draw(cardFrame(walk, { sides: row.sides }));
        expect(textOf(html, "ovl-break-side-0"), `${sport}: ${row.what}: home`).toBe(row.shown[0]);
        expect(textOf(html, "ovl-break-side-1"), `${sport}: ${row.what}: away`).toBe(row.shown[1]);
        checked++;
      }
    }
    expect(checked).toBe(SET_SPORTS.length * ROWS.length);
  });

  it("the match tag draws sideName for both sides, upper-cased, in every sport and every row (the line the Fit draws, too)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      points(rig, "HA");
      for (const row of ROWS) {
        const frame = { ...setFrame(rig, { sides: row.sides }), matchTag: { text: "", visible: true } };
        const vs = msgOf("en")("overlay.vs");
        const line = `${row.shown[0].toUpperCase()} ${vs} ${row.shown[1].toUpperCase()}`;
        expect(matchTagPartsOf(frame).sides, `${sport}: ${row.what}`).toBe(line);
        expect(textOf(renderToStaticMarkup(createElement(SetMatchTag, { frame })), "ovl-match-tag-text"), `${sport}: ${row.what}: drawn`).toBe(line);
        checked++;
      }
    }
    expect(checked).toBe(SET_SPORTS.length * ROWS.length);
  });
});

describe("R36 - a doubles side serves as the SIDE: the change-of-ends card names the pair, never one partner", () => {
  it("the tennis card's SERVING cell is the engine's server side named by sideName, with both partners, whichever side the pair stands on (counted)", () => {
    const walk = setWalks().find((w) => w.sport === "tennis" && w.kind === "changeover")!;
    const server = engineOf(walk.rig).detail.serving;
    expect(server, "premise: the engine knows the server after three games").toBeDefined();
    const pair = side(HOME, "Nadira Okonkwo / Tom Ashdown", "pair");
    const other = side(AWAY, "Elin Marsh & Rory Penn", "pair");
    let checked = 0;
    for (const sides of [[pair, other], [other, pair]] as const) {
      const html = draw(cardFrame(walk, { sides: [{ ...sides[0], id: HOME }, { ...sides[1], id: AWAY }] }));
      const served = sides[server === "home" ? 0 : 1];
      const shown = textOf(html, "ovl-break-serving");
      expect(shown, "the serving side by sideName").toBe(sideName(served));
      expect(shown!.split(/\s*[/&]\s*/), "BOTH partners, never one").toHaveLength(2);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

/** The side a timeout's ledger event was written for, as an index: the LEDGER's `by`, never the card's reading of it. */
const callerOf = (rig: { events: readonly { type: string; payload?: unknown }[] }): 0 | 1 => {
  const last = rig.events.at(-1)!;
  expect(last.type.endsWith(".timeout"), "premise: the walk ends on a timeout").toBe(true);
  const by = (last.payload as { by: string }).by;
  return by === HOME ? 0 : 1;
};

describe("a timeout card names the side that CALLED it (the event's own `by`)", () => {
  it("every timeout walk, default and loaded, names the ledger's calling side - both sides are reached (counted)", () => {
    const walks = [...setWalks(), ...loadedSetWalks()].filter((w) => w.kind === "timeout");
    let checked = 0;
    const seen = new Set<number>();
    for (const w of walks) {
      const i = callerOf(w.rig);
      seen.add(i);
      const frame = cardFrame(w);
      const html = draw(frame);
      expect(textOf(html, "ovl-break-by-side"), `${w.name}: the calling side`).toBe(sideName(frame.model.sides[i]));
      expect(textOf(html, "ovl-break-by-side"), `${w.name}: not the other side`).not.toBe(sideName(frame.model.sides[i === 0 ? 1 : 0]));
      expect(html, `${w.name}: the dictionary's words round the name`).toContain("CALLED BY");
      checked++;
    }
    expect([...seen].sort(), "both the home and the away side called one").toEqual([0, 1]);
    expect(checked).toBe(4);
  });

  it("a SECOND timeout by the other side names the second caller, the first card keeps the first (the sequence, not one sample)", () => {
    const rig = startedLedger("volleyball");
    points(rig, "AHHA");
    rig.add("volleyball.timeout", { by: HOME });
    points(rig, "HA");
    rig.add("volleyball.timeout", { by: AWAY });
    const frame = setFrame(rig);
    const cards = breakCardsOf(frame).filter((m) => m.breakCard?.kind === "timeout");
    expect(cards, "premise: the window holds both timeouts' cards").toHaveLength(2);
    const names = cards.map((card) => textOf(draw(withMoment(frame, card)), "ovl-break-by-side"));
    expect(names).toEqual([sideName(frame.model.sides[0]), sideName(frame.model.sides[1])]);
  });

  it("person, pair and masked calling sides read as R37 words them, the volleyball and table tennis timeouts alike (counted)", () => {
    let checked = 0;
    for (const w of setWalks().filter((x) => x.kind === "timeout")) {
      const i = callerOf(w.rig);
      for (const row of ROWS) {
        const html = draw(cardFrame(w, { sides: row.sides }));
        expect(textOf(html, "ovl-break-by-side"), `${w.name}: ${row.what}`).toBe(row.shown[i]);
        checked++;
      }
    }
    expect(checked).toBe(2 * ROWS.length);
  });

  it("a TECHNICAL timeout is no side's call: the card still draws, naming nobody (no phantom)", () => {
    const rig = startedLedger("volleyball");
    points(rig, "AHHA");
    rig.add("volleyball.timeout", { by: HOME, technical: true });
    const html = draw(onAirBreakCard(setFrame(rig), "timeout"));
    expect(html).toContain('data-testid="ovl-break-card"');
    expect(html, "no calling side").not.toContain("ovl-break-by");
    expect(html).not.toContain("CALLED BY");
  });

  it("a window that no longer holds the event, or none at all, names nobody; the card keeps its words (empty case)", () => {
    const w = setWalks().find((x) => x.kind === "timeout")!;
    const frame = cardFrame(w);
    expect(draw(frame), "premise: the full window names the caller").toContain("ovl-break-by");
    const windows: OverlayFrame["live"]["recent"][] = [undefined, []];
    for (const recent of windows) {
      const html = draw({ ...frame, live: { ...frame.live, recent } });
      expect(html, `recent=${JSON.stringify(recent)}`).toContain('data-testid="ovl-break-card"');
      expect(html, `recent=${JSON.stringify(recent)}`).not.toContain("ovl-break-by");
      expect(textOf(html, "ovl-break-title")).toBe("TIMEOUT, GAME 1");
    }
  });

  it("only a TIMEOUT names a caller: no other card kind of any sport draws the sentence (counted)", () => {
    let checked = 0;
    for (const w of setWalks().filter((x) => x.kind !== "timeout")) {
      expect(draw(cardFrame(w)), w.name).not.toContain("ovl-break-by");
      checked++;
    }
    expect(checked, "the eight default walks less the two timeouts").toBe(6);
  });

  it("the sentence is the locale's own, cut at the side's slot: a locale that puts the side FIRST draws the name before its words", () => {
    const w = setWalks().find((x) => x.kind === "timeout" && x.sport === "tabletennis")!;
    // The probe msg is a dictionary stand-in: its own template is applied by the msg the frame carries, so the order comes from the sentence.
    const frame = cardFrame(w);
    const probe = { ...frame, msg: ((key: string, vars?: Record<string, string | number>) => (key === "overlay.break.timeoutBy" ? String(vars?.side ?? "") + " CALLS" : frame.msg(key, vars))) as typeof frame.msg };
    const html = draw(probe);
    const at = html.indexOf('data-testid="ovl-break-by"');
    const by = html.slice(at, html.indexOf("</small>", at));
    expect(by.indexOf("ovl-break-by-side"), "the name comes first").toBeLessThan(by.indexOf("CALLS"));
    expect(by).not.toContain("CALLED BY");
  });
});

/** Every set sport is reached by the sweeps above (a guard against a sport silently dropping out of SET_SPORTS). */
describe("the sweeps reach every set sport", () => {
  it("SET_SPORTS holds the four set sports and each has a walk", () => {
    expect([...SET_SPORTS].sort()).toEqual(["badminton", "tabletennis", "tennis", "volleyball"]);
    for (const sport of SET_SPORTS) expect(setWalks().some((w) => w.sport === sport), sport).toBe(true);
    // winSet is the engine's own script: a closed set exists, so a set-end card can name a tally.
    const rig = startedLedger("tennis");
    winSet(rig, 0);
    expect(engineOf(rig).detail.sets.filter((s) => s.closed)).toHaveLength(1);
  });
});
