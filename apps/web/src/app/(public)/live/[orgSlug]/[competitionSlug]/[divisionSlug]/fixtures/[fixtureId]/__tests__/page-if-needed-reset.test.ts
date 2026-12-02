// W6 double elimination, app PR B, Task 11 fix round 1 (I1, surface 3): the public match page of an "if needed" grand-final reset said "SCHEDULED" under "Winner of Grand final vs
// Loser of Grand final" in its <title>, description, h1, share text and court card. It now reads "If needed" in all of them (`header.ifNeeded`, `isIfNeededReset`); once the
// reset is owed (both finalists seated) it is an ordinary match page again, titled by its two names.
//
// Driven through the REAL loader (`getPublicFixture`, real Postgres, a generated double elimination of four with the reset on by default) and the real page + `generateMetadata`;
// the owed form is reached by writing the two seats, never a typed header. Expected words are the dictionaries' own (en, es, fr, nl), the forms the rulebook's (reset-row.ts).
// Sport-free by construction (M6): the title is chosen by the stored columns of the row (ext_key, status, outcome, the two seats); the page reads no sport field to choose it, so one
// sport (generic) is the whole input space. Skipped without DATABASE_URL, like every DB-backed suite here.
import { afterAll, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return { ...actual, useSearchParams: () => new URLSearchParams() };
});

import { sql } from "@/lib/db";
import { getDictionary, t } from "@/lib/i18n";
import { ShareButton } from "@/components/share-button";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { GENERIC_CONFIG, seedOrg } from "@/server/usecases/__tests__/_seed";
import FixturePage, { generateMetadata } from "../page";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const LOCALES = ["en", "es", "fr", "nl"] as const;

async function resetPage(locale: (typeof LOCALES)[number]) {
  const { auth } = await seedOrg("pro"); // formats.double_elim is Pro-gated
  await sql`update organizations set default_locale = ${locale} where id = ${auth.orgId}`;
  const competition = await createCompetition(auth, { ends_on: "2030-12-31", name: "T11 Reset Cup " + locale, visibility: "public", branding: {} });
  const division = await createDivision(auth, competition.id, { name: "Open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  const entrants = await createEntrants(
    auth,
    division.id,
    ["A", "B", "C", "D"].map((name, i) => ({ kind: "individual" as const, display_name: name, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "Finals", config: {}, progression: null });
  await generateStageFixtures(auth, stage!.id);
  const [reset] = await sql<{ id: string }[]>`select id from fixtures where stage_id = ${stage!.id} and ext_key = 'gf-reset'`;
  const [slugs] = await sql<{ org: string; competition: string; division: string }[]>`
    select o.slug as org, c.slug as competition, d.slug as division
    from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id where d.id = ${division.id}`;
  return {
    params: Promise.resolve({ orgSlug: slugs!.org, competitionSlug: slugs!.competition, divisionSlug: slugs!.division, fixtureId: reset!.id }),
    resetId: reset!.id,
    entrants,
    competitionName: "T11 Reset Cup " + locale,
  };
}

function findElement(node: unknown, type: unknown): ReactElement<Record<string, unknown>> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, type);
      if (hit) return hit;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  if (node.type === type) return node as ReactElement<Record<string, unknown>>;
  return findElement((node.props as { children?: unknown }).children, type);
}
const textOf = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The page's SportsEvent JSON-LD, parsed (what a crawler reads). */
const jsonLdOf = (html: string): { name: string; homeTeam?: { name: string }; awayTeam?: { name: string } } =>
  JSON.parse((/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "{}").replace(/\\u003c/g, "<"));
const h1Of = (html: string) => textOf(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "");

describe.skipIf(!HAS_DB)("W6 T11 fix round 1 (I1) - the public match page of an 'if needed' reset", () => {
  it("reads 'If needed' in the <title>, description, h1, share and court card, in every locale - never the two slot labels or 'Scheduled'", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const { params, competitionName } = await resetPage(locale);
      const ui = await getDictionary(locale, "ui");
      const pub = await getDictionary(locale, "public");
      const word = t(pub, "matchCentre.status.ifNeeded");
      expect(word.length, locale).toBeGreaterThan(0);

      const meta = await generateMetadata({ params });
      expect(String(meta.title), `${locale}: title`).toBe(t(ui, "fixture.meta.titleIfNeeded", { division: "Open" }));
      expect(String(meta.title), `${locale}: the title carries the word (the dictionary's own)`).toContain(word);
      expect(String(meta.description), `${locale}: description`).toBe(t(ui, "fixture.meta.titleIfNeeded", { division: competitionName }));

      const tree = await FixturePage({ params });
      const html = renderToStaticMarkup(tree);
      expect(h1Of(html), `${locale}: h1`).toBe(word);
      expect(html, `${locale}: the court card reads the word`).toContain('data-testid="mc-if-needed"');
      expect(html, `${locale}: no 'Scheduled' chip`).not.toContain('data-testid="mc-result-chip"');
      // W6 Task 16 fix wave A2 (T72 / I1b): the SportsEvent JSON-LD a crawler reads says the word too - by the dictionary's own template - and names no team (the two sides are slot labels).
      const ld = jsonLdOf(html);
      expect(ld.name, `${locale}: JSON-LD name`).toBe(t(ui, "fixture.meta.jsonLdNameIfNeeded", { division: "Open", competition: competitionName }));
      expect(ld.name, `${locale}: the name carries the word`).toContain(word);
      expect(ld.homeTeam, `${locale}: no home team`).toBeUndefined();
      expect(ld.awayTeam, `${locale}: no away team`).toBeUndefined();
      expect(JSON.stringify(ld), `${locale}: no slot label anywhere in it`).not.toMatch(/Winner of Grand final|Loser of Grand final/);
      // What a reader sees: the markup without its <script> blocks.
      expect(textOf(html.replace(/<script[\s\S]*?<\/script>/g, "")), `${locale}: no slot label anywhere a reader looks`).not.toMatch(/Winner of Grand final|Loser of Grand final/);
      const share = findElement(tree, ShareButton);
      expect(share, `${locale}: the page mounts its ShareButton`).not.toBeNull();
      expect(share!.props.title, `${locale}: share title`).toBe(word);
      expect(String(share!.props.text), `${locale}: share text`).toContain(word);
      checked++;
    }
    expect(checked, "anti-vacuity: four locales").toBe(4);
  }, 240_000);

  it("the sequence: once the reset is owed (both finalists seated) it is an ordinary match page - titled by its two names, no 'If needed' anywhere", async () => {
    const { params, resetId, entrants } = await resetPage("en");
    await sql`update fixtures set home_entrant_id = ${entrants[0]!.id}, away_entrant_id = ${entrants[1]!.id} where id = ${resetId}`;
    const ui = await getDictionary("en", "ui");
    const pub = await getDictionary("en", "public");
    const [home, away] = [entrants[0]!.display_name, entrants[1]!.display_name];
    const meta = await generateMetadata({ params });
    expect(String(meta.title)).toBe(t(ui, "fixture.meta.title", { home, away, division: "Open" }));
    const html = renderToStaticMarkup(await FixturePage({ params }));
    expect(h1Of(html)).toBe(`${home} vs ${away}`);
    const ld = jsonLdOf(html);
    expect(ld.name, "the pair: owed, the JSON-LD is named by its two entrants again").toBe(t(ui, "fixture.meta.jsonLdName", { home, away, division: "Open", competition: "T11 Reset Cup en" }));
    expect([ld.homeTeam?.name, ld.awayTeam?.name], "and names both teams").toEqual([home, away]);
    expect(html).not.toContain('data-testid="mc-if-needed"');
    expect(html, "'Scheduled' is back").toContain('data-testid="mc-result-chip"');
    expect(textOf(html)).not.toContain(t(pub, "matchCentre.status.ifNeeded"));
  }, 120_000);
});
