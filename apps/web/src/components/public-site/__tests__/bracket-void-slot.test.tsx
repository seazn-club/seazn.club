// W6 Task 14c (owner option C, public half): the PUBLIC double-elimination bracket leaves a stored void line out - no card, no link, no "Bye / Bye / TBD" -
// but keeps its place: the tree is the same size and every other card stays where it was (a blank slot, not a reflow). Node env: read off the markup.
import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { Bracket, type BracketCopy } from "../bracket";
import { msg } from "@/lib/messages";
import { resolveSlotLabel } from "@/lib/slot-label";
import type { SlotLabel } from "@/server/usecases/stage-seeding";
import { getDictionary } from "@/lib/i18n";
import { publicScheduleCopy } from "@/server/public-site/schedule-copy";

let enCopy: BracketCopy;
beforeAll(async () => {
  enCopy = publicScheduleCopy(await getDictionary("en", "public"), msg);
});
const boardText = (_stageId: string, label: SlotLabel | null) => resolveSlotLabel(label, msg, "schedule.tbd");

const F = (id: string, round: number, seq: number, home: string | null, away: string | null, status = "scheduled") => ({
  id, division_id: "d", stage_id: "s", pool_id: null, round_no: round, seq_in_round: seq, home_entrant_id: home, away_entrant_id: away,
  home_slot_label: null, away_slot_label: null, scheduled_at: null, venue: null, court_label: null, status, outcome: null, summary: null,
  lane: null, is_final: false, third_place: false, conditional: false,
});
const names = { a: "Ants", b: "Bees", c: "Cats", d: "Dogs" };
const fixtures = (voidId: string | null) =>
  [F("w1", 1, 1, "a", "b"), F("w2", 1, 2, "c", "d"), F("wf", 2, 1, null, null), F("l1", 5, 1, null, null), F("lf", 6, 1, null, null), F("gf", 9, 1, null, null)].map((f) =>
    f.id === voidId ? { ...f, status: "abandoned" } : f,
  );
const html = (fx: ReturnType<typeof fixtures>) =>
  renderToStaticMarkup(
    createElement(Bracket, { kind: "double_elim", fixtures: fx as never, entrantNames: names, fixtureHref: (id: string) => `/f/${id}`, lookup: msg, slotText: boardText, copy: enCopy, tz: "UTC", locale: "en" }),
  );
const cardCount = (h: string) => (h.match(/href="\/f\/[a-z0-9]+"/g) ?? []).length;
const treeBox = (h: string) => /data-bracket="double-elim"[\s\S]*?<div class="relative" style="([^"]*)"/.exec(h)?.[1];

describe("W6 the public bracket leaves a void line out and keeps its slot", () => {
  it("W6 no card and no link for the void line; the other five stay", () => {
    const withVoid = html(fixtures("l1"));
    const plain = html(fixtures(null));
    expect(cardCount(plain), "anti-vacuity: the ordinary bracket draws six linked cards").toBe(6);
    expect(cardCount(withVoid), "the void line's card is gone").toBe(5);
    expect(withVoid).not.toContain('href="/f/l1"');
    for (const id of ["w1", "w2", "wf", "lf", "gf"]) expect(withVoid, id).toContain(`href="/f/${id}"`);
  });

  it("W6 geometry: the tree box is the same size, the other cards sit where they sat, and the connectors are the same", () => {
    const withVoid = html(fixtures("l1"));
    const plain = html(fixtures(null));
    expect(treeBox(plain), "anti-vacuity: the tree has a size").toBeTruthy();
    expect(treeBox(withVoid)).toBe(treeBox(plain));
    expect((withVoid.match(/<path /g) ?? []).length, "same connectors").toBe((plain.match(/<path /g) ?? []).length);
    // Every surviving card's absolutely-positioned wrapper is byte-identical to its place in the ordinary tree.
    const wrapperOf = (h: string, id: string) => new RegExp(`<div[^>]*style="[^"]*"[^>]*>(?:(?!<div)[\\s\\S])*?href="/f/${id}"`).exec(h)?.[0];
    let checked = 0;
    for (const id of ["w1", "w2", "wf", "lf", "gf"]) {
      expect(wrapperOf(withVoid, id), id).toBe(wrapperOf(plain, id));
      expect(wrapperOf(plain, id), `anti-vacuity: ${id} has a wrapper`).toBeTruthy();
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("W6 a lane whose only line is void keeps its round caption (the label reads the layout, not the visible cards)", () => {
    const withVoid = html(fixtures("l1"));
    const plain = html(fixtures(null));
    const captions = (h: string) => [...h.matchAll(/<span class="absolute font-display[^"]*"[^>]*>([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(captions(plain).length, "anti-vacuity").toBeGreaterThan(0);
    expect(captions(withVoid)).toEqual(captions(plain));
  });
});
