// Reading the channel's static markup in tests: the elements, their attributes and inline styles, and the bracket's tiles.

export const text = (markup: string) =>
  markup
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The markup of each element carrying `data-testid="id"`, to its matching close. */
export function elements(markup: string, id: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<([a-z0-9]+)[^>]*data-testid="${id}"[^>]*>`, "g");
  for (let m = open.exec(markup); m !== null; m = open.exec(markup)) {
    const tag = m[1]!;
    const step = new RegExp(`<${tag}[\\s>/]|</${tag}>`, "g");
    step.lastIndex = m.index + 1;
    let depth = 1;
    let end = markup.length;
    for (let s = step.exec(markup); s !== null; s = step.exec(markup)) {
      depth += s[0].startsWith("</") ? -1 : 1;
      if (depth === 0) {
        end = s.index + s[0].length;
        break;
      }
    }
    out.push(markup.slice(m.index, end));
  }
  return out;
}
export const attr = (element: string, name: string) => new RegExp(`^<[^>]*\\s${name}="([^"]*)"`).exec(element)?.[1];
export const styleOf = (element: string, prop: string) => new RegExp(`(?:^|;)${prop}:([^;]+)`).exec(attr(element, "style") ?? "")?.[1];
export const pct = (element: string, prop: string) => Number(/(-?[\d.]+)%/.exec(styleOf(element, prop) ?? "")?.[1] ?? NaN);
export const tilesOf = (markup: string) => [...elements(markup, "slide-node"), ...elements(markup, "slide-reset-if-needed")];
export const tileOf = (markup: string, id: string) => tilesOf(markup).find((t) => attr(t, "data-fixture") === id);
export const columnsAcross = (markup: string) => new Set(tilesOf(markup).map((t) => styleOf(t, "left"))).size;
