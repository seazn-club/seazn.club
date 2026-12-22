// P2 #245: a decided badminton match's card on the public competition page showed the games won ("2 – 1") and no points.
// The card's small figures now carry each side's points in every game, in play order. Seeded through the real API, decided
// through the real ledger, read on the real page at 1280, 768 and 320 with no horizontal scroll.
import { expect, test, type APIRequestContext } from "@playwright/test";
import { TAG, activeOrg, addEntrantsViaApi, apiJson, createStageAndGenerate, expectNoHorizontalScroll } from "./helpers";
import { dismissCookieBanner } from "./scorepad-a11y-kit";

const WIDTHS = [1280, 768, 320] as const;

async function tip(r: APIRequestContext, id: string): Promise<number> {
  const s = await apiJson<{ last_seq: number }>(r, `/api/v1/fixtures/${id}/state`);
  expect(s.status, JSON.stringify(s.error)).toBe(200);
  return s.data!.last_seq;
}

async function post(r: APIRequestContext, id: string, type: string, payload: unknown = {}): Promise<void> {
  const res = await apiJson(r, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: await tip(r, id), type, payload });
  expect(res.status, `${type}: ${JSON.stringify(res.error)}`).toBeLessThan(300);
}

test("P2 #245: a decided badminton card shows each side's points in every game, at 1280/768/320", async ({ page, request }) => {
  test.setTimeout(3 * 60_000);
  const org = await activeOrg(page);
  const comp = await apiJson<{ id: string; slug: string; visibility: string }>(request, "/api/v1/competitions", "POST", {
    ends_on: "2030-12-31",
    name: `P2 set scores ${TAG}-${Math.random().toString(36).slice(2, 6)}`,
    visibility: "public",
  });
  expect(comp.status, JSON.stringify(comp.error)).toBe(201);
  expect(comp.data!.visibility, "premise: a public competition (a private one 404s off /live)").toBe("public");
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", {
    name: "Singles",
    sport_key: "badminton",
    variant_key: "bwf",
  });
  expect(div.status, JSON.stringify(div.error)).toBe(201);
  const added = await addEntrantsViaApi(request, div.data!.id, ["Priya Raman-Okonkwo", "Tomasz Wisniewski-Hale"]);
  expect(added.ids).toHaveLength(2);
  const { fixtureIds } = await createStageAndGenerate(request, div.data!.id);
  expect(fixtureIds, "premise: two players, one match").toHaveLength(1);
  const started = await apiJson(request, `/api/v1/divisions/${div.data!.id}/start`, "POST");
  expect(started.status, JSON.stringify(started.error)).toBeLessThan(300);
  const id = fixtureIds[0]!;
  const fx = await apiJson<{ home_entrant_id: string }>(request, `/api/v1/fixtures/${id}`);
  const homeIsFirst = fx.data!.home_entrant_id === added.ids[0];

  // Three games, home 21-15, 19-21, 21-17: the card reads "21 19 21" against "15 21 17".
  await post(request, id, "core.start");
  for (const game of [
    { home: 21, away: 15 },
    { home: 19, away: 21 },
    { home: 21, away: 17 },
  ]) {
    await post(request, id, "badminton.game.summary", game);
  }

  const base = `/live/${org.slug}/${comp.data!.slug}`;
  let checked = 0;
  for (const w of WIDTHS) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.goto(`${base}?tab=matches`);
    await dismissCookieBanner(page);
    const chip = page.getByTestId("mh-filter-completed");
    await expect(chip).toBeVisible({ timeout: 20_000 });
    await chip.click();
    const card = page.getByTestId(`mh-match-${id}`);
    await expect(card).toBeVisible({ timeout: 20_000 });
    // The card's side 0 is the fixture's home side.
    await expect(card.getByTestId("mh-match-side-0"), `${w}: home's points`).toContainText("21 19 21");
    await expect(card.getByTestId("mh-match-side-1"), `${w}: away's points`).toContainText("15 21 17");
    await expect(card.getByTestId(`mh-match-side-0`)).toContainText(homeIsFirst ? "Priya" : "Tomasz");
    await expectNoHorizontalScroll(page);
    checked++;
  }
  expect(checked).toBe(WIDTHS.length);
});
