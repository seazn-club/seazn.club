// The desktop pad's parts that the phone pad borrows are dressed by `data-role` (globals.css, `.phone-borrowed`). A role that no part
// carries dresses nothing, and nobody would see it here: so every role the stylesheet names is one a part draws.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { renderCandidateRow } from "../context-strip";
import { ChoiceDock, DetailDock, type DockStore } from "../detail-dock";
import type { DockSpec } from "../types";
import { parseCss, readGlobalsCss } from "./_globals-css";

const PARTS = ["guided-sheet", "swap-sheet", "action-form", "context-strip", "detail-dock", "ending-prompt"];

describe("the parts the phone pad borrows", () => {
  it("every role the phone's stylesheet dresses is drawn by one of them", () => {
    const sources = PARTS.map((file) => readFileSync(join(process.cwd(), "src/components/v2/scorepad/v3", `${file}.tsx`), "utf8")).join("\n");
    const selectors = parseCss(readGlobalsCss()).map(({ selector }) => selector).filter((selector) => selector.includes(".phone-borrowed"));
    const roles = new Set(selectors.flatMap((selector) => [...selector.matchAll(/\[data-role="([\w-]+)"\]/g)].map((m) => m[1]!)));
    for (const role of ["sheet-card", "sheet-options", "sheet-confirm", "sheet-quiet", "sheet-foot"]) expect([...roles]).toContain(role);
    for (const role of roles) expect(sources, role).toContain(`"${role}"`);
  });

  // A list with shirt numbers has the number first, so "the second word of a blocked row" is the name: it was drawn small and at the right, as the
  // reason is.
  it("in a blocked row the small words are the reason, with a shirt number or without", () => {
    const small = parseCss(readGlobalsCss()).filter(({ selector, declarations }) => selector.startsWith(".phone-borrowed button[data-blocked] >") && declarations.includes("max-width: 50%"));
    expect(small.map(({ selector }) => selector)).toEqual([".phone-borrowed button[data-blocked] > span:last-child"]);
    for (const lead of ["9", undefined]) {
      const html = renderToStaticMarkup(renderCandidateRow(["a"], { a: "Silva" }, (key) => key, () => {}, "", { a: "Sent off" }, { a: { lead } }));
      expect([...html.matchAll(/<span[^>]*>([^<]*)<\/span>/g)].map((span) => span[1])).toEqual([...(lead === undefined ? [] : [lead]), "Silva", "Sent off"]);
    }
  });

  // "Second yellow, sent off" took so much of the row in Spanish that a name beside it had room for three letters at 320.
  it("words beside a name take half of the row at most", () => {
    const html = renderToStaticMarkup(renderCandidateRow(["a"], { a: "Silva" }, (key) => key, () => {}, "", {}, { a: { lead: "9", tag: "Second yellow, sent off" } }));
    expect(html).toContain('data-candidate-tag="Second yellow, sent off"');
    const rules = parseCss(readGlobalsCss()).filter(({ selector }) => selector === ".phone-borrowed [data-candidate-tag]");
    expect(rules.map(({ declarations }) => declarations).join(";")).toContain("max-width: 50%");
  });

  it("the ways past a dock without an answer are quiet: they do not look like one", () => {
    const spec = { title: "Who won it?", chips: [{ id: "a", label: "Ada", mutate: (payload: unknown) => payload }] } as unknown as DockSpec;
    const t = (key: string) => key;
    const button = (html: string, id: string) => new RegExp(`<button[^>]*data-testid="${id}"[^>]*>`).exec(html)?.[0];
    const detail = renderToStaticMarkup(<DetailDock spec={spec} heldId="h" store={{} as DockStore} heldUntil={5000} t={t} now={() => 0} />);
    const choice = renderToStaticMarkup(<ChoiceDock spec={spec} t={t} onChoose={() => {}} onCancel={() => {}} />);
    for (const [html, id] of [[detail, "pad-send-now"], [choice, "pad-dock-cancel"]] as const) {
      expect(button(html, id), id).toContain('data-role="sheet-quiet"');
      expect(button(html, "pad-dock-chip-a"), "an answer is not").not.toContain("sheet-quiet");
    }
  });
});
