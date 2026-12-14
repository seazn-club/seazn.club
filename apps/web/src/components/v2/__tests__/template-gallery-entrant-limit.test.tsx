// Plan limits PR 4, D8 (#318): a template drawn for more places than the plan holds says so on its card BEFORE it is picked, and again in
// its sheet, with the figure the page read from the plan table. A template creates no entrant, so nothing is created past the limit;
// what was missing was the sentence (Grand Slam's 128 draw read as available on Community, which holds 16, and on Pro, which holds 64).
//
// The drawn fields are read from the catalogue's JSON FILES on disk, never through the code under test; the limits are the owner's
// decision of 2026-12-13 (Community 16, Pro 64, Event Pass 128), the figures a page would hand down from `getLimit`. A second set of
// cases drives the unresolved any-sport template, whose field is chosen in its sheet: its card states no draw and so no line.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { TEMPLATE_CATALOG } from "@/server/templates/catalog";
import { TemplateDetailSheet, TemplateGallery } from "../template-gallery";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/o/org/c/new",
}));

const CATALOGUE_DIR = join(process.cwd(), "src/server/templates/catalog");
/** The owner's decision, 2026-12-13: places per division on Community, Pro and the Event Pass. */
const LIMITS = { community: 16, pro: 64, event_pass: 128 } as const;

interface RawDivision {
  entrantCount: number;
  entrantCountOptions?: number[];
  sportKey?: string;
}
/** Each template's largest FIXED draw, from the file: an any-sport division (`sportKey: "any"`: it names no sport, its field is the sheet's choice) states none. */
const fixedDraw = new Map<string, number | null>();
for (const file of readdirSync(CATALOGUE_DIR).filter((f) => f.endsWith(".json"))) {
  const raw = JSON.parse(readFileSync(join(CATALOGUE_DIR, file), "utf8")) as { key: string; divisions: RawDivision[] };
  const fixed = raw.divisions.filter((d) => d.sportKey !== "any");
  fixedDraw.set(raw.key, fixed.length === 0 ? null : Math.max(...fixed.map((d) => d.entrantCount)));
}

function gallery(entrantCap: number | null, viewerPlan: ViewerPlan = "community"): string {
  return renderToStaticMarkup(
    <DictProvider locale="en" dict={enUi as unknown as Dict}>
      <TemplateGallery
        orgSlug="org"
        orgId="org-1"
        templates={TEMPLATE_CATALOG}
        sports={[]}
        entrantCap={entrantCap}
        publicDashboardUpgrade={null}
        publicSlots={null}
        viewerPlan={viewerPlan}
      />
    </DictProvider>,
  );
}

/** The card's own markup: from its testid to the end of its button. */
function cardOf(html: string, key: string): string {
  const at = html.indexOf(`data-testid="template-card-${key}"`);
  expect(at, `the card for ${key} is rendered`).toBeGreaterThan(-1);
  return html.slice(at, html.indexOf("</button>", at));
}

describe("the template cards say a draw the plan cannot hold, before it is picked", () => {
  it("premise: every catalogue file was read, and the catalogue holds draws on both sides of each limit", () => {
    expect(fixedDraw.size, "the catalogue's files").toBe(TEMPLATE_CATALOG.length);
    expect(fixedDraw.get("slam128"), "the Grand Slam is drawn for 128").toBe(128);
    for (const limit of Object.values(LIMITS).slice(0, 2)) {
      const draws = [...fixedDraw.values()].filter((d): d is number => d !== null);
      expect(draws.some((d) => d > limit), `a template above ${limit}`).toBe(true);
      expect(draws.some((d) => d <= limit), `a template within ${limit}`).toBe(true);
    }
  });

  it("each card carries its line exactly when its fixed draw is above the limit, on every plan's limit (swept)", () => {
    let cards = 0;
    let withLine = 0;
    let withoutLine = 0;
    for (const [plan, cap] of Object.entries(LIMITS)) {
      const html = gallery(cap);
      for (const t of TEMPLATE_CATALOG) {
        const draw = fixedDraw.get(t.key) ?? null;
        const card = cardOf(html, t.key);
        const over = draw !== null && draw > cap;
        expect(card.includes('data-testid="template-card-over-limit"'), `${plan} (${cap}) / ${t.key} (draw ${draw})`).toBe(over);
        if (over) {
          // The sentence names the plan's figure and the draw, each as the figure itself.
          expect(card, `${plan}/${t.key} names the limit`).toContain(`${cap} teams or players per division`);
          expect(card, `${plan}/${t.key} names the draw`).toContain(`This draw is for ${draw}.`);
          withLine++;
        } else withoutLine++;
        cards++;
      }
    }
    console.log(`template-gallery-entrant-limit cards checked=${cards} (with the line ${withLine}, without ${withoutLine})`);
    expect(cards, "anti-vacuity: nine cards on each of three limits").toBe(TEMPLATE_CATALOG.length * 3);
    expect(withLine, "anti-vacuity: the line was drawn").toBeGreaterThan(0);
    expect(withoutLine, "and left off a card that fits").toBeGreaterThan(0);
  });

  it("the Grand Slam says it on Community and on Pro, and on neither once the pass's 128 holds it", () => {
    expect(cardOf(gallery(LIMITS.community), "slam128")).toContain('data-testid="template-card-over-limit"');
    expect(cardOf(gallery(LIMITS.pro), "slam128")).toContain('data-testid="template-card-over-limit"');
    expect(cardOf(gallery(LIMITS.event_pass), "slam128")).not.toContain("template-card-over-limit");
  });

  it("no limit (null: none, or not read) draws no line on any card", () => {
    expect(gallery(null)).not.toContain("template-card-over-limit");
  });

  it("an any-sport template states no draw on its card, so no line, whatever the limit", () => {
    const anySport = TEMPLATE_CATALOG.filter((t) => fixedDraw.get(t.key) === null);
    expect(anySport.length, "anti-vacuity: the catalogue has an any-sport template").toBeGreaterThan(0);
    for (const t of anySport) expect(cardOf(gallery(2), t.key)).not.toContain("template-card-over-limit");
  });
});

describe("the sheet repeats it where the template is created", () => {
  const slam = TEMPLATE_CATALOG.find((t) => t.key === "slam128")!;
  const sheet = (entrantCap: number | null, viewerPlan: ViewerPlan = "community") =>
    renderToStaticMarkup(
      <DictProvider locale="en" dict={enUi as unknown as Dict}>
        <TemplateDetailSheet
          orgSlug="org"
          template={slam}
          sports={[]}
          entrantCap={entrantCap}
          onClose={() => undefined}
          publicDashboardUpgrade={null}
          viewerPlan={viewerPlan}
        />
      </DictProvider>,
    );

  it("names the limit and the draw on Community and Pro, keeps the create button, and says nothing at the pass's limit", () => {
    for (const cap of [LIMITS.community, LIMITS.pro]) {
      const html = sheet(cap);
      expect(html, `limit ${cap}`).toContain('data-testid="template-detail-over-limit"');
      expect(html).toContain(`${cap} teams or players per division`);
      expect(html).toContain("This draw is for 128.");
      expect(html, "the create is not taken away: nothing is created past a limit, a template makes no entrant").toContain('data-testid="template-detail-submit"');
    }
    expect(sheet(LIMITS.event_pass)).not.toContain("template-detail-over-limit");
    expect(sheet(null)).not.toContain("template-detail-over-limit");
  });
});

// Plan limits PR 4, D8 fix 1 (review M3): the line named the limit and the draw and stopped, so a Pro organisation read a refusal with no
// next step (and Community's would have been "Go Pro" had it named one). It now ends in the one rule every refusal at this limit reads
// (`limitStep`): Community is pointed at what holds more, Pro at the Event Pass (a pass is bought per competition, so it is still the way
// on from here), and an organisation with nothing above it at the "contact us" line. The sentences are read from the dictionary, never typed.
describe("the line ends in the next step for the viewer's plan", () => {
  const ui = enUi as Record<string, string>;
  const slam = TEMPLATE_CATALOG.find((t) => t.key === "slam128")!;
  const sheet = (cap: number | null, viewerPlan: ViewerPlan) =>
    renderToStaticMarkup(
      <DictProvider locale="en" dict={enUi as unknown as Dict}>
        <TemplateDetailSheet orgSlug="org" template={slam} sports={[]} entrantCap={cap} onClose={() => undefined} publicDashboardUpgrade={null} viewerPlan={viewerPlan} />
      </DictProvider>,
    );
  const cases: [ViewerPlan, number, string][] = [
    ["community", LIMITS.community, ui["templates.gallery.overLimit.stepUpgrade"]!],
    ["pro", LIMITS.pro, ui["templates.gallery.overLimit.stepPass"]!],
    ["enterprise", LIMITS.pro, ui["limitStep.contact"]!],
  ];

  it("the card and the sheet both end in it: Community the plan, Pro the Event Pass, Enterprise a conversation, never the other plan's step", () => {
    const every = new Set(cases.map(([, , step]) => step));
    expect(every.size, "premise: three different sentences").toBe(3);
    let checked = 0;
    for (const [plan, cap, step] of cases) {
      const card = cardOf(gallery(cap, plan), "slam128");
      const sheetHtml = sheet(cap, plan);
      for (const [where, html] of [["card", card], ["sheet", sheetHtml]] as const) {
        expect(html, `${plan} ${where}: ends in its own step`).toContain(step);
        for (const other of every) if (other !== step) expect(html, `${plan} ${where}: not another plan's step`).not.toContain(other);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: three plans, card and sheet").toBe(6);
  });

  it("a card that fits (or no limit) says no step at all", () => {
    const html = gallery(LIMITS.event_pass, "pro");
    expect(html).not.toContain(ui["templates.gallery.overLimit.stepPass"]!);
    expect(html).not.toContain(ui["templates.gallery.overLimit.stepUpgrade"]!);
    expect(gallery(null, "pro")).not.toContain(ui["templates.gallery.overLimit.stepPass"]!);
  });
});
