// `Hint`: a label with a note, on /pricing. The note is the owner's "explanation bubble": it opens on hover and on keyboard focus, on a
// tap on a phone (a second tap closes it) and closes on Escape. `apps/web` vitest is node-only, so the opening is the e2e's
// (`e2e/pricing-v18.spec.ts`) and the placement and press rules are `hint-state.test.ts`'s; what a server render CAN prove, and what
// search engines and screen readers get without any script, is proved here: the note is in the markup, the label is a real
// button, and the button names the note as its description.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Hint } from "../hint";

const NOTE = "Each extra organisation costs no more than half the base rate";
const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

describe("Hint, server-rendered", () => {
  const html = renderToStaticMarkup(<Hint note={NOTE}>Organisations on one bill</Hint>);
  const button = /<button\b[^>]*>/.exec(html)?.[0] ?? "";
  const bubble = /<span\b[^>]*role="tooltip"[^>]*>/.exec(html)?.[0] ?? "";

  it("renders the label as a real button, in the page's tab order", () => {
    expect(button, "a <button> is in the markup").not.toBe("");
    expect(attr(button, "type"), "a plain button, never a submit").toBe("button");
    expect(attr(button, "tabindex"), "no tabindex that takes it out of the tab order").not.toBe("-1");
    expect(html).toMatch(/<button\b[^>]*>Organisations on one bill<\/button>/);
  });

  it("keeps the note in the markup for search engines and screen readers, closed", () => {
    expect(bubble, "the note's element is in the markup").not.toBe("");
    expect(html).toContain(NOTE);
    expect(attr(bubble, "data-open")).toBe("false");
  });

  it("wires the button to the note with aria-describedby, and the id resolves to the element that holds the note", () => {
    const id = attr(button, "aria-describedby");
    expect(id, "aria-describedby on the button").toBeTruthy();
    expect(attr(bubble, "id"), "the same id on the note").toBe(id);
    // Exactly one element carries it, and the note text is inside THAT element.
    expect(html.split(`id="${id}"`).length - 1).toBe(1);
    const at = html.indexOf(`id="${id}"`);
    const open = html.lastIndexOf("<span", at);
    expect(html.slice(open, html.indexOf("</span>", at))).toContain(NOTE);
  });

  it("hides a closed note by visually hiding it, never by display:none, visibility:hidden or the hidden attribute", () => {
    // Content a stylesheet removes from the page is content a crawler and a reader may not get; a visually hidden node is still text.
    const cls = (attr(bubble, "class") ?? "").split(/\s+/);
    expect(cls, "closed: visually hidden").toContain("sr-only");
    for (const gone of ["hidden", "invisible", "max-md:hidden", "md:hidden"]) expect(cls, gone).not.toContain(gone);
    expect(bubble, "no hidden attribute").not.toMatch(/\shidden(=|\s|>)/);
    expect(bubble, "no inline display:none").not.toMatch(/display:\s*none/);
  });

  it("is read once by a screen reader: the visually hidden note is aria-hidden, and aria-describedby is what supplies it", () => {
    // `sr-only` keeps the text in the page for crawlers, but a reader walking the page would meet it a second time, right after the
    // label that already names it. aria-hidden takes it out of the reading order; a description reference still reaches a hidden node,
    // so the button keeps its description (the next assertion pairs with this one: hiding the note must not unwire it).
    expect(attr(bubble, "aria-hidden"), "the closed note is aria-hidden").toBe("true");
    const id = attr(button, "aria-describedby");
    expect(id, "and the button still names it").toBeTruthy();
    expect(attr(bubble, "id")).toBe(id);
    // The text stays in the markup, inside the aria-hidden node.
    expect(html).toContain(NOTE);
  });

  it("gives two hints on one page two different ids (a table row and its phone twin must not share one)", () => {
    const two = renderToStaticMarkup(
      <>
        <Hint note={NOTE}>One</Hint>
        <Hint note={NOTE}>Two</Hint>
      </>,
    );
    const ids = [...two.matchAll(/aria-describedby="([^"]+)"/g)].map((m) => m[1]!);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size, "two distinct ids").toBe(2);
  });

  it("is never rendered for an empty note: a label with nothing to say is a plain label", () => {
    expect(renderToStaticMarkup(<Hint note="">Plain</Hint>)).toBe("Plain");
  });
});
