// The time zone note's first paint (batch Task 16): the server and the browser's hydration pass render the SAME markup, which asks
// with "Choose another" alone - the browser's zone is only known in the browser, so "Use <zone>" appears after hydration. Node, no DOM.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { OrgTimeZoneNote } from "@/components/org-time-zone-note";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const render = (example: string | null) =>
  renderToStaticMarkup(
    <DictProvider dict={uiEn as unknown as Dict} locale="en">
      <OrgTimeZoneNote orgId="org-1" example={example} />
    </DictProvider>,
  );

describe("OrgTimeZoneNote", () => {
  it("asks in plain words and offers only the chooser until the browser's zone is known", () => {
    const html = render("2027-01-16T09:00:00.000Z");
    expect(html).toContain(uiEn["timezone.note.title"]);
    expect(html).toContain(uiEn["timezone.note.body"]);
    expect(html).toContain(uiEn["timezone.note.other"]);
    expect(html, "no 'Use <zone>' button before the browser says which zone it is in").not.toContain('data-testid="time-zone-note-use"');
    // The polite live region is in the page from the first paint and says nothing on arrival; it speaks only once a step changes.
    expect(html).toMatch(/<p role="status" aria-live="polite"[^>]*data-testid="time-zone-note-status"[^>]*><\/p>/);
  });
});
