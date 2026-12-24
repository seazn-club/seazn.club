// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { readFileSync } from "node:fs";
import { BASE, check, renderedAttr } from "../harness.ts";
import { CHASE } from "../../../apps/web/src/lib/marketing/cricket-chase.ts";
import { ALTERNATIVE_PATH, COMPARE_SPREADSHEETS_PATH, FOR_INDEX_PATH, ROLE_PAGES } from "../../../apps/web/src/lib/marketing/part4-pages.ts";
import { SPORT_PAGES } from "../../../apps/web/src/lib/marketing/sport-pages.ts";
import { TOOL_PAGES } from "../../../apps/web/src/lib/marketing/tool-pages.ts";

/** The chase demo's opening score, read off the demo's own data module (`CHASE.opening`), never typed. The two separators are the
 *  two components' own: the stream tile's strip draws `runs-wkts` (the cricket broadcast design's plate, chase-stream.tsx), the
 *  signal demo's two phones draw `runs/wkts` (signal-demo.tsx). */
const OPENING = CHASE.opening;
const OPENING_STREAM_SCORE = `${OPENING.runs}-${OPENING.wkts}`;
const OPENING_SIGNAL_SCORE = `${OPENING.runs}/${OPENING.wkts}`;

/** The marketing dictionary the pricing page speaks (the smoke's `/pricing` negotiates English). The word a staff-granted row's cell says is read
 *  from it, never typed beside the page. */
const EN_MARKETING = JSON.parse(readFileSync(new URL("../../../apps/web/src/dictionaries/en/marketing.json", import.meta.url), "utf8")) as Record<string, string>;

export async function marketingSuite(): Promise<void> {
  const home = await fetch(`${BASE}/`, { redirect: "manual" });
  const html = await home.text();
  check("marketing: home 200", home.status === 200);
  // The hero's one primary since owner 2026-11-13 (Option A): the quick match start, a plain GET form (it works with no
  // script, which is all smoke reads) to the locale's setup page; the organiser's setup is a link to the locale's /start.
  // The locale is whatever `/` negotiated, so the paths match any two-letter one.
  const tagOf = (testid: string) => html.match(new RegExp(`<[a-z]+\\b[^>]*\\bdata-testid="${testid}"[^>]*>`))?.[0] ?? "";
  const qmForm = tagOf("qm-cta-form");
  check(
    "marketing: home hero quick match start is a GET to the setup page",
    qmForm.includes('method="get"') && /\baction="\/[a-z]{2}\/play"/.test(qmForm),
  );
  check("marketing: home hero sport select", /<select\b[^>]*\bname="sport"/.test(html));
  check("marketing: home hero organiser link to /start", /\bhref="\/[a-z]{2}\/start"/.test(tagOf("hero-event-link")));
  check("marketing: home hero has no funnel form", !html.includes("data-start-funnel"));
  // The competition flow under the hero (owner 2026-11-16): every step is in the server's markup, before any script (eight since live scoring and
  // streaming became separate steps, 2026-11-18).
  check("marketing: home SSR competition flow", tagOf("competition-flow") !== "" && (html.match(/\bdata-flow-step="/g) ?? []).length === 8);

  // The two doors into /start carry the sport (start wizard plan T5, T7). /play's "register to start a season" link names the
  // sport its chips chose — before any script runs, the server's default — by its key; and /start, opened by such a link,
  // renders the wizard on that sport: its chip is the checked radio in the server's markup.
  const play = await fetch(`${BASE}/en/play`);
  const playHtml = await play.text();
  check("marketing: /en/play 200", play.status === 200);
  const door = playHtml.match(/<a\b[^>]*\bdata-testid="qm-register-season"[^>]*>/)?.[0] ?? "";
  check("marketing: /en/play's season door links /start with its sport", door.includes('href="/en/start?sport='));
  const start = await fetch(`${BASE}/en/start?sport=tabletennis`);
  const startHtml = await start.text();
  check("marketing: /en/start?sport=tabletennis 200", start.status === 200);
  check("marketing: /en/start renders the wizard at its first step", startHtml.includes('data-start-wizard="true" data-step="sport"'));
  const checkedSport = [...startHtml.matchAll(/<input\b[^>]*\bname="sport"[^>]*>/g)]
    .filter((m) => /\bchecked=""/.test(m[0]))
    .map((m) => /\bvalue="([^"]*)"/.exec(m[0])?.[1]);
  check("marketing: /en/start opens on the linked sport (one checked chip: tabletennis)", JSON.stringify(checkedSport) === '["tabletennis"]');

  // Product pages wave 1 (docs/superpowers/specs/2026-11-16-product-pages-design.md). Smoke reads HTML with no JS, so
  // these prove the pages SHIP with their headline and the demo's server-rendered opening state; taps are e2e's job.
  const streaming = await fetch(`${BASE}/product/streaming`);
  const streamingHtml = await streaming.text();
  check("marketing: /product/streaming 200", streaming.status === 200);
  check("marketing: /product/streaming has its headline", streamingHtml.includes("on your stream."));
  check("marketing: /product/streaming demo renders its opening score", streamingHtml.includes(`data-testid="chase-stream-score">${OPENING_STREAM_SCORE}<`));
  const remote = await fetch(`${BASE}/product/remote-scoring`);
  const remoteHtml = await remote.text();
  check("marketing: /product/remote-scoring 200", remote.status === 200);
  check("marketing: /product/remote-scoring has its headline", remoteHtml.replace(/<[^>]+>/g, "").includes("No signal? Keep scoring."));
  check("marketing: /product/remote-scoring demo opens online with both screens level", remoteHtml.includes(`data-testid="signal-phone-score">${OPENING_SIGNAL_SCORE}<`) && remoteHtml.includes(`data-testid="signal-server-score">${OPENING_SIGNAL_SCORE}<`));
  const format = await fetch(`${BASE}/product/format`);
  const formatHtml = await format.text();
  check("marketing: /product/format 200", format.status === 200);
  check("marketing: /product/format has its headline", formatHtml.replace(/<[^>]+>/g, "").includes("fits your day."));
  check("marketing: /product/format demo renders a card per format with one Best fit", ["league", "groups-knockout", "knockout", "swiss", "double_elim"].every((f) => formatHtml.includes(`data-testid="format-card-${f}"`)) && formatHtml.split('data-best="true"').length === 2);
  const schedPage = await fetch(`${BASE}/product/scheduling`);
  const schedHtml = await schedPage.text();
  check("marketing: /product/scheduling 200", schedPage.status === 200);
  check("marketing: /product/scheduling has its headline", schedHtml.replace(/<[^>]+>/g, "").includes("a court and a time."));
  check("marketing: /product/scheduling demo renders its six cells, unpublished", schedHtml.split('data-testid="day-cell-').length - 1 === 6 && schedHtml.includes('data-published="false"'));
  const sportsIndex = await fetch(`${BASE}/sports`);
  const sportsIndexHtml = await sportsIndex.text();
  check("marketing: /sports 200", sportsIndex.status === 200);
  check("marketing: /sports has a card for each sport page", sportsIndexHtml.split('data-testid="sport-card-').length - 1 === SPORT_PAGES.length && sportsIndexHtml.includes('href="/sports/ice-hockey"'));
  const regPage = await fetch(`${BASE}/product/registration`);
  const regHtml = await regPage.text();
  check("marketing: /product/registration 200", regPage.status === 200);
  check("marketing: /product/registration demo opens with places left and both ways to enter", /data-spots-left="[1-9]/.test(regHtml) && regHtml.includes('data-act="card"') && regHtml.includes('data-act="leave"'));
  // The fees are read from the plan table: at least one row, and no unfilled placeholder.
  const regTicket = regHtml.slice(regHtml.indexOf('data-section="ticket"'), regHtml.indexOf('data-section="questions"'));
  check("marketing: /product/registration quotes a fee from the plan table", /\d\s?%/.test(regTicket.replace(/<[^>]+>/g, " ")) && !regTicket.includes("{fee}"));
  const matchDayPage = await fetch(`${BASE}/product/match-day`);
  const matchDayHtml = await matchDayPage.text();
  check("marketing: /product/match-day 200", matchDayPage.status === 200);
  check("marketing: /product/match-day has its headline", matchDayHtml.replace(/<[^>]+>/g, "").includes("one screen."));
  check("marketing: /product/match-day demo opens with one court playing and two to call", matchDayHtml.includes('data-court-state="playing"') && matchDayHtml.split('data-act="call"').length - 1 === 2);
  // The pilot pages the owner links in emails to organisers (spec 2026-12-21-pilot-badminton-landing-design.md): each answers, with the offer in its markup.
  for (const sport of ["badminton", "cricket", "football", "ice-hockey", "tennis", "table-tennis", "volleyball", "field-hockey", "online-chess"]) {
    const pilot = await fetch(`${BASE}/en/pilot/${sport}`);
    const pilotHtml = await pilot.text();
    check(`marketing: /en/pilot/${sport} 200 with the deal`, pilot.status === 200 && pilotHtml.includes('data-testid="pilot-deal"'));
  }
  // The Android app's band (spec 2026-11-25 §4): on the home page and three product pages, beside the footer's badge, in
  // the server's markup. A page outside the four has the footer's badge alone. `data-testid="` anchors on the markup:
  // the flight payload spells the same attribute with a colon.
  const playHref = 'href="https://play.google.com/store/apps/details?id=com.seazn.capture"';
  const badgesIn = (page: string) => page.split('data-testid="play-badge"').length - 1;
  for (const [path, page, headline] of [
    ["/", html, "Your Android phone is the camera and the scorer"],
    ["/product/streaming", streamingHtml, "Put the camera in your pocket"],
    ["/product/match-day", matchDayHtml, "One phone follows the court"],
    ["/product/remote-scoring", remoteHtml, "Score from the app too"],
  ] as const) {
    const band = page.match(/<section\b[^>]*\bdata-testid="app-band"[^>]*>.*?<\/section>/s)?.[0] ?? "";
    check(`marketing: ${path} has the app band, with its headline and a Play link`, band.includes(`>${headline}<`) && band.includes(playHref));
    check(`marketing: ${path} has two Play badges, the band's and the footer's`, badgesIn(page) === 2);
  }
  check("marketing: /product/format has no app band, only the footer's Play badge", !formatHtml.includes('data-testid="app-band"') && badgesIn(formatHtml) === 1);
  const sponsorPage = await fetch(`${BASE}/product/sponsoring`);
  const sponsorHtml = await sponsorPage.text();
  check("marketing: /product/sponsoring 200", sponsorPage.status === 200);
  check("marketing: /product/sponsoring has its headline", sponsorHtml.replace(/<[^>]+>/g, "").includes("pay their way."));
  check("marketing: /product/sponsoring demo opens on a draft deal with nothing showing", sponsorHtml.includes('data-deal-status="draft"') && sponsorHtml.includes('data-on-stream="false"') && !sponsorHtml.includes('data-testid="sponsor-on-page"'));
  const cricket = await fetch(`${BASE}/sports/cricket`);
  const cricketHtml = await cricket.text();
  check("marketing: /sports/cricket 200", cricket.status === 200);
  check("marketing: /sports/cricket has its headline", cricketHtml.replace(/<[^>]+>/g, "").includes("Scores every ball."));
  check("marketing: /sports/cricket demo renders all four screens", ["pad", "matchCentre", "table", "stream"].every((tile) => cricketHtml.includes(`data-testid="chase-tile-${tile}"`)));
  check("marketing: /fr/sports/cricket is French", (await (await fetch(`${BASE}/fr/sports/cricket`)).text()).replace(/<[^>]+>/g, "").includes("Marque chaque balle."));
  for (const [slug, headline, family] of [
    ["badminton", "Scores every rally.", "rally"],
    ["table-tennis", "Scores every point.", "rally"],
    ["volleyball", "Every set, point by point.", "rally"],
    ["football", "Every goal, as it goes in.", "goal"],
    ["hockey", "Every goal, every quarter.", "goal"],
    ["ice-hockey", "Every goal, every period.", "goal"],
    ["tennis", "Calls every point.", "tennis"],
  ] as const) {
    const res = await fetch(`${BASE}/sports/${slug}`);
    const html = await res.text();
    check(`marketing: /sports/${slug} 200`, res.status === 200);
    check(`marketing: /sports/${slug} has its headline`, html.replace(/<[^>]+>/g, "").includes(headline));
    check(`marketing: /sports/${slug} demo renders all four screens`, ["pad", "matchCentre", "table", "stream"].every((tile) => html.includes(`data-testid="${family}-tile-${tile}"`)));
  }
  check("marketing: /sports/notasport (no such page) 404", (await fetch(`${BASE}/sports/notasport`)).status === 404);

  // The recorded scheduler runs load in the browser when scrolled near, so with no JS the page carries only their
  // placeholder. Full value and closing quote: React serialises an omitted prop as `"$undefined"`.
  check("marketing: /product/scheduling carries the recorded-runs placeholder", schedHtml.includes('data-runs="waiting"'));
  // Deleted 2026-11-16, no redirects.
  for (const gone of ["/scheduling", "/formats", "/discover", "/discover/cricket", "/use-cases/clubs"]) {
    check(`marketing: ${gone} is gone (404)`, (await fetch(`${BASE}${gone}`, { redirect: "manual" })).status === 404);
  }
  const liveRes = await fetch(`${BASE}/live`);
  const liveHtml = await liveRes.text();
  check("marketing: /live 200", liveRes.status === 200);
  check("marketing: /live has its headline", liveHtml.replace(/<[^>]+>/g, "").includes("Live now."));
  check("marketing: /live does not link to the deleted directory", !liveHtml.includes('href="/discover') && !liveHtml.includes("/en/discover"));

  // R14 (entitlements v18 W3) — the /pricing box-office redesign. Coarse HTML
  // checks only (no JS runs here); the figures and copy are pinned by
  // pricing-page.test.tsx and pricing-v18.spec.ts, which is where that job
  // belongs. This is the "did the page even ship" net.
  const pricing = await fetch(`${BASE}/pricing`);
  const phtml = await pricing.text();
  check("pricing: 200", pricing.status === 200);
  check("pricing: sport rail shipped", renderedAttr(phtml, "data-pricing-rail"));
  // W3 fix round 2, item 5: carrom folded into "Board games" — nine slots,
  // never its own. See lib/pricing-rail.ts's PRICING_RAIL_COVERAGE.
  for (const sport of [
    "football", "cricket", "tennis", "badminton", "tabletennis",
    "volleyball", "hockey", "icehockey", "boardgame",
  ]) {
    check(`pricing: rail slot ${sport}`, phtml.includes(`data-rail-sport="${sport}"`));
  }
  check("pricing: no rail slot for carrom", !phtml.includes('data-rail-sport="carrom"'));
  check("pricing: rail foot line shipped", renderedAttr(phtml, "data-rail-footer"));
  check("pricing: no rail slot for generic", !phtml.includes('data-rail-sport="generic"'));
  check("pricing: Event Pass ticket stub shipped", renderedAttr(phtml, "data-pass-stub"));
  check(
    "pricing: comparison table columns are community/event_pass/pro, no event_pass_l",
    phtml.includes('data-pricing-column="community"') &&
      phtml.includes('data-pricing-column="event_pass"') &&
      phtml.includes('data-pricing-column="pro"') &&
      !phtml.includes('data-pricing-column="event_pass_l"'),
  );
  check("pricing: 320 accordion shipped", renderedAttr(phtml, "data-pricing-accordion"));
  check("pricing: no retired 'Pro Plus' copy", !phtml.includes("Pro Plus"));
  // W3 fix round 2, item 2: one sellable rung leaves no L to contrast
  // against — "Size M" / "Event Pass M" are gone from every selling surface.
  check("pricing: no 'Size M' / 'Event Pass M' rung suffix", !phtml.includes("Event Pass M"));
  // W3 fix round 2, item 3: the row no plan grants routes to Contact-us
  // rather than reading as a flat "no". Plan-limits PR 5: the cell says the dictionary's "Contact us" and IS a link to the contact page's
  // "other" topic (the same one the upgrade gate and billing/plans.md send this request to), so the check reads the anchors, not a bare word.
  const contactUs = EN_MARKETING["pricing.matrix.contactUs"];
  const routed = [...phtml.matchAll(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
    .filter((m) => m[1] === "/contact?topic=other" && m[2].replace(/<[^>]+>/g, "").trim() === contactUs);
  check("pricing: the row no plan grants carries its routing note", typeof contactUs === "string" && contactUs.length > 0 && routed.length > 0);
  // W3 fix round 2, item 6: the dedicated Platform fee FAQ entry.
  check(
    "pricing: dedicated Platform fee FAQ entry shipped",
    phtml.includes("platform fee") && phtml.includes("on top of"),
  );

  // Free format tools (/tools and /tools/[tool]) + stateless draw endpoint.
  const toolsIdx = await fetch(`${BASE}/tools`);
  const toolsIdxHtml = await toolsIdx.text();
  check("marketing: /tools 200", toolsIdx.status === 200);
  check(
    "marketing: /tools links every tool page",
    TOOL_PAGES.every((slug) => toolsIdxHtml.includes(`data-testid="tool-index-card-${slug}"`)),
  );
  for (const [slug, testid] of [
    ["bracket-generator", "bracket-tool"],
    ["round-robin-generator", "rr-tool"],
    ["swiss-pairing", "swiss-tool"],
    ["americano-generator", "americano-tool"],
  ] as const) {
    const res = await fetch(`${BASE}/tools/${slug}`);
    const thtml = await res.text();
    check(`marketing: /tools/${slug} 200`, res.status === 200);
    check(`marketing: /tools/${slug} renders SSR draw`, thtml.includes(`data-testid="${testid}"`));
  }
  check("marketing: /tools/notatool 404", (await fetch(`${BASE}/tools/notatool`)).status === 404);
  const drawRes = await fetch(`${BASE}/api/public/tools/draw`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tool: "bracket-generator", variant: "single", entrants: ["A", "B", "C", "D"] }),
  });
  const drawBody = (await drawRes.json()) as { matchCount?: number };
  check("marketing: POST /api/public/tools/draw 200", drawRes.status === 200 && drawBody.matchCount === 3);
  const badDrawRes = await fetch(`${BASE}/api/public/tools/draw`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ tool: "bracket-generator", entrants: ["OnlyOne"] }),
  });
  check("marketing: POST /api/public/tools/draw 400 on < 2 entrants", badDrawRes.status === 400);

  // /sitemap.xml assertions live in sitemapSuite so marketingSuite never warms the 1h sitemap cache prematurely.
  const robotsTxt = await (await fetch(`${BASE}/robots.txt`)).text();
  check("marketing: robots.txt allows /tools/", robotsTxt.includes("/tools/"));

  // Part 4 landing pages: /for hub, 6 organiser role pages, and /compare/spreadsheets.
  const forIndexRes = await fetch(`${BASE}/en${FOR_INDEX_PATH}`);
  const forIndexHtml = await forIndexRes.text();
  check("marketing: /en/for 200", forIndexRes.status === 200);
  check(
    "marketing: /en/for links all 6 roles and spreadsheets comparison",
    ROLE_PAGES.every((role) => forIndexHtml.includes(`data-testid="role-card-${role}"`)) &&
      forIndexHtml.includes('data-testid="role-card-compare"'),
  );
  for (const role of ROLE_PAGES) {
    const res = await fetch(`${BASE}/en${FOR_INDEX_PATH}/${role}`);
    const body = await res.text();
    const ticket = body.slice(body.indexOf('data-section="ticket"'), body.indexOf('data-section="club"'));
    check(`marketing: /en/for/${role} 200`, res.status === 200);
    check(
      `marketing: /en/for/${role} renders RoleDemo and quotes live fees`,
      body.includes('data-testid="role-demo"') &&
        ticket.length > 0 &&
        /\d\s?%/.test(ticket.replace(/<[^>]+>/g, " ")) &&
        !ticket.includes("{fee}") &&
        !ticket.includes("{divs}") &&
        !ticket.includes("{entrants}"),
    );
  }
  const compareRes = await fetch(`${BASE}/en${COMPARE_SPREADSHEETS_PATH}`);
  const compareHtml = await compareRes.text();
  check("marketing: /en/compare/spreadsheets 200", compareRes.status === 200);
  check(
    "marketing: /en/compare/spreadsheets renders CompareDemo",
    compareHtml.includes('data-testid="compare-demo"') && compareHtml.includes('data-testid="compare-tab-draw"'),
  );
  for (const tool of ["challonge", "tournify", "tournament-software"]) {
    const altRes = await fetch(`${BASE}/en${ALTERNATIVE_PATH}/${tool}`);
    const altHtml = await altRes.text();
    check(`marketing: /en/alternative/${tool} 200 with the comparison table`, altRes.status === 200 && altHtml.includes('data-testid="alternative-table"'));
  }
  check("marketing: /en/for/bad-role 404", (await fetch(`${BASE}/en/for/bad-role`)).status === 404);
}
