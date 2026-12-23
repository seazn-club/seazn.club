// A venue's own page: the week its courts share with one court apart, a new court, dates that replace each other, and the menus by keyboard.
// Sport: not applicable.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { addYmdDays, zonedDateInput } from "../src/lib/zoned-datetime";
import { addCourt, chooseAction, courtRow, dismissConsent, freshOrg, readCourts, uniqueName, venueRow, waitForHydration } from "./directory-kit";
import { apiJson, directoryPath, expectNoHorizontalScroll, failOnNativeDialog, seedVenueWithCourts } from "./helpers";

test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(120_000);

interface Seeded {
  orgId: string;
  venueId: string;
  venueName: string;
  courts: { id: string; name: string }[];
  url: string;
}

async function seed(page: Page, label: string, courtNames: string[]): Promise<Seeded> {
  failOnNativeDialog(page);
  const { orgId } = await freshOrg(page, label);
  await dismissConsent(page);
  const venueName = uniqueName("City Sports Hall");
  const { venueId, courts } = await seedVenueWithCourts(page.request, courtNames, { orgId, venueName });
  return { orgId, venueId, venueName, courts, url: `${await directoryPath(page, "venues")}/${venueId}` };
}

const day = (root: Page | Locator, weekday: number) => root.locator(`[data-testid="week-day"][data-weekday="${weekday}"]`);

/** Picks one end of the range that is open for changing. */
async function setTime(root: Locator, end: "Opens" | "Closes", hhmm: string): Promise<void> {
  const [hour, minute] = hhmm.split(":");
  await root.getByRole("button", { name: new RegExp(`^${end} \\d`) }).click();
  await root.getByRole("group", { name: "Hour" }).getByRole("button", { name: hour!, exact: true }).click();
  await root.getByRole("group", { name: "Minutes" }).getByRole("button", { name: `:${minute}`, exact: true }).click();
}

test("one week for every court, a court with its own, and a new court that takes the shared week", async ({ page }) => {
  const { orgId, venueId, venueName, courts, url } = await seed(page, "venue-hours", ["Court 1", "Court 2", "Court 3"]);
  await page.goto(`${url}/hours`);
  const save = page.getByTestId("week-save");
  await waitForHydration(save);

  // Monday 18:30 to 22:00, then the same from Tuesday to Friday.
  const monday = day(page, 1);
  await monday.getByRole("button", { name: "Monday: add times" }).click();
  await setTime(monday, "Closes", "22:00");
  await setTime(monday, "Opens", "18:30");
  await chooseAction(monday, "day-menu", "weekdays");
  await save.click();
  await expect(page.getByText("Hours saved.")).toBeVisible({ timeout: 15_000 });

  // The second court opens on Saturday morning and in the afternoon instead.
  const second = page.locator(`[data-testid="court-hours"][data-court-id="${courts[1]!.id}"]`);
  await expect(second).toContainText("Uses the shared week");
  await second.getByRole("button", { name: "Court 2: set its own hours" }).click();
  for (const weekday of [1, 2, 3, 4, 5]) {
    await day(second, weekday).getByRole("button", { name: /: remove / }).click();
  }
  const saturday = day(second, 6);
  await saturday.getByRole("button", { name: "Saturday: add times" }).click();
  await setTime(saturday, "Closes", "12:00");
  await saturday.getByRole("button", { name: "Saturday: add times" }).click();
  await second.getByTestId("week-save").click();
  await expect(second).toContainText("Sat 09:00–12:00 and 13:00–16:00", { timeout: 15_000 });
  await expect(second.getByRole("button", { name: "Court 2: use the shared week" })).toBeVisible();

  // What the server holds, not what the page drew.
  const stored = await readCourts(page, orgId, venueId);
  const weekOf = (name: string) => stored.find((c) => c.name === name)!.hours.map((h) => [h.weekday, h.open_min, h.close_min]);
  const weekdays = [1, 2, 3, 4, 5].map((weekday) => [weekday, 18 * 60 + 30, 22 * 60]);
  expect(weekOf("Court 1")).toEqual(weekdays);
  expect(weekOf("Court 3")).toEqual(weekdays);
  expect(weekOf("Court 2")).toEqual([[6, 540, 720], [6, 780, 960]]);

  // A new court is offered the shared week, ticked.
  await page.goto(url);
  await expect(page.getByTestId("court-add-form").getByRole("checkbox", { name: /Mon–Fri 18:30–22:00/ })).toBeChecked();
  await expect(await addCourt(page, "Court 4")).toContainText("Mon–Fri 18:30–22:00");

  // The list says the same, and finds the venue by a court's name.
  await page.goto(await directoryPath(page, "venues"));
  const row = venueRow(page, venueName);
  await expect(row).toContainText("4 courts");
  await expect(row).toContainText("Mon–Fri 18:30–22:00");
  await expect(row).toContainText("1 court has its own hours");
  await waitForHydration(page.getByTestId("venues-filter"));
  await page.getByTestId("venues-filter").fill("court 4");
  await expect(row).toBeVisible();
  await page.getByTestId("venues-filter").fill("no such place");
  await expect(row).toHaveCount(0);

  // And one press puts the second court back on the shared week.
  await page.goto(`${url}/hours`);
  const back = second.getByRole("button", { name: "Court 2: use the shared week" });
  await waitForHydration(back);
  await back.click();
  await expect(second).toContainText("Uses the shared week", { timeout: 15_000 });
});

test("special times are named before a closure replaces them, one court reopens, and the entry is removed", async ({ page }) => {
  const { url } = await seed(page, "venue-dates", ["Court 1", "Court 2"]);
  // Its zone is not set, which is UTC (lib/tz.ts).
  const ahead = addYmdDays(zonedDateInput(new Date(), "UTC"), 20);
  await page.goto(`${url}/closures`);
  const submit = page.getByTestId("closures-submit");
  await waitForHydration(submit);
  const pickDay = async () => {
    await page.getByRole("radio", { name: "Date range" }).check();
    await page.getByLabel("First day").fill(ahead);
    await page.getByLabel("Last day").fill(ahead);
  };

  await pickDay();
  await page.getByRole("radio", { name: "Open at special times" }).check();
  await expect(submit).toHaveText("Set times for 2 courts");
  await submit.click();
  await expect(page.getByText(/^Special times saved: /)).toBeVisible({ timeout: 15_000 });
  const entry = page.locator(`[data-testid="venue-dates"][data-from="${ahead}"]`);
  await expect(entry).toContainText("open 09:00–17:00 only");

  // Closing that day asks first. Keeping them changes nothing; the focus is already there.
  await page.getByRole("radio", { name: "Closed all day" }).check();
  await submit.click();
  const ask = page.getByTestId("closures-ask");
  await expect(ask).toContainText(/Special opening times are already set on .+\. Saving replaces them\./);
  await expect(page.getByTestId("closures-keep")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(ask).toHaveCount(0);
  await page.reload();
  await expect(entry).toContainText("open 09:00–17:00 only");

  await waitForHydration(submit);
  await pickDay();
  await submit.click();
  await page.getByTestId("closures-replace").click();
  await expect(entry).toContainText("All 2 courts closed all day", { timeout: 15_000 });

  // One of the two courts goes back to its usual hours. The other stays closed.
  await page.getByRole("checkbox", { name: "Court 1", exact: true }).uncheck();
  await page.getByRole("radio", { name: "Usual hours" }).check();
  await expect(submit).toHaveText("Set usual hours for 1 court");
  await submit.click();
  await expect(entry).toContainText("Court 1 closed all day", { timeout: 15_000 });

  await entry.getByRole("button", { name: /^Remove / }).click();
  await expect(entry).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByText("No closures or special openings coming up.")).toBeVisible();
});

test("a court's menu works by keyboard, and leads to closing that court", async ({ page }) => {
  const { url, courts } = await seed(page, "venue-keys", ["Court 1", "Court 2"]);
  await page.goto(url);
  const toggle = courtRow(page, "Court 2").getByTestId("court-menu-toggle");
  await waitForHydration(toggle);
  const menu = courtRow(page, "Court 2").getByRole("menu");

  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(toggle).toBeFocused();
  // A press anywhere else closes it too.
  await toggle.click();
  await expect(menu).toBeVisible();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(menu).toBeHidden();

  await toggle.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(courtRow(page, "Court 2").getByTestId("court-menu-item-rename")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Court name" }).first()).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Show court");
  await page.keyboard.press("Enter");
  const renamed = courtRow(page, "Show court");
  await expect(renamed).toBeVisible({ timeout: 15_000 });

  // "Close on some days" opens the form with that court alone ticked.
  await chooseAction(renamed, "court-menu", "closures");
  await expect(page).toHaveURL(new RegExp(`/closures\\?court=${courts[1]!.id}$`));
  await expect(page.getByTestId("closures-submit")).toHaveText("Close 1 court");
});

test("the list and every tab fit a phone, a tablet and a desktop", async ({ page }) => {
  const { orgId, venueId, courts, url } = await seed(page, "venue-fit", [
    "Court 1",
    "The Riverside Community Trust memorial show court",
    "Court 3",
  ]);
  const today = zonedDateInput(new Date(), "UTC");
  const ids = courts.map((c) => c.id);
  // Ten past nine is off the quarters, so the picker has a fifth minute on offer.
  const week = [1, 2, 3, 4, 5].flatMap((weekday) => [
    { weekday, open_min: 550, close_min: 720 },
    { weekday, open_min: 840, close_min: 1320 },
  ]);
  const hours = await apiJson(page.request, `/api/v1/orgs/${orgId}/venues/${venueId}/hours`, "PUT", { court_ids: ids, hours: week });
  expect(hours.status).toBe(200);
  const dates = await apiJson(page.request, `/api/v1/orgs/${orgId}/venues/${venueId}/dates`, "PUT", {
    court_ids: [ids[1]], from: today, to: addYmdDays(today, 9), rule: { closed: true },
  });
  expect(dates.status).toBe(200);
  const old = await seedVenueWithCourts(page.request, ["Old court"], { orgId, venueName: uniqueName("Old Town Gym") });
  expect((await apiJson(page.request, `/api/v1/orgs/${orgId}/venues/${old.venueId}/archive`, "POST")).status).toBe(200);

  let checked = 0;
  const fits = async (where: string) => {
    await expectNoHorizontalScroll(page);
    const small = await page
      .getByRole("main")
      // `a.min-h-11`: the way back to the list, which is a line of text above the page.
      .locator("button:visible, input:not([type=checkbox]):not([type=radio]):visible, a.btn:visible, a.min-h-11:visible")
      .evaluateAll((els) => els.map((el) => [el.textContent || el.getAttribute("aria-label"), el.getBoundingClientRect()] as const)
        .filter(([, box]) => box.height < 44 || box.width < 44)
        .map(([name, box]) => `${name} ${Math.round(box.width)}x${Math.round(box.height)}`));
    expect(small, `controls under 44px ${where}`).toEqual([]);
    checked += 1;
  };
  for (const width of [320, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of [await directoryPath(page, "venues"), url, `${url}/hours`, `${url}/closures`]) {
      await page.goto(path);
      await expect(page.getByRole("main")).toBeVisible();
      if (path.endsWith("/hours")) {
        // With a range open for changing, which is the widest this tab gets.
        const chip = day(page, 1).getByRole("button", { name: /: change / }).first();
        await waitForHydration(chip);
        await chip.click();
        const minutes = day(page, 1).getByRole("group", { name: "Minutes" }).getByRole("button");
        await expect(minutes).toHaveCount(5);
        await fits(`at ${width} with five minutes on offer`);
        await day(page, 1).getByRole("button", { name: /^Closes \d/ }).click();
        await expect(minutes).toHaveCount(4);
      }
      await fits(`at ${width} on ${path}`);
    }
    // An archived venue has a Restore button beside its menu. Its columns stay under the other row's all the same.
    await page.goto(`${await directoryPath(page, "venues")}?archived=1`);
    await expect(page.getByTestId("venue-restore")).toBeVisible();
    await fits(`at ${width} with an archived venue`);
    if (width >= 768) {
      const columns = await page.getByTestId("venue-row").evaluateAll((rows) =>
        rows.map((row) => [...row.firstElementChild!.children].slice(0, 2).map((cell) => Math.round(cell.getBoundingClientRect().left))));
      expect(columns).toHaveLength(2);
      expect(columns[1], `the columns line up at ${width}`).toEqual(columns[0]);
    }
  }
  expect(checked).toBe(18);
});
