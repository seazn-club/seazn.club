// Sponsor airtime, web plan T7 - the organiser's Showings panel (components/sponsors/showings-panel.tsx), pure: the read handed
// in, markup out (renderToStaticMarkup; apps/web vitest has no DOM). The DATABASE-backed read is report-showings.test.ts's, the
// island's layout (Back, picker, panel) is overview-tab.test.tsx's and the page's seam is page.test.tsx's. This file pins what
// the panel decides on its own:
//   - it reuses the report's showing card (owner pick R69 A): the same cards, verdict lines and "latest N of M" line;
//   - its words are the ORGANISER's (the T7 mock's build notes): its own empty line and its own picture alt text, never the
//     sponsor report's "your card";
//   - R66 (privacy pick (b)): a deleted sponsor's showings are label and time only - no picture and no picture box, even if a
//     url were handed in - and one line says why, so the organiser does not read it as a fault;
//   - a key that names nothing is its own quiet state, never the list;
//   - R71 (2026-12-02): a reader who cannot manage sponsors is handed no picture (`pictures: "managers"`, the loader's word):
//     every card keeps its label, time and verdict, and holds a NEUTRAL box saying who sees pictures - never "No picture",
//     which would claim the showing has none - and no picture even if a url were handed in;
//   - R73 (2026-12-02): an on-air showing in the panel reads only "Still being counted", then its verdict once closed.
// Copy is the dictionary's (`t(ui, key)`), never retyped; every locale is drawn.
//
// Killers (T7):
//   P1 a deleted sponsor's card draws its picture box   -> "R66: a deleted sponsor ... no picture box"
//   P2 the organiser's empty line is the report's        -> "empty: the organiser's own line"
// Killers (R71/R73):
//   V1 the card ignores `managers` (draws the picture)   -> "R71: a reader who cannot manage sponsors ..."
//   V2 the managers box says the report's "No picture"   -> "R71: a reader who cannot manage sponsors ..."
//   V3 the open rule dropped                             -> "R73: an on-air showing in the panel ..."
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getDictionary, t } from "@/lib/i18n";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { fmtOnScreen, type SponsorReportShowing, type SponsorShowings } from "@/lib/sponsor-report";
import { matchLabel } from "../report-view";
import { SponsorShowingsPanel } from "../showings-panel";

const en = await getDictionary("en", "ui");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const count = (html: string, needle: string) => html.split(needle).length - 1;
const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The text an element with this testid holds, whatever attributes follow the testid. */
const cell = (testid: string, text: string) => new RegExp(`data-testid="${testid}"[^>]*>${reEsc(text)}<`);

const LONG_NAME = "Harbourside Building Supplies and Timber Co";
const showing = (over: Partial<SponsorReportShowing> = {}): SponsorReportShowing => ({
  airingId: crypto.randomUUID(),
  startedAt: "2026-07-02T10:05:00.000Z",
  onScreenMs: 5_000,
  match: { home: "Riverside", away: "Kingsway" },
  breakKind: "over_end",
  source: "rotation",
  verdict: "proven",
  frameUrl: "https://storage.test/signed/1?sig=abc",
  viewers: null,
  watchUrl: null,
  ...over,
});
/** A live sponsor's read: a proven phone showing with its picture, a compositor still, and a not-in-video one (no picture). */
const LIVE: SponsorShowings = {
  name: LONG_NAME,
  deleted: false,
  pictures: "shown",
  timesShown: 2,
  onScreenMs: 13_000,
  showingsTotal: 3,
  showings: [
    showing(),
    showing({ verdict: "compositor", onScreenMs: 8_000, frameUrl: "https://storage.test/signed/2?sig=def" }),
    showing({ verdict: "not_in_video", onScreenMs: 0, frameUrl: null }),
  ],
};
const draw = (data: SponsorShowings | null, ui = en, locale: Locale = "en") => renderToStaticMarkup(<SponsorShowingsPanel data={data} ui={ui} locale={locale} />);

describe("a live sponsor: the report's cards, in the organiser's words", () => {
  it("heads with the sponsor's name (truncating, the full name kept) and the two figures; then every showing as the report's card (counted)", () => {
    const html = draw(LIVE);
    expect(html).toContain('data-testid="sponsor-showings"');
    expect(html).toMatch(new RegExp(`<h3[^>]*class="[^"]*\\btruncate\\b[^"]*"[^>]*title="${esc(LONG_NAME)}"[^>]*>${esc(LONG_NAME)}</h3>`));
    expect(html).toMatch(cell("sponsor-showings-times", String(LIVE.timesShown)));
    expect(html).toMatch(cell("sponsor-showings-onscreen", esc(fmtOnScreen("en", LIVE.onScreenMs))));
    expect(count(html, 'data-testid="report-showing"'), "one card per showing").toBe(LIVE.showings.length);
    // The verdict lines are the report's own: the two phone showings say theirs, the compositor still says none (D12).
    expect(count(html, 'data-testid="report-verdict"')).toBe(2);
    expect(html).toContain(esc(t(en, "sponsorReport.showing.verdict.proven")));
    expect(html).toContain(esc(t(en, "sponsorReport.showing.verdict.notInVideo")));
    // Pictures where the read signed one; the report's placeholder where it did not.
    expect(count(html, "<img ")).toBe(2);
    expect(count(html, 'data-testid="report-frame-missing"')).toBe(1);
    expect(html, "no deleted-sponsor note for a live sponsor").not.toContain('data-testid="sponsor-showings-withheld"');
    expect(html).not.toContain(esc(t(en, "sponsors.overview.deleted")));
  });

  it("the name's block asks for room before it shrinks, so on a phone the figures wrap under it (never a one-letter name)", () => {
    // Found in the 390 px screenshot: a `flex-1 min-w-0` block shrinks to nothing beside the figures and the row never wraps.
    // vitest has no layout, so this pins the rule the browser shot proved (2026-12-01_airtime-t7-hub_*, panel-*-320/390).
    const html = draw(LIVE);
    const block = /<div class="([^"]*)"><span aria-hidden="true"[^>]*>HB<\/span>/.exec(html)?.[1];
    expect(block, "premise: the tile's block is found").toBeDefined();
    expect(block!.split(/\s+/)).toContain("flex-[1_1_15rem]");
    expect(block!.split(/\s+/)).not.toContain("flex-1");
    expect(html, "the header row wraps").toMatch(/class="flex min-w-0 flex-wrap[^"]*"><div class="[^"]*flex-\[1_1_15rem\]/);
  });

  it("the picture's alt text is the organiser's - it names the sponsor and the match - never the report's 'your card'", () => {
    const html = draw(LIVE);
    const want = t(en, "sponsors.showings.frameAltScore", { sponsor: LONG_NAME, match: matchLabel(en, LIVE.showings[0]!.match) });
    expect(want, "premise: the organiser's line names the sponsor").toContain(LONG_NAME);
    expect(html).toContain(`alt="${esc(want)}"`);
    const report = t(en, "sponsorReport.frame.alt", { match: matchLabel(en, LIVE.showings[0]!.match) });
    expect(html).not.toContain(esc(report));
    expect(html).not.toMatch(/your card/i);
  });

  it("T6 review I1: a phone proof's picture is named the score graphics, a compositor still the broadcast - in the organiser's words", () => {
    const html = draw(LIVE);
    const want = (kind: "frameAlt" | "frameAltScore", i: number) =>
      t(en, `sponsors.showings.${kind}`, { sponsor: LONG_NAME, match: matchLabel(en, LIVE.showings[i]!.match) });
    expect(want("frameAltScore", 0), "premise: the two words differ").not.toBe(want("frameAlt", 1));
    expect(html, "the proven phone picture").toContain(`alt="${esc(want("frameAltScore", 0))}"`);
    expect(html, "the compositor still").toContain(`alt="${esc(want("frameAlt", 1))}"`);
    expect(count(html, "alt="), "both pictures named").toBe(2);
  });

  it("says it is the latest N of M when the period holds more showings than it lists, and only then", () => {
    const more = draw({ ...LIVE, showingsTotal: 60 });
    expect(more).toContain(esc(t(en, "sponsorReport.showings.latest", { shown: "3", total: "60" })));
    expect(draw(LIVE)).not.toContain(esc(t(en, "sponsorReport.showings.latest", { shown: "3", total: "3" })));
  });
});

describe("R66: a deleted sponsor - label and time only", () => {
  const GONE: SponsorShowings = { ...LIVE, name: "Ashgrove Dental", deleted: true, pictures: "withheld" };

  it("no picture and no picture box on any card - even if a url were handed in - while every card keeps its time, verdict and date; one line says why (counted)", () => {
    const html = draw(GONE);
    expect(count(html, 'data-testid="report-showing"'), "anti-vacuity: the cards are drawn").toBe(3);
    expect(count(html, "<img "), "no picture").toBe(0);
    expect(count(html, 'data-testid="report-frame-missing"'), "no picture box").toBe(0);
    expect(count(html, 'data-testid="report-verdict"'), "the verdicts stay").toBe(2);
    expect(count(html, "<time "), "the dates stay").toBe(3);
    expect(html).toContain(esc(t(en, "sponsorReport.showing.onScreen", { duration: fmtOnScreen("en", 5_000) })));
    expect(html).toContain(`data-testid="sponsor-showings-withheld"`);
    expect(html).toContain(esc(t(en, "sponsors.showings.deletedNote")));
    expect(html).toContain(esc(t(en, "sponsors.overview.deleted")));
    // The positive pair: the same showings for a live sponsor carry their pictures.
    expect(count(draw(LIVE), "<img ")).toBe(2);
  });
});

// Owner ruling R71 (2026-12-02): proof pictures in the hub go ONLY to members who can manage sponsors. The server decides
// (`sponsorShowings` signs nothing for anyone else and says `pictures: "managers"`; report-showings.test.ts drives it); the
// panel draws that word. A url handed in anyway is still not drawn: the card trusts the word, not the field.
describe("R71: a reader who cannot manage sponsors - every showing, no picture, a neutral box", () => {
  const VIEWER: SponsorShowings = { ...LIVE, pictures: "managers" };
  const MANAGERS = "sponsors.showings.managersOnly";

  it("every card keeps its label, time, verdict and date, and holds the neutral box in place of the picture - never a picture, never 'No picture' (counted)", () => {
    const html = draw(VIEWER);
    const cards = count(html, 'data-testid="report-showing"');
    expect(cards, "anti-vacuity: the cards are drawn").toBe(VIEWER.showings.length);
    expect(count(html, "<img "), "no picture, though urls were handed in").toBe(0);
    expect(count(html, 'data-testid="report-frame-managers"'), "one neutral box per card").toBe(cards);
    expect(count(html, esc(t(en, MANAGERS))), "the box says who sees pictures, once per card").toBe(cards);
    // Neutral: it never says the showing HAS no picture, nor that one cannot be shown.
    expect(html).not.toContain(esc(t(en, "sponsorReport.frame.missing")));
    expect(html).not.toContain(esc(t(en, "sponsorReport.frame.unavailable")));
    expect(count(html, 'data-testid="report-frame-missing"')).toBe(0);
    expect(t(en, MANAGERS), "premise: the neutral words are not the no-picture words").not.toBe(t(en, "sponsorReport.frame.missing"));
    // Label, time, verdict and date kept.
    expect(count(html, 'data-testid="report-verdict"'), "the verdicts stay").toBe(2);
    expect(count(html, "<time "), "the dates stay").toBe(cards);
    expect(html).toContain(esc(t(en, "sponsorReport.showing.onScreen", { duration: fmtOnScreen("en", 5_000) })));
    expect(html).toContain(esc(matchLabel(en, VIEWER.showings[0]!.match)));
    // Not the deleted sponsor's state: no deleted note, no chip.
    expect(html).not.toContain('data-testid="sponsor-showings-withheld"');
    expect(html).not.toContain(esc(t(en, "sponsors.overview.deleted")));
    // The positive pair: a manager's read of the same showings draws its pictures and no neutral box.
    const manager = draw(LIVE);
    expect(count(manager, "<img ")).toBe(2);
    expect(count(manager, 'data-testid="report-frame-managers"')).toBe(0);
  });

  it("a deleted sponsor read by such a reader stays R66's state: no picture and no box at all", () => {
    const html = draw({ ...VIEWER, deleted: true, pictures: "withheld" });
    expect(count(html, 'data-testid="report-showing"')).toBe(3);
    expect(count(html, "<img ")).toBe(0);
    expect(count(html, 'data-testid="report-frame-managers"')).toBe(0);
    expect(count(html, 'data-testid="report-frame-missing"')).toBe(0);
    expect(html).toContain(esc(t(en, "sponsors.showings.deletedNote")));
  });
});

// Owner ruling R73 (2026-12-02): the panel draws the report's own card, so an on-air showing reads only "Still being counted"
// here too - no verdict line - and the same showing says its verdict once it closes.
describe("R73: an on-air showing in the panel", () => {
  it("reads only Still being counted, with no verdict line; the same showing closed says its verdict (3 phone verdicts x 2 states, counted)", () => {
    const open = esc(t(en, "sponsorReport.showing.open"));
    let checked = 0;
    for (const verdict of ["proven", "unproven", "not_in_video"] as const) {
      const id = crypto.randomUUID();
      const onAir = draw({ ...LIVE, showings: [showing({ airingId: id, verdict, onScreenMs: null, frameUrl: null })] });
      expect(onAir, `${verdict} open`).toContain(open);
      expect(count(onAir, 'data-testid="report-verdict"'), `${verdict} open: no verdict line`).toBe(0);
      const closed = draw({ ...LIVE, showings: [showing({ airingId: id, verdict, onScreenMs: 5_000, frameUrl: null })] });
      expect(closed, `${verdict} closed`).not.toContain(open);
      expect(closed, `${verdict} closed: its verdict`).toMatch(new RegExp(`data-testid="report-verdict" data-verdict="${verdict}"`));
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe("empty and not found", () => {
  it("empty: the organiser's own line (never the report's, which speaks to the sponsor), zero figures, no list", () => {
    const html = draw({ ...LIVE, timesShown: 0, onScreenMs: 0, showingsTotal: 0, showings: [] });
    expect(html).toContain(esc(t(en, "sponsors.showings.empty")));
    expect(html).not.toContain(esc(t(en, "sponsorReport.showings.empty")));
    expect(html).not.toContain("<ul");
    expect(html).toMatch(cell("sponsor-showings-times", "0"));
    expect(html).toMatch(cell("sponsor-showings-onscreen", esc(fmtOnScreen("en", 0))));
  });

  it("a key that names nothing: one quiet line, no sponsor, no list", () => {
    const html = draw(null);
    expect(html).toContain('data-testid="sponsor-showings-not-found"');
    expect(html).toContain(esc(t(en, "sponsors.showings.notFound")));
    expect(html).not.toContain('data-testid="sponsor-showings"');
    expect(html).not.toContain("<ul");
  });
});

// Owner instruction (2026-12-02): "sponsor managers" is no role of its own - the sponsor write routes' editor roles are owner and
// admin - so the box a reader who cannot manage sponsors sees names them, in each locale's own words for the two roles (the words
// the locale's own `sponsors.error.forbidden` line uses for "an owner or admin"). Typed here from the instruction, never read back.
describe("R71: the neutral box names who sees pictures - the owners and admins (4 locales, counted)", () => {
  const OWED: Record<string, { whole: string; roles: [string, string] }> = {
    en: { whole: "Pictures are visible to sponsor managers (owners and admins)", roles: ["owners", "admins"] },
    nl: { whole: "Beelden zijn zichtbaar voor wie de sponsors beheert (eigenaren en beheerders)", roles: ["eigenaren", "beheerders"] },
    fr: { whole: "Les images sont visibles par les personnes qui gèrent les sponsors (propriétaires et administrateurs)", roles: ["propriétaires", "administrateurs"] },
    es: { whole: "Las imágenes las ven quienes gestionan los patrocinadores (propietarios y administradores)", roles: ["propietarios", "administradores"] },
  };

  it("every locale's box line reads as the instruction words it and names both roles; the viewer's card draws it", async () => {
    expect(Object.keys(OWED).sort(), "premise: the table covers exactly the shipped locales").toEqual([...LOCALES].sort());
    let checked = 0;
    for (const locale of LOCALES) {
      const ui = await getDictionary(locale, "ui");
      const line = t(ui, "sponsors.showings.managersOnly");
      expect(line, `${locale}: the line`).toBe(OWED[locale]!.whole);
      for (const role of OWED[locale]!.roles) expect(line, `${locale}: names "${role}"`).toContain(role);
      expect(draw({ ...LIVE, pictures: "managers" }, ui, locale), `${locale}: the viewer's card draws it`).toContain(esc(line));
      checked++;
    }
    expect(checked, "anti-vacuity: every locale was checked").toBe(LOCALES.length);
    expect(checked).toBe(4);
  });
});

describe("every locale", () => {
  it("draws every state in its own words - no key left raw, no English in another locale's organiser lines (4 locales x 5 states, counted)", async () => {
    const states: [string, SponsorShowings | null][] = [
      ["live", LIVE],
      ["deleted", { ...LIVE, deleted: true, pictures: "withheld" }],
      ["managers only (R71)", { ...LIVE, pictures: "managers" }],
      ["empty", { ...LIVE, timesShown: 0, onScreenMs: 0, showingsTotal: 0, showings: [] }],
      ["not found", null],
    ];
    const OWN = [
      "sponsors.showings.empty", "sponsors.showings.deletedNote", "sponsors.showings.notFound", "sponsors.showings.frameAlt", "sponsors.showings.frameAltScore",
      "sponsors.showings.managersOnly",
    ] as const;
    let checked = 0;
    for (const locale of LOCALES) {
      const ui = await getDictionary(locale, "ui");
      for (const key of OWN) {
        expect(ui[key], `${locale}: ${key}`).toBeTruthy();
        if (locale !== "en") expect(ui[key], `${locale}: ${key} is translated`).not.toBe(en[key]);
      }
      for (const [name, data] of states) {
        const html = draw(data, ui, locale);
        expect(html, `${locale} ${name}: no raw key`).not.toMatch(/sponsors\.showings\.|sponsorReport\./);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * states.length);
  });
});
