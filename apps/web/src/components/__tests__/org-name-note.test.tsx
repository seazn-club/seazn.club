// The banner that asks an organisation for its name (org-name banner, spec 2026-12-21), first paint. Node, no DOM: the flow itself
// (Save moves to the new address, Keep removes it for good) is e2e/org-name-note.spec.ts.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { OrgNameNote } from "@/components/org-name-note";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));

describe("OrgNameNote", () => {
  it("names the organisation, says who sees it, and offers a labelled field, Save name and Keep this name", () => {
    const html = renderToStaticMarkup(
      <DictProvider dict={uiEn as unknown as Dict} locale="en">
        <OrgNameNote orgId="org-1" orgSlug="my-organization" name="My organization" />
      </DictProvider>,
    );
    expect(html).toContain("Your organisation is called “My organization”");
    expect(html).toContain(uiEn["org.nameNote.body"]);
    // The field is labelled and holds the current name; Save waits for a different one.
    expect(html).toMatch(/<label[^>]*for="org-name-note-input"[^>]*>Organisation name<\/label>/);
    expect(html).toMatch(/<input[^>]*id="org-name-note-input"[^>]*value="My organization"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*data-testid="org-name-note-save"[^>]*>Save name<\/button>/);
    expect(html).toMatch(/<button[^>]*data-testid="org-name-note-keep"[^>]*>Keep this name<\/button>/);
    // Polite and in the page from the first paint, silent on arrival (the time zone note's rule).
    expect(html).toMatch(/<p role="status" aria-live="polite"[^>]*data-testid="org-name-note-status"[^>]*><\/p>/);
  });
});
