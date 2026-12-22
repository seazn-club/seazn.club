import { expect, test, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";
import { TAG, apiJson, createStageAndGenerate, divisionPath, expectNoHorizontalScroll, pickBuilderSport, withDb } from "../helpers";
import { mintSpectatorOrg, publicCompetition, type MintedOrg } from "../spectator-w2-kit";
import { CLOCK, uiEn as L } from "../match-room-kit";
import { dismissCookieBanner } from "../scorepad-a11y-kit";
import { openDivisionRules } from "../helpers/rules-strip";

/**
 * Chess is two types, Online and Over the board (owner 2026-12-21, docs/superpowers/specs/2026-12-21-chess-online-or-over-the-board-design.md).
 *
 * An organiser picks the type with the sport, as one of two tiles, and it never changes afterwards. Every place that names a chess division
 * then says which type it is. This walk makes one division of each type by hand, reads what was stored, and follows the tag through every
 * surface: the builder's steps, the competition page, the division and schedule pages, the public match cards and the registration cards.
 *
 * The anti-goal is a tag that LIES: "Over the board" on a division played online. So the public cards are read while the online division has
 * NO registration panel (the state the hub's own `onlinePlay` field is absent in), and one card is read out of a folded round of a big
 * division, which reaches the page by another route than the page's own document.
 *
 * One minted organisation per test: it has run no division, so chess is not among its recent sports, and no other spec's divisions are on its
 * pages. Nothing here opens a round, so nothing reaches Lichess. The server runs ONLINE_CHESS_ALWAYS=1 (e2e.yml), which offers Online Chess.
 */

/** 43 characters: a realistic long name, the length the layouts are held to. */
const LONG = { online: "Under 2000 Rapid Championship Online Open A", otb: "Under 2000 Rapid Championship at the Hall B" } as const;
const NAV_MS = 20_000;
const PHONE = 320;
const DESKTOP = 1280;

type Mode = "online" | "over_the_board";
const WORDS: Record<Mode, string> = { online: L["playMode.online"]!, over_the_board: L["playMode.overTheBoard"]! };
const TILE: Record<Mode, string> = { online: "boardgame:online", over_the_board: "boardgame" };

const tag = (root: Page | Locator) => root.getByTestId("play-mode-tag").filter({ visible: true });

/** Exactly one tag on show under `root`, of this type, in its words. */
async function expectTag(root: Page | Locator, mode: Mode, where: string): Promise<void> {
  await expect(tag(root), `${where}: one tag`).toHaveCount(1);
  await expect(tag(root), `${where}: the type`).toHaveAttribute("data-mode", mode);
  await expect(tag(root), `${where}: the words`).toHaveText(WORDS[mode]);
}

async function mintClub(page: Page, label: string): Promise<{ org: MintedOrg; comp: { id: string; slug: string } }> {
  const org = await mintSpectatorOrg(page.request, { name: `${label} ${TAG} ${Math.random().toString(36).slice(2, 6)}`, plan: "pro" });
  const comp = await publicCompetition(page.request, { name: `${label} ${TAG}`, orgId: org.id });
  return { org, comp };
}

const storedConfig = (divisionId: string) =>
  withDb(async (sql) => (await sql<{ config: Record<string, unknown> }[]>`select config from divisions where id = ${divisionId}`)[0]!.config);

/** The two chess tiles, measured where they are drawn. */
async function chessTiles(page: Page) {
  const boxes = [];
  for (const mode of ["over_the_board", "online"] as const) {
    const tile = page.locator(`label[data-sport="${TILE[mode]}"]`);
    await expect(tile, `${mode}: the tile`).toBeVisible();
    await expect(tile, `${mode}: its type`).toContainText(WORDS[mode]);
    boxes.push((await tile.boundingBox())!);
  }
  return { otb: boxes[0]!, online: boxes[1]! };
}

/** Make a chess division in the four-step builder, the type picked on the first step. Returns its id, read from the database by name. */
async function buildChess(page: Page, builderUrl: string, competitionId: string, mode: Mode): Promise<{ id: string; slug: string }> {
  const name = mode === "online" ? LONG.online : LONG.otb;
  const step = (id: string) => page.getByTestId(`division-builder-${id}`);
  const next = () => page.getByTestId("division-builder-next").click();
  await page.goto(builderUrl, { waitUntil: "load" });
  await dismissCookieBanner(page);
  await page.getByTestId("division-builder-name").fill(name);
  await pickBuilderSport(page, TILE[mode]);

  await next();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "format");
  await expectTag(step("format"), mode, "the Format step");
  const showAll = page.getByTestId("division-builder-show-all");
  if ((await showAll.getAttribute("aria-expanded")) !== "true") await showAll.click();
  // A league: online play does not run it, so online it is greyed and says why; over the board it can be picked.
  const league = page.locator('label[data-template="league"]');
  await expect(league).toBeVisible();
  if (mode === "online") {
    await expect(league, "online: the league says why").toContainText(L["onlineChess.format.pickerNote"]!);
    await expect(league.locator("input"), "online: the league cannot be picked").toBeDisabled();
  } else {
    await expect(league.locator("input"), "over the board: the league can be picked").toBeEnabled();
  }
  const swiss = page.locator('label[data-template="swiss"]');
  await swiss.click();
  await expect(swiss.locator("input")).toBeChecked();

  await next();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "rules");
  await expectTag(step("rules"), mode, "the Division rules step");
  if (mode === "online") await page.getByTestId("division-time-control").selectOption("10+5");

  await next();
  await expect(page.getByTestId("division-builder")).toHaveAttribute("data-step", "review");
  await expect(page.locator('[data-review-row="who"]'), "Review says the type").toContainText(`${L["sport.boardgame"]!} · ${WORDS[mode]}`);
  await page.getByTestId("division-builder-create").click();
  await page.waitForURL(/\/d\/(?!new(?:$|[/?]))[^/?]+\?tab=fixtures$/, { timeout: NAV_MS });
  return withDb(async (sql) => {
    const [row] = await sql<{ id: string; slug: string }[]>`select id, slug from divisions where competition_id = ${competitionId} and name = ${name}`;
    if (!row) throw new Error(`no division "${name}"`);
    return row;
  });
}

async function addPlayers(request: APIRequestContext, divisionId: string, names: string[]): Promise<{ id: string }[]> {
  const made = await apiJson<{ id: string }[]>(
    request,
    `/api/v1/divisions/${divisionId}/entrants`,
    "POST",
    names.map((display_name, i) => ({ kind: "individual", display_name, seed: i + 1, members: [] })),
  );
  expect(made.status, `entrants: ${JSON.stringify(made.error)}`).toBeLessThan(300);
  return made.data!;
}

/** Start a division whose Swiss was made in the builder, and pair its first round. Returns that round's matches. */
async function startAndPair(request: APIRequestContext, divisionId: string): Promise<string[]> {
  const started = await apiJson(request, `/api/v1/divisions/${divisionId}/start`, "POST");
  expect(started.status, `start: ${JSON.stringify(started.error)}`).toBeLessThan(300);
  const stageId = await withDb(async (sql) => (await sql<{ id: string }[]>`select id from stages where division_id = ${divisionId}`)[0]!.id);
  const paired = await apiJson(request, `/api/v1/stages/${stageId}/generate`, "POST", {});
  expect(paired.status, `pair round 1: ${JSON.stringify(paired.error)}`).toBeLessThan(300);
  // The later rounds' matches exist already, with nobody in them.
  return withDb(async (sql) => {
    const rows = await sql<{ id: string }[]>`
      select id from fixtures where stage_id = ${stageId} and round_no = 1 and home_entrant_id is not null and away_entrant_id is not null`;
    return rows.map((r) => r.id);
  });
}

/** A public match card says its type: in the tag, and in the card link's description (the link's own name replaces what is inside it). */
async function expectCard(hub: Page, fixtureId: string, mode: Mode, where: string): Promise<void> {
  const card = hub.getByTestId(`mh-match-${fixtureId}`);
  await expect(card, where).toBeVisible();
  await expect(tag(card), `${where}: the type`).toHaveAttribute("data-mode", mode);
  await expect(card, `${where}: a screen reader hears it`).toHaveAccessibleDescription(new RegExp(WORDS[mode]));
}

async function asVisitor<T>(browser: Browser, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    return await run(await context.newPage());
  } finally {
    await context.close();
  }
}

test("chess is two tiles of one size, side by side, also when chess is not a recent sport and every sport is shown", async ({ page }) => {
  test.setTimeout(120_000);
  const { org, comp } = await mintClub(page, "Chess tiles");
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  await page.goto(`/o/${org.slug}/c/${comp.slug}/d/new`, { waitUntil: "load" });
  await dismissCookieBanner(page);
  await expect(page.getByTestId("division-builder-name")).toBeVisible({ timeout: NAV_MS });
  // The premise: this organisation has run nothing, so chess is one of the folded sports, both of its tiles.
  for (const mode of ["over_the_board", "online"] as const) await expect(page.locator(`label[data-sport="${TILE[mode]}"]`), `premise: ${mode} is folded`).toBeHidden();
  const more = page.getByTestId("division-builder-sport-more");
  await expect(async () => {
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
    await expect(more).toHaveAttribute("aria-expanded", "true", { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  let measured = 0;
  for (const width of [DESKTOP, 768, PHONE]) {
    await page.setViewportSize({ width, height: 900 });
    const { otb, online } = await chessTiles(page);
    expect(Math.abs(otb.y - online.y), `${width}px: one top`).toBeLessThanOrEqual(1);
    expect(Math.abs(otb.width - online.width), `${width}px: one width`).toBeLessThanOrEqual(1);
    expect(Math.abs(otb.height - online.height), `${width}px: one height`).toBeLessThanOrEqual(1);
    expect(online.x, `${width}px: Online is to the right`).toBeGreaterThan(otb.x);
    await expectNoHorizontalScroll(page);
    measured++;
  }
  expect(measured, "widths measured").toBe(3);
});

test("a division of each type, made by hand: the stored type, and the tag on every page that names it; the type cannot be changed", async ({ page, browser }) => {
  test.setTimeout(300_000);
  const request = page.request;
  expect([LONG.online.length, LONG.otb.length], "premise: 43-character names").toEqual([43, 43]);
  await page.setViewportSize({ width: DESKTOP, height: 900 });
  const { org, comp } = await mintClub(page, "Chess types");
  const compPage = `/o/${org.slug}/c/${comp.slug}`;

  // ---- 1 Two divisions through the builder, and what was stored.
  const online = await buildChess(page, `${compPage}/d/new`, comp.id, "online");
  const otb = await buildChess(page, `${compPage}/d/new`, comp.id, "over_the_board");
  const both = [
    { ...online, mode: "online" as Mode, name: LONG.online },
    { ...otb, mode: "over_the_board" as Mode, name: LONG.otb },
  ];
  expect((await storedConfig(online.id)).onlinePlay, "the online division stores Lichess").toBe("lichess");
  expect((await storedConfig(otb.id)).onlinePlay, "the over-the-board one stores no online play").toBeUndefined();

  // ---- 2 The organiser's pages, on a phone and on a desktop.
  for (const width of [DESKTOP, PHONE]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(compPage, { waitUntil: "load" });
    for (const d of both) {
      const row = page.getByTestId("desk-ledger-row").filter({ hasText: d.name });
      await expectTag(row, d.mode, `competition page @${width}`);
    }
    await expectNoHorizontalScroll(page);
    for (const d of both) {
      const base = await divisionPath(request, d.id);
      for (const at of ["?tab=fixtures", "/schedule"]) {
        await page.goto(`${base}${at}`, { waitUntil: "load" });
        const header = page.locator("div").filter({ has: page.getByRole("heading", { level: 1, name: d.name }) }).last();
        await expectTag(header, d.mode, `${at} @${width}`);
        await expectNoHorizontalScroll(page);
      }
    }
  }
  await page.setViewportSize({ width: DESKTOP, height: 900 });

  // ---- 3 The type is fixed: the stored one passes (every settings save sends the whole config), the other is refused and writes nothing.
  for (const d of both) {
    const stored = await storedConfig(d.id);
    const other = { ...stored, onlinePlay: d.mode === "online" ? "off" : "lichess", clock: CLOCK };
    const refused = await apiJson(request, `/api/v1/divisions/${d.id}`, "PATCH", { config: other });
    expect([refused.status, refused.error?.code], `${d.mode}: a changed type`).toEqual([422, "ONLINE_PLAY_LOCKED"]);
    expect(await storedConfig(d.id), `${d.mode}: the refusal wrote nothing`).toEqual(stored);
    const same = await apiJson(request, `/api/v1/divisions/${d.id}`, "PATCH", { config: stored });
    expect(same.status, `${d.mode}: the stored type again: ${JSON.stringify(same.error)}`).toBeLessThan(300);
  }
  // Division rules says the type nowhere as a choice: online keeps its Lichess clock, over the board has the free clock fields.
  const onlineRules = await openDivisionRules(page, await divisionPath(request, online.id), "format");
  await expect(onlineRules.getByTestId("division-time-control"), "online: the Lichess clock").toHaveValue("10+5");
  const otbRules = await openDivisionRules(page, await divisionPath(request, otb.id), "format");
  await expect(otbRules.getByRole("spinbutton", { name: "Time per side (minutes)" }), "over the board: its own clock").toBeVisible();

  // ---- 4 The public match cards, while neither division takes registrations.
  const matches: { mode: Mode; ids: string[] }[] = [];
  for (const d of both) {
    // Six players: the fewest that can play the Swiss the builder opens on (four rounds).
    await addPlayers(request, d.id, ["Ada", "Bo", "Cy", "Di", "Ed", "Fay"].map((n) => `${n} ${d.mode === "online" ? "Net" : "Hall"}`));
    matches.push({ mode: d.mode, ids: await startAndPair(request, d.id) });
  }
  // A time for every board: Next up lists only matches that have one, the three soonest. Over the board, the longer words, goes first.
  for (const { mode, ids } of matches) {
    const at = new Date(Date.now() + (mode === "over_the_board" ? 48 : 50) * 3_600_000).toISOString();
    for (const id of ids) {
      const timed = await apiJson(request, `/api/v1/fixtures/${id}`, "PATCH", { scheduled_at: at });
      expect(timed.status, `a time for the board: ${JSON.stringify(timed.error)}`).toBeLessThan(300);
    }
  }
  const panels = await withDb(async (sql) => sql`select 1 from registration_settings where division_id in ${sql([online.id, otb.id])} and enabled`);
  expect(panels.length, "premise: no division has a registration panel").toBe(0);
  let cards = 0;
  await asVisitor(browser, async (hub) => {
    for (const width of [DESKTOP, PHONE]) {
      await hub.setViewportSize({ width, height: 900 });
      await hub.goto(`/live/${org.slug}/${comp.slug}?tab=matches`, { waitUntil: "load" });
      await dismissCookieBanner(hub);
      for (const { mode, ids } of matches) {
        expect(ids.length, `${mode}: three boards`).toBe(3);
        for (const id of ids) {
          await expectCard(hub, id, mode, `match card @${width}`);
          cards++;
        }
      }
      await expectNoHorizontalScroll(hub);
    }
    // On the small phones the round is what a card has room for beside the type: its text is whole, and the stage's name is not drawn.
    let rounds = 0;
    for (const width of [PHONE, 360, 375]) {
      await hub.setViewportSize({ width, height: 900 });
      const read = await hub.locator('[data-testid^="mh-match-"][href] [data-testid="play-mode-tag"]').evaluateAll((types) =>
        types.map((type) => {
          const caption = type.nextElementSibling as HTMLElement;
          const stage = caption.querySelector("span");
          const [c, box] = [caption.getBoundingClientRect(), type.parentElement!.getBoundingClientRect()];
          return {
            all: caption.textContent,
            stage: stage?.textContent ?? null,
            stageDrawn: (stage?.getBoundingClientRect().width ?? 0) > 1,
            onTheLine: c.height > 0 && c.bottom <= box.bottom + 1,
            needs: caption.scrollWidth,
            has: caption.clientWidth,
          };
        }),
      );
      expect(read.length, `${width}px: six timed cards`).toBe(6);
      for (const r of read) {
        expect(r.needs, `${width}px: "${r.all}" needs ${r.needs}px and has ${r.has}px`).toBeLessThanOrEqual(r.has);
        expect([r.all, r.stage, r.stageDrawn, r.onTheLine], `${width}px: the round is on the card's line, the stage only for a screen reader`).toEqual(["Swiss \u00b7 Round 1", "Swiss \u00b7 ", false, true]);
        rounds++;
      }
    }
    expect(rounds, "rounds read: six cards at three widths").toBe(18);
    // "Time to be confirmed" beside a camera leaves less than the round needs, in English (41px of 48) as in Spanish: the round goes, and no
    // "ROU…" stays. The status is written into the page: this is about the row's room, not about the words.
    await hub.setViewportSize({ width: PHONE, height: 900 });
    let squeezed = 0;
    for (const status of ["TIME TBD", "HORA POR CONFIRMAR"]) {
      const seen = await hub.getByTestId(`mh-match-${matches[0]!.ids[0]}`).evaluate((el, words) => {
        const type = el.querySelector('[data-testid="play-mode-tag"]')!;
        const caption = type.nextElementSibling!;
        const slot = type.parentElement!.parentElement!.parentElement!.lastElementChild!;
        const drawn = () => caption.getBoundingClientRect().top < type.parentElement!.getBoundingClientRect().bottom;
        const time = slot.textContent;
        const before = drawn();
        slot.textContent = `\u25B6\uFE0E ${words}`;
        const after = drawn();
        const width = Math.round(type.getBoundingClientRect().width);
        slot.textContent = time;
        return { before, after, width };
      }, status);
      expect([seen.before, seen.after], `beside a time the round is drawn, beside "${status}" it is not`).toEqual([true, false]);
      expect(seen.width, `the type keeps its place beside "${status}"`).toBeGreaterThan(20);
      squeezed++;
    }
    expect(squeezed, "long statuses read").toBe(2);
    // The Overview's Next up, the narrowest cards there are: the round is named in full beside the type.
    await hub.setViewportSize({ width: DESKTOP, height: 900 });
    await hub.goto(`/live/${org.slug}/${comp.slug}`, { waitUntil: "load" });
    const nextUp = hub.getByTestId("mh-next-up").locator('[data-testid^="mh-match-"][href]');
    await expect(nextUp.first()).toBeVisible({ timeout: NAV_MS });
    const captions = await nextUp.evaluateAll((els) =>
      els.map((el) => {
        const type = el.querySelector('[data-testid="play-mode-tag"]')!;
        const caption = type.nextElementSibling as HTMLElement;
        return { mode: type.getAttribute("data-mode"), text: caption.textContent, cut: caption.scrollWidth - caption.clientWidth, w: Math.round(el.getBoundingClientRect().width) };
      }),
    );
    expect(captions.length, "Next up cards read").toBeGreaterThan(0);
    expect(captions.map((c) => c.mode), "anti-vacuity: the longer words are among them").toContain("over_the_board");
    for (const c of captions) expect(c.cut, `Next up (${c.w}px): "${c.text}" is not cut`).toBeLessThanOrEqual(0);
    // The Overview's Live now, a row that scrolls sideways: with two games on, the page itself is still no wider than the screen.
    // Over the board only: an online game is started by Lichess.
    const live = matches.find((m) => m.mode === "over_the_board")!.ids.slice(0, 2);
    for (const id of live) {
      const started = await apiJson(request, `/api/v1/fixtures/${id}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {} });
      expect(started.status, `start a board: ${JSON.stringify(started.error)}`).toBeLessThan(300);
    }
    const pageWidths: Record<number, number> = {};
    for (const width of [PHONE, 375, 768]) {
      await hub.setViewportSize({ width, height: 900 });
      await expect(async () => {
        await hub.goto(`/live/${org.slug}/${comp.slug}`, { waitUntil: "load" });
        for (const id of live) await expect(hub.getByTestId(`mh-live-now-card-${id}`)).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: NAV_MS });
      const row = hub.getByTestId("mh-live-now");
      await expect(row.getByTestId("play-mode-tag"), `@${width}: two live cards, each with its type`).toHaveCount(2);
      if (width === PHONE) expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth), "premise: the row is wider than a phone").toBeGreaterThan(0);
      pageWidths[width] = await hub.evaluate(() => document.documentElement.scrollWidth);
    }
    expect(pageWidths, "the page's own width with two live cards").toEqual({ 320: 320, 375: 375, 768: 768 });
  });
  expect(cards, "cards read: three boards, two types, two widths").toBe(12);

  // ---- 5 Registration opened on both: each card says its type; the online one keeps its Lichess note.
  for (const d of both) {
    const panel = await apiJson(request, `/api/v1/divisions/${d.id}/registration-settings`, "PUT", {
      enabled: true, entrant_kind: "individual", fee_cents: 0, payment_method: "offline", form_fields: [],
    });
    expect(panel.status, `registration panel: ${JSON.stringify(panel.error)}`).toBeLessThan(300);
  }
  await asVisitor(browser, async (reg) => {
    await reg.setViewportSize({ width: DESKTOP, height: 900 });
    await reg.goto(`/live/${org.slug}/${comp.slug}/register`, { waitUntil: "load" });
    await dismissCookieBanner(reg);
    await reg.locator("#reg-who-name").fill("Ada Visitor");
    await reg.locator("#reg-who-email").fill(`delivered+chess-type-${TAG}@resend.dev`);
    await reg.getByTestId("reg-next").click();
    for (const width of [DESKTOP, PHONE]) {
      await reg.setViewportSize({ width, height: 900 });
      for (const d of both) {
        const card = reg.locator("div.rounded-xl").filter({ has: reg.getByRole("heading", { name: d.name, exact: true }) }).last();
        await expectTag(card, d.mode, `registration card @${width}`);
        const note = card.getByText(L["register.online.lichess"]!, { exact: true });
        if (d.mode === "online") await expect(note, "the online note stays").toBeVisible();
        else await expect(note, "no online note over the board").toHaveCount(0);
      }
      await expectNoHorizontalScroll(reg);
    }
  });
});

test("a match card read out of a folded round of a big division still says over the board", async ({ page, browser }) => {
  test.setTimeout(240_000);
  const request = page.request;
  const { org, comp } = await mintClub(page, "Chess rounds");
  const make = async (name: string, config: Record<string, unknown>) => {
    const made = await apiJson<{ id: string }>(request, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
      name, sport_key: "boardgame", variant_key: "classical", config: { variant: "classical", clock: CLOCK, ...config },
    });
    expect(made.status, `${name}: ${JSON.stringify(made.error)}`).toBeLessThan(300);
    return made.data!.id;
  };
  // 21 players in a single league is 210 matches, over the 200 a page serves whole: every round but the open one is folded.
  const big = await make("Club championship", {});
  const players = await addPlayers(request, big, Array.from({ length: 21 }, (_, i) => `Player ${String(i + 1).padStart(2, "0")}`));
  const { fixtureIds } = await createStageAndGenerate(request, big);
  expect(fixtureIds.length, "premise: over the paging line").toBe(210);
  // A second division, so a card names its division (and with it the type). It plays online, so a card that guessed would show.
  const small = await make("Online cup", { onlinePlay: "lichess" });
  await addPlayers(request, small, ["Ada", "Bo"]);
  const cup = await createStageAndGenerate(request, small, { kind: "knockout", name: "Cup" });

  const mine = await withDb(async (sql) => {
    const rows = await sql<{ id: string; round_no: number }[]>`
      select id, round_no from fixtures where division_id = ${big} and ${players[0]!.id} in (home_entrant_id, away_entrant_id) order by round_no`;
    return [...rows];
  });
  expect(mine.length, "premise: Player 01 plays twenty").toBe(20);
  const last = mine.at(-1)!;
  await asVisitor(browser, async (hub) => {
    await hub.setViewportSize({ width: DESKTOP, height: 900 });
    await hub.goto(`/live/${org.slug}/${comp.slug}?tab=matches`, { waitUntil: "load" });
    await dismissCookieBanner(hub);
    await expect(hub.getByTestId("mh-round").first(), "the big division reads by round").toBeVisible({ timeout: NAV_MS });
    await expect(hub.getByTestId(`mh-match-${last.id}`), `premise: round ${last.round_no} is folded`).toHaveCount(0);
    await expectCard(hub, cup.fixtureIds[0]!, "online", "the online cup's card, served with the page");
    // A chosen player's matches are read from every round and listed by day, each naming its division.
    await hub.getByTestId("mh-team-search").fill("player 01");
    await hub.getByTestId("mh-team-search").press("Enter");
    let read = 0;
    for (const m of mine) {
      await expectCard(hub, m.id, "over_the_board", `round ${m.round_no}`);
      read++;
    }
    expect(read, "cards read out of the rounds").toBe(20);
  });
});
