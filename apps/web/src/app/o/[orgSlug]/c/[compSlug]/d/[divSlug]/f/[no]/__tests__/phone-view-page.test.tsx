// The tab "Phone View" opens on the organiser's match page: the frame, and none of what the match page reads or draws. Who may see the match is asked
// all the same, so a signed-out reader is sent to sign in by the tab and not by the frame.
import { isValidElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { PhoneViewTab } from "@/components/v2/scorepad/v3/phone/phone-view-tab";
import en from "@/dictionaries/en/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import FixturePage from "../page";

const spies = vi.hoisted(() => ({ locale: "en", gate: vi.fn(), getFixture: vi.fn() }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => spies.locale }));
vi.mock("@/server/page-auth", async (orig) => ({ ...(await orig<typeof import("@/server/page-auth")>()), requireFixturePage: spies.gate }));
vi.mock("@/server/usecases/fixtures", async (orig) => ({ ...(await orig<typeof import("@/server/usecases/fixtures")>()), getFixture: spies.getFixture }));

const open = (search: Record<string, string>): Promise<ReactNode> =>
  FixturePage({ params: Promise.resolve({ orgSlug: "acme", compSlug: "cup", divSlug: "open", no: "7" }), searchParams: Promise.resolve(search) });

beforeEach(() => {
  spies.locale = "en";
  spies.gate.mockReset().mockResolvedValue({ auth: { orgId: "org-1", userId: "u-1", role: "admin" }, fixtureId: "fx-7", canScore: true, canEdit: true });
  spies.getFixture.mockReset().mockRejectedValue(new Error("the match page read the match"));
});

it("?view=phone is the frame alone, named in the reader's language, and nothing of the match is read", async () => {
  for (const [locale, words] of [["en", en], ["fr", fr]] as const) {
    spies.locale = locale;
    const page = await open({ view: "phone", pad: "start" });
    expect(isValidElement(page) && page.type, locale).toBe(PhoneViewTab);
    expect((page as { props: unknown }).props).toEqual({ title: words["console.phone.openView"] });
  }
  expect(spies.getFixture).not.toHaveBeenCalled();
  // A renamed competition sends the tab on with what it asked for.
  expect(spies.gate.mock.calls.at(-1)).toEqual(["acme", "cup", "open", 7, { search: "?view=phone&pad=start" }]);
});

it("a reader who may not see the match is turned away first, and the frame's own address is the match page", async () => {
  await expect(open({ pad: "start" })).rejects.toThrow("the match page read the match");
  spies.gate.mockRejectedValue(new Error("to sign in"));
  await expect(open({ view: "phone", pad: "start" })).rejects.toThrow("to sign in");
});
