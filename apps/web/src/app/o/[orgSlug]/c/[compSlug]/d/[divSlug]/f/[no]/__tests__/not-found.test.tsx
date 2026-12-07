// W7a app PR B, pad gate review I-3: the answer for a match that is gone, which an open console reaches by itself once its round has been undone.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import MatchNotFound from "../not-found";

const locale = vi.hoisted(() => ({ now: "en" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: () => Promise.resolve(locale.now) }));

describe("a match number the division has no match for", () => {
  it.each([
    ["en", "There is no match with this number", "when its round was undone or drawn again", "My matches"],
    ["nl", "Er is geen wedstrijd met dit nummer", "toen de ronde ongedaan werd gemaakt of opnieuw werd geloot", "Mijn wedstrijden"],
  ])("%s: says what may have happened to it, with a way on", async (lang, ...says) => {
    locale.now = lang;
    const html = renderToStaticMarkup(await MatchNotFound());
    expect(says.filter((s) => !html.includes(s))).toEqual([]);
    expect(html).toContain('href="/me"');
  });
});
