/**
 * The markup of the `<div>` carrying `data-testid="<testid>"`, from its opening tag to its OWN matching `</div>` (nested divs balanced) - never what follows
 * it. The division page renders the title banner straight above its Tabs, which name the finalists too, so a fixed-length slice from the testid reads the Tabs
 * as part of the banner. "" when the testid is absent, is not on a div, or the div never closes.
 */
export function divWithTestId(body: string, testid: string): string {
  const at = body.indexOf(`data-testid="${testid}"`);
  if (at < 0) return "";
  const start = body.lastIndexOf("<div", at);
  // the attribute must sit inside that opening tag: a `>` between them means the testid is on some other element
  if (start < 0 || body.slice(start, at).includes(">")) return "";
  const tag = /<div\b|<\/div>/g;
  tag.lastIndex = start;
  let depth = 0;
  for (let m = tag.exec(body); m !== null; m = tag.exec(body)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return body.slice(start, m.index + m[0].length);
  }
  return "";
}
