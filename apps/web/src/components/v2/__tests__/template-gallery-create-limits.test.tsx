// #319: the create-competition gallery says what the create would refuse BEFORE the form. Two things the page hands it: the active-competition
// limit (every create, template or blank, would be refused: cards go off and the reason is stated once), and the template locks (a card says
// the plan does not include its format, and its sheet opens on the paywall with the create off). Nothing is refused here: the write
// stays the authority; this reflects what it will answer. Strings are read from the dictionary, never typed; the markup is the real tree.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { featureReason } from "@/lib/feature-copy";
import { TEMPLATE_CATALOG } from "@/server/templates/catalog";
import { TemplateDetailSheet, TemplateGallery } from "../template-gallery";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/o/org/c/new",
}));

const ui = enUi as Record<string, string>;
const LOCKED = "americano-night";

function gallery(props: { createLimit?: { used: number; max: number } | null; templateLocks?: Record<string, string> }): string {
  return renderToStaticMarkup(
    <DictProvider locale="en" dict={enUi as unknown as Dict}>
      <TemplateGallery orgSlug="org" orgId="org-1" templates={TEMPLATE_CATALOG} sports={[]} publicDashboardUpgrade={null} publicSlots={null} viewerPlan="community" {...props} />
    </DictProvider>,
  );
}
/** The card's whole button, from its opening tag (where `disabled` is written) to its end. */
function cardOf(html: string, key: string): string {
  const at = html.indexOf(`data-testid="template-card-${key}"`);
  expect(at, `the card for ${key} is rendered`).toBeGreaterThan(-1);
  return html.slice(html.lastIndexOf("<button", at), html.indexOf("</button>", at));
}
const isDisabled = (button: string): boolean => /^<button[^>]*\sdisabled(=""|\s|>)/.test(button);

describe("the create gallery says what the plan would refuse (#319)", () => {
  it("a locked template's card says so and no other card does; the sheet opens on the paywall with the create off", () => {
    expect(TEMPLATE_CATALOG.some((t) => t.key === LOCKED), "premise: the locked template is in the catalogue").toBe(true);
    const html = gallery({ templateLocks: { [LOCKED]: "formats.advanced" } });
    expect(cardOf(html, LOCKED)).toContain(ui["templates.gallery.locked"]!);
    let others = 0;
    for (const t of TEMPLATE_CATALOG.filter((x) => x.key !== LOCKED)) {
      expect(cardOf(html, t.key), t.key).not.toContain("template-card-locked");
      others++;
    }
    expect(others, "anti-vacuity: the other cards were checked").toBe(TEMPLATE_CATALOG.length - 1);
    expect(isDisabled(cardOf(html, LOCKED)), "a lock is not a block: the card can still be opened to read why").toBe(false);

    const template = TEMPLATE_CATALOG.find((t) => t.key === LOCKED)!;
    const sheet = renderToStaticMarkup(
      <DictProvider locale="en" dict={enUi as unknown as Dict}>
        <TemplateDetailSheet orgSlug="org" template={template} sports={[]} lock="formats.advanced" onClose={() => undefined} publicDashboardUpgrade={null} viewerPlan="community" />
      </DictProvider>,
    );
    expect(sheet).toContain(featureReason("formats.advanced"));
    const submit = sheet.slice(sheet.lastIndexOf("<button", sheet.indexOf('data-testid="template-detail-submit"')));
    expect(isDisabled(submit), "the create is off while the paywall stands").toBe(true);
  });

  it("at the active-competition limit the reason is said once with its figures, and every card and the blank start are off", () => {
    const html = gallery({ createLimit: { used: 7, max: 7 } });
    expect(html).toContain('data-testid="template-create-blocked"');
    expect(html).toContain("Active competitions: 7 of 7.");
    expect(html.split('data-testid="template-create-blocked"').length - 1, "the reason is stated once").toBe(1);
    for (const t of TEMPLATE_CATALOG) expect(isDisabled(cardOf(html, t.key)), t.key).toBe(true);
    const blankAt = html.indexOf('data-testid="template-start-blank"');
    expect(isDisabled(html.slice(html.lastIndexOf("<button", blankAt), html.indexOf("</button>", blankAt))), "the blank start").toBe(true);
  });

  it("with room left, and no locks, the gallery is as it was: no notice, no line, no disabled card", () => {
    const html = gallery({});
    expect(html).not.toContain("template-create-blocked");
    expect(html).not.toContain("template-card-locked");
    for (const t of TEMPLATE_CATALOG) expect(isDisabled(cardOf(html, t.key)), t.key).toBe(false);
  });
});
