// The page of a link that has ended, opened or loaded again: it names the match whose entries may still wait in this browser, so the screen can say so
// (`EntriesStillHere`). Not for a link nobody knows, nor for a match that is gone: nothing can be sent there any more. No database: the two reads of the link
// are made here. The match's id as the database has it: page.test.tsx, "a revoked link".
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { EntriesStillHere } from "@/components/v2/scorepad/entries-still-here";
import en from "@/dictionaries/en/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import { HttpError } from "@/lib/errors";
import ScorePadPage from "../page";

const link = vi.hoisted(() => ({ locale: "en", code: null as string | null, facts: null as unknown }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => link.locale }));
vi.mock("@/server/usecases/scan-fixture", () => ({ readScanFixture: async () => null }));
vi.mock("@/server/usecases/device-links", async (orig) => ({
  ...(await orig<typeof import("@/server/usecases/device-links")>()),
  resolveDeviceLinkToken: async () => {
    if (link.code !== null) throw new HttpError(401, "raw", link.code);
    return { id: "link-1", org_id: "org-1", fixture_id: "f1", issued_by: "user-1", tv_link_id: null };
  },
  deviceLinkCopyFacts: async () => link.facts,
}));

/** The elements of the screen, its own function component opened. */
const elements = (node: ReactNode): ReactElement<{ children?: ReactNode }>[] =>
  Array.isArray(node) ? node.flatMap(elements) : isValidElement<{ children?: ReactNode }>(node) ? [node, ...elements(node.props.children)] : [];
async function opened(locale: string, code: string | null, facts: unknown) {
  Object.assign(link, { locale, code, facts });
  const page = (await ScorePadPage({ params: Promise.resolve({ token: "dl_secret" }) })) as ReactElement<object, (props: object) => ReactNode>;
  const shown = elements(page.type(page.props));
  expect(shown.length, "premise: the screen has a heading and a hint").toBeGreaterThan(3);
  return shown.find((el) => el.type === EntriesStillHere)?.props;
}
const FACTS = { orgId: "org-1", fromScreen: false, fixtureId: "f1" };

it.each(["LINK_REVOKED", "LINK_EXPIRED"])("%s: the line for the link's match, in the viewer's language, without its secret", async (code) => {
  for (const [locale, words] of [["en", en], ["fr", fr]] as const)
    expect(await opened(locale, code, FACTS)).toEqual({ fixtureId: "f1", one: words["device.dead.waiting.one"], other: words["device.dead.waiting.other"] });
});

it("a link nobody knows, and a match that is gone: no line", async () => {
  expect(await opened("en", "LINK_INVALID", null)).toBeUndefined();
  expect(await opened("en", null, FACTS)).toBeUndefined();
});
