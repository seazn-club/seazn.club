// The tab "Phone view" opens on a scoring link: the page draws the frame and nothing else. It has no pad of its own, and it does not even look the link up
// (that is the frame's page to do, and it says so when the link has ended). No database: what would read it is a spy here.
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { HtmlLang } from "@/components/i18n/html-lang";
import { PhoneViewTab } from "@/components/v2/scorepad/v3/phone/phone-view-tab";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { HttpError } from "@/lib/errors";
import ScorePadPage from "../page";

const link = vi.hoisted(() => ({ locale: "en", resolve: vi.fn() }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => link.locale }));
vi.mock("@/server/usecases/device-links", async (orig) => ({
  ...(await orig<typeof import("@/server/usecases/device-links")>()),
  resolveDeviceLinkToken: link.resolve,
  deviceLinkCopyFacts: async () => null,
}));

const elements = (node: ReactNode): ReactElement<Record<string, unknown> & { children?: ReactNode }>[] =>
  Array.isArray(node) ? node.flatMap(elements) : isValidElement<{ children?: ReactNode }>(node) ? [node, ...elements(node.props.children)] : [];
const open = async (search: Record<string, string | string[]>) =>
  elements(await ScorePadPage({ params: Promise.resolve({ token: "dl_secret" }), searchParams: Promise.resolve(search) }));

beforeEach(() => {
  link.locale = "en";
  link.resolve.mockReset().mockRejectedValue(new HttpError(401, "raw", "LINK_REVOKED"));
});

it("?view=phone is the frame alone, named in the reader's language, and the link is not looked up", async () => {
  let checked = 0;
  for (const [locale, words] of [["en", en], ["es", es], ["fr", fr], ["nl", nl]] as const) {
    link.locale = locale;
    const shown = await open({ view: "phone", pad: "open" });
    expect(shown.find((el) => el.type === PhoneViewTab)?.props, locale).toEqual({ title: words["console.phone.openView"] });
    expect(shown.filter((el) => typeof el.type === "function").map((el) => el.type), `${locale}: nothing else`).toEqual([HtmlLang, PhoneViewTab]);
    expect(JSON.stringify(shown.map((el) => el.props)), locale).not.toContain("dl_secret");
    checked += 1;
  }
  expect(checked).toBe(4);
  expect(link.resolve).not.toHaveBeenCalled();
});

it("any other address is the page it always was, the frame's own included", async () => {
  const others: Record<string, string | string[]>[] = [{}, { pad: "open" }, { pad: "start" }, { view: "desktop" }, { view: ["phone", "phone"] }];
  for (const search of others) expect((await open(search)).some((el) => el.type === PhoneViewTab), JSON.stringify(search)).toBe(false);
  expect(link.resolve).toHaveBeenCalledTimes(others.length);
});
