// W7a americano and mexicano (app PR A, Task 11) e2e kit: what `../w7-americano-app-a.spec.ts` (desktop) and `../mobile/w7-americano.spec.ts` share.
// Nothing here is collected as a test (no `.spec.ts`) and nothing asserts on the product: it BUILDS a started session over the real v1 routes
// (the organiser's own session) and reads the product's dictionary, so a spec never types a sentence.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { TAG, activeOrg, apiJson, pickBuilderSport, showAllFormats } from "../helpers";
import { dismissCookieBanner } from "../scorepad-a11y-kit";

const EN = JSON.parse(readFileSync(fileURLToPath(new URL("../../src/dictionaries/en/ui.json", import.meta.url)), "utf8")) as Record<string, string>;

/** A dictionary sentence with its `{vars}` filled (English: the e2e project's locale). */
export function say(key: string, vars: Record<string, string | number> = {}): string {
  const template = EN[key];
  expect(template, `the dictionary has no "${key}"`).toBeDefined();
  return template!.replace(/\{(\w+)\}/g, (whole, k: string) => (k in vars ? String(vars[k]) : whole));
}

export interface Session {
  divisionId: string;
  stageId: string;
  /** The players' display names, seed order. */
  names: string[];
}

/** A STARTED americano or mexicano of `players` individuals (two courts' worth at 8) in a division of its own: the sport and variant given
 *  (generic `score` records points, so its panel boxes score; badminton's panel boxes are refused until app PR B - Task 4's D1). */
export async function startedSession(
  request: APIRequestContext,
  opts: { mode: "americano" | "mexicano"; name: string; tag: string; sport?: string; variant?: string; players?: number; start?: boolean; generate?: boolean; courtCount?: number; rounds?: number },
): Promise<Session> {
  const { mode, name, tag, sport = "generic", variant = "score", players = 8, start = true, generate = true, courtCount = 2, rounds = 3 } = opts;
  expect(generate || !start, "a session cannot be started before it is generated").toBe(true);
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${name} ${TAG} ${tag}`, visibility: "private" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: `${name} division`,
    sport_key: sport,
    variant_key: variant,
    config: sport === "generic" ? { points: { w: 3, d: 1, l: 0 }, progressScore: false } : { entrants: { kinds: ["individual"], defaultKind: "individual" } },
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const divisionId = div.data!.id;
  const names: string[] = [];
  const entrants = [];
  for (let i = 0; i < players; i++) {
    const p = await apiJson<{ id: string }>(request, "/api/v1/persons", "POST", { full_name: `${name} ${i + 1} ${TAG} ${tag}`, consent: {} });
    expect(p.status, JSON.stringify(p.error)).toBe(201);
    names.push(`${name} ${i + 1} ${TAG} ${tag}`);
    entrants.push({ kind: "individual", display_name: names[i], seed: i + 1, members: [{ person_id: p.data!.id, is_captain: false, roles: [] }] });
  }
  expect((await apiJson(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", entrants)).status).toBe(201);
  const stage = await apiJson<{ id: string }>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", { seq: 1, kind: "americano", name: "Rotation", config: { mode, courtCount, rounds } });
  expect(stage.status, JSON.stringify(stage.error)).toBe(201);
  if (generate) {
    const gen = await apiJson(request, `/api/v1/stages/${stage.data!.id}/generate`, "POST");
    expect(gen.status, JSON.stringify(gen.error)).toBeLessThan(300);
  }
  if (start) expect((await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST")).status).toBeLessThan(300);
  return { divisionId, stageId: stage.data!.id, names };
}

export type DoorFx = { id: string; round_no: number; seq_in_round: number; status: string };
export const fixturesOf = async (request: APIRequestContext, divisionId: string): Promise<DoorFx[]> =>
  (await apiJson<DoorFx[]>(request, `/api/v1/divisions/${divisionId}/fixtures`)).data!;

/** Evidence pictures (Task 11 Step 5): written only when `W7A_EVIDENCE` names a directory, so a normal run writes nothing. The name carries the width. */
export async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env.W7A_EVIDENCE;
  if (dir === undefined || dir === "") return;
  await page.screenshot({ path: `${dir}/${name}-${page.viewportSize()?.width ?? 0}.png`, fullPage: false });
}

/** Score one generic court the way the sport's own scorer does (W7a app PR B Task 5, RB7-S1/S6): the panel has no score boxes, its court row is a link to
 *  the scorer. This follows that link's testid to the fixture, checks the href is the fixture's own address, and posts the scorer's own events
 *  (`core.start`, then the catch-all sport's `generic.result` - what its result card posts), then reloads so the panel reads the court again. */
export async function scoreGenericCourt(page: Page, request: APIRequestContext, li: Locator, home: number, away: number): Promise<void> {
  const link = li.locator('[data-testid^="americano-score-"]');
  await expect(link, "the court row is a link to the scorer").toHaveAttribute("href", /\/f\/\d+$/);
  const id = (await link.getAttribute("data-testid"))!.slice("americano-score-".length);
  const state = await apiJson<{ status: string; last_seq: number | null }>(request, `/api/v1/fixtures/${id}/state`);
  let seq = state.data!.last_seq ?? 0;
  if (state.data!.status === "scheduled") {
    expect((await apiJson(request, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: seq, type: "core.start", payload: {} })).status).toBeLessThan(300);
    seq += 1;
  }
  const res = await apiJson(request, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: seq, type: "generic.result", payload: { p1Score: home, p2Score: away } });
  expect(res.status, JSON.stringify(res.error)).toBeLessThan(300);
  await page.reload();
}

/** App PR B Task 7 (RB7-E14): the division builder open at its Format step for a generic division (individuals, the score variant: Americano
 *  and Mexicano playable) in a competition of its own, with every card shown (Show more opened) and the plan's field set to `entrants`.
 *  Returns the competition's id, so the caller archives it. */
export async function builderAtFormat(page: Page, request: APIRequestContext, label: string, entrants: number): Promise<string> {
  const comp = await apiJson<{ id: string; slug: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `${label} ${TAG}`, visibility: "private" });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  const org = await activeOrg(page);
  await page.goto(`/o/${org.slug}/c/${comp.data!.slug}/d/new`);
  await dismissCookieBanner(page);
  const name = page.getByTestId("division-builder-name");
  await expect(name).toBeVisible({ timeout: 20_000 });
  await name.fill(`${label} ${TAG}`);
  await pickBuilderSport(page, "generic");
  await page.getByTestId("division-builder-step-format").click();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
  await page.getByTestId("division-builder-plan-entrants").fill(String(entrants));
  await showAllFormats(page);
  return comp.data!.id;
}
