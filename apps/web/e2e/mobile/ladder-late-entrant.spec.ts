// Runs ONLY in the seven width projects (mobile-320/360/se/14/430, tablet-768/834 - MOBILE_SPECS in playwright.config.ts).
//
// The ladder panel on the division's fixtures tab, with a player who joined a RUNNING ladder: they must be listed on the
// bottom rung (the Ladder tab), offered by the New challenge sheet, and a challenge naming them accepted - at every phone and
// tablet width, with no page-level horizontal scroll, the name whole, and every control in the sheet under the finger.
// Desktop is covered by e2e/ladder-late-entrant.spec.ts; this file owns the narrow widths (AGENTS rules 21-22).
import { test, expect } from "@playwright/test";
import { TAG, apiJson, divisionPath, expectNoHorizontalScroll } from "../helpers";
import { challengeInPanel, ladderNames, ladderRungs, offeredChallengers, opponentChoice, pickChallenger } from "../ladder-kit";
import { projectTag } from "./_shared";

const GENERIC_CONFIG = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
// A realistic long name, the shape that exposed the disclosure clip in the phone-composition work.
const LATE_NAME = "Late Larry Featherstonehaugh-Wetherspoon";

test("a late entrant is on the ladder's bottom rung and can be challenged, at this width", async ({ page, request }) => {
  const tag = `${TAG}-${projectTag()}`;
  const comp = await apiJson<{ id: string }>(request, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Ladder Late ${tag}`, visibility: "private" });
  expect(comp.status).toBe(201);
  const div = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.data!.id}/divisions`, "POST", { name: "Club ladder", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  const divisionId = div.data!.id;
  const ents = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", Array.from({ length: 3 }, (_, i) => ({ kind: "individual", display_name: `Rung ${i + 1}`, seed: i + 1 })));
  expect(ents.status).toBe(201);
  const stages = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${divisionId}/stages`, "POST", [{ seq: 1, kind: "ladder", name: "Club ladder", config: { challengeRange: 5 } }]);
  const first = await apiJson(request, `/api/v1/stages/${stages.data![0]!.id}/challenges`, "POST", { challenger_id: ents.data![1]!.id, opponent_id: ents.data![0]!.id });
  expect(first.status).toBe(201);
  const late = await apiJson<{ id: string }[]>(request, `/api/v1/divisions/${divisionId}/entrants`, "POST", [{ kind: "individual", display_name: LATE_NAME, seed: 99 }]);
  expect(late.status, JSON.stringify(late.error)).toBe(201);

  await page.goto(await divisionPath(request, divisionId, "?tab=fixtures"));
  const tab = page.getByTestId("ladder-tab-ladder");
  await expect(async () => {
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true", { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  expect(await ladderNames(page, 4), "the three seeded rungs plus the late entrant").toEqual(["Rung 1", "Rung 2", "Rung 3", LATE_NAME]);
  const name = ladderRungs(page).nth(3).getByTestId("ladder-name");
  await name.scrollIntoViewIfNeeded();
  await expect(name, "the bottom rung's name is on screen").toBeVisible();
  expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth), "the long name wraps, it is not cut").toBeLessThanOrEqual(1);
  await expectNoHorizontalScroll(page);

  await page.getByTestId("ladder-tab-challenges").click();
  await page.getByTestId("ladder-new-challenge").click();
  const sheet = page.getByRole("dialog", { name: "New challenge" });
  await expect(sheet).toBeVisible();
  expect(await offeredChallengers(page)).toContain(LATE_NAME);
  await pickChallenger(page, LATE_NAME);
  // Real tap area: paint boxes lie, so hit-test the centre of each control (elementFromPoint must land on the control or
  // inside it - not on an overlay, a sticky bar or a clipped ancestor).
  const controls = [["challenger", sheet.getByTestId("ladder-challenger")], ["Rung 3", opponentChoice(page, "Rung 3")], ["Create challenge", sheet.getByTestId("ladder-create-challenge")]] as const;
  for (const [label, target] of controls) {
    await target.scrollIntoViewIfNeeded();
    const hit = await target.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { height: r.height, ok: top !== null && (top === el || el.contains(top)) };
    });
    expect(hit.height, `${label} is a 44px target`).toBeGreaterThanOrEqual(43.5);
    expect(hit.ok, `${label}: its centre point hits the control, not something over it`).toBe(true);
  }
  await challengeInPanel(page, LATE_NAME, "Rung 3");
  await expect(sheet, "the sheet closes once the challenge is in").toHaveCount(0);
  await expect
    .poll(async () => {
      const fx = await apiJson<{ home_entrant_id: string | null; away_entrant_id: string | null }[]>(request, `/api/v1/divisions/${divisionId}/fixtures`);
      return (fx.data ?? []).some((f) => [f.home_entrant_id, f.away_entrant_id].includes(late.data![0]!.id) && [f.home_entrant_id, f.away_entrant_id].includes(ents.data![2]!.id));
    })
    .toBe(true);
  await expectNoHorizontalScroll(page);
});
