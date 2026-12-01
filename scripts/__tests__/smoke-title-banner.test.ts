// W6 app B Task 6 fix round 2: smoke check 19 reads the live division page's title banner, and the page renders that banner straight above its Tabs, which name the
// finalists too. `divWithTestId` ends the slice at the banner's own closing tag; the old fixed 1200-character slice from the testid ran ~630 characters into the Tabs and
// read the withdrawn WB champion's name there. The banner strings are the markup `DivisionTitleBanner` renders (captured with renderToStaticMarkup), not hand-written.
// COUNTED: every case reports how many names it checked, and zero is a failure.
import { describe, expect, it } from "vitest";
import { divWithTestId } from "../smoke/title-banner.ts";

const LB = "Title walkover P2 smk1";
const WB = "Title walkover P1 smk1";
const CHAMPION = "<div data-testid=\"division-title-champion\" class=\"relative mb-6 overflow-hidden rounded-xl bg-court p-4 text-court-ink shadow-md\"><span aria-hidden=\"true\" class=\"absolute inset-y-0 left-0 w-1 bg-amber-400\"></span><div class=\"flex items-center gap-4 pl-2\"><span class=\"animate-trophy text-4xl\" aria-hidden=\"true\">🏆</span><div class=\"min-w-0\"><p class=\"text-[11px] font-semibold uppercase tracking-[0.22em] text-amber-300\">Champion</p><p class=\"truncate font-display text-3xl font-bold uppercase leading-tight tracking-tight\">Title walkover P2 smk1</p></div></div></div>";
const VACANT = "<div data-testid=\"division-title-vacant\" class=\"relative mb-6 overflow-hidden rounded-xl bg-court p-4 text-court-muted shadow-md\"><div class=\"min-w-0 pl-2\"><p class=\"text-[11px] font-semibold uppercase tracking-[0.22em]\">Title vacant</p><p class=\"text-sm\">Both finalists withdrew</p></div></div>";
/** What follows the banner on the page: the Tabs and the first fixture cards, which name the WITHDRAWN winners' champion. */
const TABS = `<div role="tablist" aria-label="Division"><a role="tab" href="?tab=schedule">Schedule</a><a role="tab" href="?tab=standings">Standings</a></div><section><div class="card"><span>${WB}</span><span>v</span><span>${LB}</span></div></section>`;

describe("smoke title banner slice", () => {
  it("the captured banner is the shape the old slice misread: about 570 characters, with the Tabs inside a 1200-character window from its testid", () => {
    const page = `<main>${CHAMPION}${TABS}</main>`;
    const from = page.indexOf("data-testid=\"division-title-champion\"");
    expect(CHAMPION.length, "the banner is shorter than the old window").toBeLessThan(1200);
    // differential: the old fixed-length slice contains the WB champion's name from the Tabs, so `!includes(WB)` was red on correct code
    expect(page.slice(from, from + 1200).includes(WB), "premise: the old window reaches the Tabs' mention of the WB champion").toBe(true);
  });

  it("returns exactly the banner: the LB champion's name in, the WB champion's name (named only by what follows) out", () => {
    const page = `<main>${CHAMPION}${TABS}</main>`;
    const banner = divWithTestId(page, "division-title-champion");
    expect(banner).toBe(CHAMPION);
    let checked = 0;
    for (const [name, inside] of [[LB, true], [WB, false]] as const) {
      expect(banner.includes(name), `${name} in the banner`).toBe(inside);
      checked++;
    }
    expect(checked, "names checked").toBe(2);
    expect((banner.match(/<div\b/g) ?? []).length, "balanced: every div it opened it closed").toBe((banner.match(/<\/div>/g) ?? []).length);
  });

  it("a vacant banner (one nested div) ends at its own close; a testid that is absent, or sits on a span, or on a div that never closes, is the empty string", () => {
    expect(divWithTestId(`<main>${VACANT}${TABS}</main>`, "division-title-vacant")).toBe(VACANT);
    expect(divWithTestId(`<main>${TABS}</main>`, "division-title-champion"), "absent").toBe("");
    expect(divWithTestId(`<div><span data-testid="x">${WB}</span></div>`, "x"), "on a span").toBe("");
    expect(divWithTestId(`<div data-testid="x"><div>${WB}</div>`, "x"), "never closes").toBe("");
  });

  it("the page with NO banner reads empty even though the Tabs name both finalists (the positive pair to the vacant page)", () => {
    expect(divWithTestId(`<main>${TABS}</main>`, "division-title-champion")).toBe("");
  });
});
