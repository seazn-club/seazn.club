// /me's Settings tab (spec 2026-12-22 player home, Part 1): one card for each club, with what is public there and the photo, then
// the connected accounts. A photo saved or removed there is the photo the page's header shows, so the page is read again: driven
// from the tab's own wiring (the callback it hands the consent card) through the card's real upload and remove.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import en from "@/dictionaries/en/ui.json";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ConsentCard, type ConsentPerson } from "../consent-card";
import { MeHeader } from "../me-header";
import { SettingsTab } from "../settings-tab";

const PERSON: ConsentPerson = {
  id: "p1",
  full_name: "Sam Player",
  org_id: "org-a",
  org_name: "Riverside",
  consent: {},
  consent_locked: false,
  hasPhotoFeature: true,
  photo: "https://img.test/old.webp",
};
const LICHESS = { linkedUsername: null, needsReconsent: false, configured: false };

/** The card as the tab mounts it, with the tab's own callback. */
function mountCard() {
  const tab = renderIsland(SettingsTab, { persons: [PERSON], lichess: LICHESS });
  const card = tab.tree().find((e) => e.type === ConsentCard) as ReactElement | undefined;
  expect(card, "the tab holds the consent card").toBeDefined();
  return renderIsland(ConsentCard, propsOf(card!) as unknown as Parameters<typeof ConsentCard>[0]);
}
const answer = (status: number, body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

beforeEach(() => refresh.mockClear());
afterEach(() => vi.unstubAllGlobals());

describe("SettingsTab photo", () => {
  it("removing the photo reads the page again, once", async () => {
    answer(200, { ok: true, data: { photo: null }, requestId: "r" });
    const card = mountCard();
    const remove = card.tree().find((e) => e.type === "button" && textOf(e) === "Remove") as ReactElement;
    (propsOf(remove).onClick as () => void)();
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });

  it("is not a staff view's to change: it sees the photo, and no way to replace or remove it", () => {
    const controls = (readOnly: boolean) => {
      const card = renderIsland(ConsentCard, { persons: [PERSON], readOnly });
      const buttons = card.tree().filter((e) => e.type === "button" || propsOf(e).type === "file");
      return { photo: card.tree().some((e) => propsOf(e).src === PERSON.photo), controls: buttons.map((e) => textOf(e) || propsOf(e).type) };
    };
    expect(controls(false)).toEqual({ photo: true, controls: ["file", "Change photo", "Remove"] });
    expect(controls(true)).toEqual({ photo: true, controls: [] });
  });

  it("a saved upload reads the page again; a refused one does not", async () => {
    const pick = (card: ReturnType<typeof mountCard>) => {
      const input = card.tree().find((e) => propsOf(e).type === "file") as ReactElement;
      const target = { files: [new File(["x"], "me.png", { type: "image/png" })], value: "me.png" };
      (propsOf(input).onChange as (e: unknown) => void)({ target });
    };
    answer(413, { ok: false, error: { message: "Too large" } });
    const refused = mountCard();
    pick(refused);
    await vi.waitFor(() => expect(textOf(refused.tree()[0])).toContain("Too large"));
    expect(refresh).not.toHaveBeenCalled();

    answer(200, { ok: true, data: { photo: "https://img.test/new.webp" } });
    pick(mountCard());
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });
});

describe("SettingsTab: what is where", () => {
  const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
  /** Two clubs of one name, and two records in the first. */
  const persons: ConsentPerson[] = [
    PERSON,
    { ...PERSON, id: "p2", full_name: "Sam (referee)", hasPhotoFeature: false, photo: null },
    { ...PERSON, id: "p3", full_name: "S. Player", org_id: "org-b", photo: null },
  ];

  it("a card for each club, by id, named once, each record in its own with its photo and choices; then the connected accounts", () => {
    const html = renderToStaticMarkup(
      <DictProvider dict={en as unknown as Dict} locale="en">
        <SettingsTab persons={persons} lichess={LICHESS} />
      </DictProvider>,
    );
    const headings = [...html.matchAll(/<(h[1-6])[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => [m[1], words(m[2]!)]);
    expect(headings).toEqual([
      ["h2", en["me.consent.title"]], ["h3", "Riverside"], ["h3", "Riverside"],
      ["h2", en["me.settings.accounts"]], ["h3", en["settings.account.lichess.title"]],
    ]);
    const cards = html.split('data-testid="me-club-settings"').slice(1);
    expect(cards.map((c) => ["Sam Player", "Sam (referee)", "S. Player"].filter((name) => words(c).includes(name)))).toEqual([
      ["Sam Player", "Sam (referee)"], ["S. Player"],
    ]);
    // Each card is named by its own club's heading, so the same switch in two clubs does not sound the same.
    expect([...html.matchAll(/<section[^>]*aria-labelledby="([^"]*)"/g)].map((m) => m[1])).toEqual(
      [...html.matchAll(/<h3[^>]*\bid="([^"]*)"[^>]*>Riverside/g)].map((m) => m[1]),
    );
    expect(html).toContain('aria-labelledby="me-settings-org-b"');
    // Two choices for a player, one for the referee, who has no photo.
    expect(cards.map((c) => [c.split('type="checkbox"').length - 1, c.split('data-testid="me-photo"').length - 1])).toEqual([[3, 1], [2, 1]]);
  });

  it("without a photo, a record's tile has the initials the page's header has for the same name", () => {
    const name = "Jean-Baptiste Oluwaseun Abernathy";
    const tile = (html: string) => /<span aria-hidden="true"[^>]*>([^<]+)<\/span>/.exec(html)?.[1];
    const header = renderToStaticMarkup(
      <MeHeader name={name} photo={null} counts={{ sports: 0, matches: 0, clubs: 0 }} onlyOfficiates={false} ui={en as unknown as Dict} locale="en" />,
    );
    const card = renderToStaticMarkup(<ConsentCard persons={[{ ...PERSON, full_name: name, photo: null }]} />);
    expect(tile(card)).toBe("JA");
    expect(tile(header)).toBe("JA");
  });

  describe("a choice whose answer never comes", () => {
    /** The first record's name switch, and the changes sent. `holds` is what a read finds, null where it cannot be reached either. */
    const lose = (holds: boolean | null) => {
      const sent: unknown[] = [];
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
        if (init.method === "PATCH") sent.push(JSON.parse(String(init.body)));
        if (init.method === "PATCH" || holds === null) throw new TypeError("Failed to fetch");
        return new Response(JSON.stringify({ ok: true, data: [{ ...PERSON, consent: { public_name: holds } }] }));
      }));
      const card = renderIsland(ConsentCard, { persons });
      const box = () => propsOf(card.tree().find((e) => propsOf(e).type === "checkbox")!);
      const fails = () => vi.waitFor(() => expect(textOf(card.tree()[0])).toContain(en["me.share.error.failed"]));
      return { sent, box, press: () => (box().onChange as () => void)(), fails, words: () => textOf(card.tree()[0]) };
    };

    it("goes back to the last one the server gave, however often it is pressed", async () => {
      const { sent, box, press, fails } = lose(null);
      press();
      expect(box().checked, "drawn before the answer").toBe(true);
      press(); // Not while the first is being saved.
      await fails();
      expect([box().checked, sent]).toEqual([false, [{ public_name: true }]]);
      press();
      expect(box().checked).toBe(true);
      await fails();
      expect([box().checked, sent.length]).toEqual([false, 2]);
    });

    it("is the stored one where that can be read: saved after all, or not", async () => {
      const saved = lose(true);
      saved.press();
      await vi.waitFor(() => expect(saved.sent).toHaveLength(1));
      await new Promise((r) => setTimeout(r, 20));
      expect([saved.box().checked, saved.words().includes(en["me.share.error.failed"])]).toEqual([true, false]);
      const not = lose(false);
      not.press();
      await not.fails();
      expect(not.box().checked).toBe(false);
    });
  });

  it("a choice the server refuses goes back, and says why in the block it is about", async () => {
    answer(403, { ok: false, error: { message: "Not allowed", code: "X" } });
    const card = renderIsland(ConsentCard, { persons });
    const box = () => card.tree().filter((e) => propsOf(e).type === "checkbox").at(-2) as ReactElement;
    (propsOf(box()).onChange as () => void)();
    expect(propsOf(box()).checked).toBe(true);
    await vi.waitFor(() => expect(textOf(card.tree()[0])).toContain("Not allowed"));
    expect(propsOf(box()).checked).toBe(false);
    const clubs = card.tree().filter((e) => propsOf(e)["data-testid"] === "me-club-settings");
    expect(clubs.map((c) => textOf(c).includes("Not allowed"))).toEqual([false, true]);
  });
});
