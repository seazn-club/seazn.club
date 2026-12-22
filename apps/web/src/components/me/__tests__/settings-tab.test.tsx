// /me's Settings tab: a photo saved or removed there is the photo the page's header shows, so the page is read again. Driven
// from the tab's own wiring (the callback it hands the consent card) through the card's real upload and remove.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { ConsentCard, type ConsentPerson } from "../consent-card";
import { SettingsTab } from "../settings-tab";

const PERSON: ConsentPerson = {
  id: "p1",
  full_name: "Sam Player",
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
