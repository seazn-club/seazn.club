// Reading the cricket design's static markup (vitest is `environment: "node"`: no DOM, so no parser — this walks the
// string `renderToStaticMarkup` produced, which is well-formed by construction).

const VOID = new Set(["img", "br", "hr", "input", "meta", "link", "source"]);
const TAG = /<(\/?)([a-zA-Z][\w-]*)\b[^>]*?(\/?)>/g;

/** The element whose open tag starts at `start` (the index of its `<`), whole. */
export function outerAt(html: string, start: number): string {
  TAG.lastIndex = start;
  const first = TAG.exec(html);
  if (first === null || first.index !== start) throw new Error(`no tag at ${start}: ${html.slice(start, start + 60)}`);
  const name = first[2]!.toLowerCase();
  if (VOID.has(name) || first[3] === "/") return first[0];
  let depth = 1;
  for (let m = TAG.exec(html); m !== null; m = TAG.exec(html)) {
    if (m[2]!.toLowerCase() !== name || m[3] === "/") continue;
    depth += m[1] === "/" ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  throw new Error(`unclosed <${name}> at ${start}`);
}

/** Every element carrying `data-testid="<id>"`, outer markup, in document order. */
export function byTestId(html: string, id: string): string[] {
  const out: string[] = [];
  const needle = `data-testid="${id}"`;
  for (let at = html.indexOf(needle); at >= 0; at = html.indexOf(needle, at + needle.length)) {
    out.push(outerAt(html, html.lastIndexOf("<", at)));
  }
  return out;
}

/** Exactly one element with that test id (a guard: zero or two is a failure, never a silent first pick). */
export function oneByTestId(html: string, id: string): string {
  const all = byTestId(html, id);
  if (all.length !== 1) throw new Error(`expected one [data-testid="${id}"], found ${all.length}`);
  return all[0]!;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** The text a viewer reads: tags dropped, entities decoded, whitespace collapsed. */
export function textOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e] ?? m),
    )
    .replace(/\s+/g, " ")
    .trim();
}

/** The class list of an element's own open tag. */
export function classesOf(outer: string): string[] {
  const open = outer.slice(0, outer.indexOf(">") + 1);
  return (/\sclass="([^"]*)"/.exec(open)?.[1] ?? "").split(/\s+/).filter((c) => c !== "");
}

/** An attribute of an element's own open tag (`undefined` when absent). */
export function attrOf(outer: string, name: string): string | undefined {
  const open = outer.slice(0, outer.indexOf(">") + 1);
  return new RegExp(`\\s${name}="([^"]*)"`).exec(open)?.[1];
}
