// Per-sport overlay PR 2, T9 Step 5b (R62) - THE LANGUAGE SWEEP ON THE REAL PAGE. Run by CI only (a spec outside e2e/mobile/ runs in
// the desktop project; the overlay is a 16:9 canvas, never a phone layout).
//
// R62: "Every overlay word is in the org's language - the page's locale is the org's `default_locale` (the existing `?lang=`
// override stays)". The sweep opens the SERVED page, on the phone door first (R53) - a fixture's `host=phone` page reads its org off
// the base tables, uncached, so flipping `default_locale` between loads is read at once - for an org whose `default_locale` is es,
// then fr, then nl, and once more with `?lang=nl` overriding an es org. For each condition it reads the DOM text of every state the
// walkthrough reaches on that page - a cricket fixture's steady strip, its END OF OVER card on air, and an unstarted fixture's
// Starting soon scene (its OUT panel is also put on air, as a render check only: it carries no word the locales spell differently) -
// and checks it against THE DICTIONARIES THEMSELVES (`src/dictionaries/*/public.json`, never a table typed
// here): every `overlay.*` value of the English dictionary that the condition's locale words differently must be ABSENT from the
// DOM once the locale's own strings are taken out of it, and the locale's own words must be PRESENT (the positive pair, and the
// anti-vacuity gate: a locale for which the page rendered none of its own words, or a sweep that compared no keys, is a failure).
// Names, numbers and codes (the values the locale spells like English: "OV", "RRR", "LBW") are excluded by construction - the key
// is judged only where the two dictionaries differ.
//
// THE MUTANT, reasoned (the specs here are CI-run): the page's locale read as `en` regardless of the org - the overlay page's
// `toLocale(lang ?? org.default_locale)` replaced by `"en"` - renders English on every condition, so for each of the four the
// positive pair finds none of the locale's words (`found` 0) and the English values survive in the DOM (`leaks` > 0): the sweep
// dies on its first condition.
import { expect, test, type Page } from "@playwright/test";
import { seedRosteredFixture, setOrgLocaleSql, withDb, apiJson } from "./helpers";
import { OVERLAY_BRIDGE_BUILD } from "./realtime-propagation-kit";
import { dict, sweptKeys, type SweepLocale } from "./helpers/overlay-language-kit";
import { OVER_CARD_LIFE_MS, PUSH_CEILING_MS, QUEUE_AHEAD_MS, SEED_MS, SLAB_LIFE_MS, WRITE_MS, bowlBall, phoneKeyOf, phoneOverlayPath, seedSeamRig } from "./helpers/overlay-seam-kit";

// The keys the sweep compares are `sweptKeys(loc)` (helpers/overlay-language-kit.ts): the overlay namespace, English values with no
// placeholder, at least four characters (a shorter word is a name or a code waiting to happen), where the locale's wording differs
// from the English and neither contains the other. A key the sweep cannot judge for that reason is NOT dropped silently: it is named,
// with its reason, in the kit's allow-list, and the unit test src/components/overlay/__tests__/overlay-language-ruling.test.ts fails
// on copied English nobody ruled on (WBR m3 - DICTIONARY RULING OWED: the owner to confirm the list).

/** `needle` as a whole phrase, case-sensitive (the dictionaries' own casing is the contract), not inside a longer word. */
const asPhrase = (needle: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");

/** What one state's DOM text says about its locale: the locale's own words found, and English values left over once every one of the
 *  locale's own strings is taken out (longest first, so a long phrase is not eaten by a short word inside it). */
function judge(text: string, loc: SweepLocale): { found: string[]; leaks: string[]; compared: number } {
  const keys = sweptKeys(loc);
  const found = keys.filter((k) => asPhrase(k.own).test(text)).map((k) => k.key);
  let rest = text;
  for (const k of [...keys].sort((a, b) => b.own.length - a.own.length)) rest = rest.split(k.own).join(" ");
  const leaks = keys.filter((k) => asPhrase(k.en).test(rest)).map((k) => `${k.key}: "${k.en}"`);
  return { found, leaks, compared: keys.length };
}

const EMPTY_JAR = { cookies: [], origins: [] };
const CONDITIONS = [
  { org: "es" as const, lang: null, expects: "es" as const },
  { org: "fr" as const, lang: null, expects: "fr" as const },
  { org: "nl" as const, lang: null, expects: "nl" as const },
  // `?lang=` overrides the org's own locale: an es org, a club broadcasting in Dutch.
  { org: "es" as const, lang: "nl", expects: "nl" as const },
];

/** The page's words: every TEXT NODE of the overlay root, trimmed and joined with a space. `textContent` would run the cells
 *  together ("FIN DEL OVEROVER 10CARRERAS", found on CI), so a whole-phrase match could never see a word that borders another
 *  cell's. A dictionary value without a placeholder is ONE text node (`msg()`), so it stays whole. */
async function textOf(page: Page): Promise<string> {
  const nodes = await page.getByTestId("ovl-root").evaluate((root) => {
    const out: string[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
      const t = (n.textContent ?? "").replace(/\s+/g, " ").trim();
      if (t !== "") out.push(t);
    }
    return out;
  });
  return nodes.join(" ");
}

test("R62 the language sweep: the served overlay page speaks the org's language (es, fr, nl) and ?lang= overrides it - no English dictionary value survives where the locale words it differently", async ({ browser }) => {
  test.skip(!OVERLAY_BRIDGE_BUILD, "the live half bowls an over the open page must receive by push: it needs a bridge build (CI's e2e jobs)");
  // Per condition: the page load, the out panel's wait (push + queue + the slab's own life), the over card's wait, and the writes (the
  // over's six balls and the rest). Derived from the constants, so moving one moves the budget with it.
  test.setTimeout(SEED_MS + CONDITIONS.length * (60_000 + 2 * PUSH_CEILING_MS + 2 * QUEUE_AHEAD_MS + SLAB_LIFE_MS + OVER_CARD_LIFE_MS + 12 * WRITE_MS) + 60_000);
  const owner = await browser.newContext({ storageState: EMPTY_JAR });
  const ownerPage = await owner.newPage();
  try {
    const seed = await seedSeamRig(ownerPage, [], "lang");
    const { rig, people } = seed;
    // The Starting soon scene's fixture: an unstarted one in the same org, with its own match code (the phone's door).
    const unstarted = await seedRosteredFixture(ownerPage.request, {
      label: `Lang unstarted ${rig.fixtureId.slice(0, 6)}`,
      sportKey: "cricket",
      variantKey: "t20",
      home: [{ fullName: `Lang Home ${rig.fixtureId.slice(0, 6)}` }],
      away: [{ fullName: `Lang Away ${rig.fixtureId.slice(0, 6)}` }],
      entrantKind: "team",
      skipLineups: true,
      // Unstarted: no `core.start`, so the page's slate is "warming" and the phone host draws the Starting soon scene.
      emitCoreStart: false,
    });
    const minted = await apiJson(ownerPage.request, `/api/v1/fixtures/${unstarted.fixtureId}/stream-code`, "POST");
    expect(minted.status, `the unstarted fixture's code: ${JSON.stringify(minted.error)}`).toBe(200);
    const liveKey = await phoneKeyOf(rig.fixtureId);
    const sceneKey = await phoneKeyOf(unstarted.fixtureId);

    // The out panel (WBR m3; a render check, see the assertion below): each condition's over opens with a wicket, so the page draws it. A wicket ends the dismissed
    // batter's innings, so each condition needs its own batter in: the seam's third home batter, then the fourth, fifth, sixth.
    const incomingBatters = [people.incoming];
    for (let n = 4; incomingBatters.length < CONDITIONS.length; n++) {
      const [r] = await withDb((sql) => sql<{ id: string }[]>`
        select p.id from persons p join entrant_members em on em.person_id = p.id
         where em.entrant_id = ${rig.homeEntrantId} and p.full_name like ${`EOO Bat ${n} %`} order by p.id limit 1`);
      expect(r, `premise: the rig holds a home batter "EOO Bat ${n}"`).toBeTruthy();
      incomingBatters.push(r!.id);
    }
    expect(incomingBatters.length, "premise: one batter in per condition").toBe(CONDITIONS.length);
    let striker = people.striker;

    let over = 0;
    let totalFound = 0;
    let totalCompared = 0;
    const lines: string[] = [];
    for (const c of CONDITIONS) {
      await setOrgLocaleSql(rig.orgId, c.org);
      const [row] = await withDb((sql) => sql<{ default_locale: string }[]>`select default_locale from organizations where id = ${rig.orgId}`);
      expect(row?.default_locale, "premise: the org's locale is the condition's").toBe(c.org);
      const label = `${c.org}${c.lang === null ? "" : ` + ?lang=${c.lang}`} -> ${c.expects}`;
      const suffix = c.lang === null ? "" : `&lang=${c.lang}`;

      // --- the live fixture: its steady strip, then its END OF OVER card on air.
      const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, storageState: EMPTY_JAR });
      try {
        const page = await ctx.newPage();
        await page.goto(phoneOverlayPath(rig.fixtureId, liveKey) + suffix, { waitUntil: "domcontentloaded" });
        await expect(page.getByTestId("cricket-design"), `${label}: the live page drew cricket's design`).toHaveCount(1, { timeout: 45_000 });
        const steady = await textOf(page);
        // One over, a different bowler each time (Law 17.6). Ball 1 is a wicket (bowled): the out panel is on air for the page to be
        // read at, then five dots, so the END OF OVER card follows. The striker after the wicket is the batter in, for the rest of the
        // over and every over after.
        const bowler = over % 2 === 0 ? people.bowlerA : people.bowlerB;
        const incoming = incomingBatters[CONDITIONS.indexOf(c)]!;
        const at = (ballInOver: number) => ({ over, ballInOver, striker, nonStriker: people.nonStriker, bowler });
        await bowlBall(ownerPage.request, rig.fixtureId, at(1), { bat: 0, wicket: { out: striker, incoming } });
        striker = incoming;
        await expect(page.getByTestId("cricket-out"), `${label}: the OUT panel is on air`).toHaveCount(1, { timeout: PUSH_CEILING_MS + QUEUE_AHEAD_MS + SLAB_LIFE_MS });
        const outPanel = await textOf(page);
        for (let ball = 2; ball <= 6; ball++) await bowlBall(ownerPage.request, rig.fixtureId, at(ball), { bat: 0 });
        over++;
        await expect(page.getByTestId("cricket-over-card"), `${label}: the END OF OVER card is on air`).toHaveCount(1, { timeout: PUSH_CEILING_MS + QUEUE_AHEAD_MS + OVER_CARD_LIFE_MS });
        const card = await textOf(page);
        const s = judge(steady, c.expects);
        const k = judge(card, c.expects);
        expect(k.compared, `${label}: anti-vacuity - the sweep compared ${k.compared} overlay keys`).toBeGreaterThan(0);
        expect(k.found.length, `${label}: the END OF OVER card speaks ${c.expects} (none of its words found: ${JSON.stringify(card)})`).toBeGreaterThan(0);
        // The OUT panel is a RENDER check, not a language one (WBR M1): every word it draws - OUT, WICKET, the dismissal and the
        // "{how} · {bowler}" template - is spelt the same in all four dictionaries, so no locale-different word exists on it to find or
        // to leak, and the sweep claims nothing about it. What this asserts is that the wicket reached the real page and the panel
        // names the dismissal with the dictionary's own value (derived from the dictionary, equal to the English in every locale).
        const how = dict(c.expects)["overlay.cricket.how.bowled"]!;
        expect(outPanel, `${label}: the OUT panel names the dismissal (the dictionary's "${how}")`).toContain(how);
        expect([...s.leaks, ...k.leaks], `${label}: English values left on the live page`).toEqual([]);
        const foundHere = new Set([...s.found, ...k.found]).size;
        totalFound += foundHere;
        totalCompared += k.compared;
        lines.push(`${label} live: ${foundHere} own words found of ${k.compared} keys`);
      } finally {
        await ctx.close();
      }

      // --- the unstarted fixture: the Starting soon scene.
      const sctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, storageState: EMPTY_JAR });
      try {
        const page = await sctx.newPage();
        await page.goto(phoneOverlayPath(unstarted.fixtureId, sceneKey) + suffix, { waitUntil: "domcontentloaded" });
        await expect(page.getByTestId("cricket-scene-headline"), `${label}: the Starting soon scene drew its headline`).toHaveCount(1, { timeout: 45_000 });
        const scene = await textOf(page);
        const j = judge(scene, c.expects);
        expect(j.found.length, `${label}: the Starting soon scene speaks ${c.expects} (none of its words found: ${JSON.stringify(scene)})`).toBeGreaterThan(0);
        expect(j.leaks, `${label}: English values left on the scene`).toEqual([]);
        totalFound += j.found.length;
        totalCompared += j.compared;
        lines.push(`${label} scene: ${j.found.length} own words found of ${j.compared} keys`);
      } finally {
        await sctx.close();
      }
    }
    const summary = `${CONDITIONS.length} conditions, ${totalFound} locale words found, ${totalCompared} dictionary keys compared`;
    console.log(`R62 sweep: ${summary}\n  ${lines.join("\n  ")}`);
    test.info().annotations.push({ type: "checked", description: summary });
    expect(totalFound, "anti-vacuity: the sweep found the locales' own words (0 = fail)").toBeGreaterThan(0);
    expect(totalCompared, "anti-vacuity: the sweep compared dictionary keys (0 = fail)").toBeGreaterThan(0);
  } finally {
    await owner.close();
  }
});
