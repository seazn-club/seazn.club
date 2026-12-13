/**
 * The match page's court card, read from its server HTML. `<script>` blocks go first: the page hands the whole public dictionary to its client
 * component, so every status word is in the body whatever the card says, and a plain search of the body passes for any match.
 */
export function courtCard(body: string): { drawn: boolean; statusLine: string | null } {
  const markup = body.replace(/<script\b[\s\S]*?<\/script>/g, "");
  const line = /<p data-testid="mc-status-line"[^>]*>([\s\S]*?)<\/p>/.exec(markup);
  return {
    drawn: markup.includes('data-testid="mc-court-card"'),
    statusLine: line === null ? null : line[1].replace(/<!--[\s\S]*?-->|<[^>]*>/g, "").trim(),
  };
}
