// The slideshow and the court screens are on EVERY plan (plan limits C7, owner 2026-12-08). /pricing and the in-app comparison tick both
// for Community, Event Pass and Pro, and no `plan_entitlements` row backs those two ticks (`EVERY_PLAN_ROWS` in lib/pricing-matrix.ts), so
// this file is what holds them: it opens each as a COMMUNITY organisation, through the product's own doors, and reads what comes back.
//
//   * the court screen and the wall: `getCourtView` / `getWallView` answer "ready" with the placed match, and `realtime` is false (the
//     one thing a plan changes: how fast the screen updates, which the third row of the table reads);
//   * both noticeboard slideshow pages: the page reads the organisation's own channel (its divisions' slides) and hands it to the screen,
//     and the only entitlement it asks is `realtime`;
//   * the source: no gate on any of those doors asks an entitlement outside a closed list, so a plan gate added to a screen reddens
//     here, where the pricing ticks are, instead of silently making "every plan" untrue.
//
// Plan access does not vary by sport (the doors are sport-blind), so one sport (the seed's generic doubles) is the right sweep here.
// Real Postgres required for the first two blocks; skipped without DATABASE_URL (CI runs it).
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements, orgPlanKey } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { between, place, at } from "@/server/usecases/__tests__/_match-day-seed";
import { getCourtView, getWallView } from "../court-view";
import { HAS_DB, courtLink, pairsOf, registerCourtViewRig, seedDay, wallLink } from "./_court-view-rig";

const h = vi.hoisted(() => ({ page: null as null | { auth: unknown; org: { id: string; slug: string; role: string } } }));
vi.mock("next/font/google", () => ({ Archivo: () => ({ variable: "font-tv-sentinel", className: "" }) }));
vi.mock("@/server/logger", () => ({ log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
  revalidatePath: vi.fn(),
}));
// The one seam the pages need that has no meaning outside a request: who is signed in. Everything past it is the real thing.
vi.mock("@/server/page-auth", () => ({
  requireResourcePageAuth: async () => ({ auth: h.page!.auth, user: { id: "u1", email: "o@test.local" }, org: h.page!.org, canEdit: true, canScore: true }),
}));

import CompetitionSlideshowPage from "@/app/slideshow/competitions/[id]/page";
import DivisionSlideshowPage from "@/app/slideshow/divisions/[id]/page";

registerCourtViewRig();

/** A Community organisation with one placed match on court 1 (`seedDay` seeds a Pro one, so it is moved to Community and read back). */
async function communityDay() {
  const day = await seedDay();
  await setOrgPlan(day.orgId, "community");
  await invalidateOrgEntitlements(day.orgId);
  expect(await orgPlanKey(day.orgId), "premise: the organisation is on Community").toBe("community");
  const [{ on }] = await sql<{ on: boolean | null }[]>`select org_has_feature(${day.orgId}::uuid, 'realtime', ${day.comp.id}::uuid) as on`;
  expect(on, "premise: Community has no realtime (the plan's one difference here)").toBe(false);
  const { p1, p2 } = pairsOf(day);
  await place(day, between(day.comp, p1, p2).id, 0, day.courts.c1);
  return day;
}

describe.skipIf(!HAS_DB)("the screens open on Community", () => {
  it("a court screen and a wall open with the placed match, and update by polling (realtime off)", async () => {
    const day = await communityDay();
    const court = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);

    const view = await getCourtView(court.code, at(1));
    // The match is placed but not started, so the court reads "up next" (its other states are live, standings and "unavailable", the
    // door that opens nothing): anything but "unavailable", and the placed match on it, is a screen that opened.
    expect(view.state, "the court screen opens").toBe("upnext");
    expect(view.match?.fixtureId, "and carries the placed match").toEqual(expect.any(String));
    expect(view.realtime, "updating by poll, not push").toBe(false);

    const w = await getWallView(wall.code, at(1));
    expect(w.state, "the wall opens").toBe("ready");
    expect(w.courts.length, "with the court that holds the match").toBeGreaterThan(0);
    expect(w.realtime).toBe(false);
  });

  it("both slideshow pages open for a Community organisation: slides built, the screen asked to poll (realtime off)", async () => {
    const day = await communityDay();
    const [org] = await sql<{ id: string; slug: string }[]>`select id, slug from organizations where id = ${day.orgId}`;
    h.page = { auth: day.auth, org: { id: org!.id, slug: org!.slug, role: "owner" } };

    type Screen = { props: { data: { divisions: { slides: unknown[] }[] }; feed: { kind: string; realtime: boolean } } };
    const slidesOf = (page: Screen) => page.props.data.divisions.flatMap((d) => d.slides);

    const competition = (await CompetitionSlideshowPage({ params: Promise.resolve({ id: day.comp.id }) })) as unknown as Screen;
    expect(slidesOf(competition).length, "the competition screen has slides to cycle").toBeGreaterThan(0);
    expect(competition.props.feed, "competition screen: poll").toMatchObject({ kind: "page", realtime: false });

    const board = (await DivisionSlideshowPage({ params: Promise.resolve({ id: day.comp.divisionId }) })) as unknown as Screen;
    expect(slidesOf(board).length, "the division screen has slides to cycle").toBeGreaterThan(0);
    expect(board.props.feed, "division screen: poll").toMatchObject({ kind: "page", realtime: false });
  });
});

// ── the source: no plan gate on a screen but `realtime` ───────────────────────────────────────────────────────────────────────────
const SRC = path.resolve(__dirname, "../../..");
/** Every way the code asks a plan something: the entitlement readers, the plan-lapse and pass-scope helpers, and the raw SQL function. The raw
 *  `org_has_feature(` takes its key as the SECOND argument after an expression (`${orgId}::uuid`), which the optional first-argument group does
 *  not match, so it reads as a key-less ask and is flagged unless it is moved to a reader. */
const GATE = /\b(hasFeature|requireFeature|getLimit|withinLimit|assertWithinLimit|orgPlanKey|isPaidPlan|hasFeatureOnAnyPass|featureScopes|isPlanLapsed|org_has_feature)\s*\(\s*(?:[A-Za-z_.]+\s*,\s*)?(["'`][^"'`]+["'`])?/g;
/** The doors a screen opens through, and what each is allowed to ask. `dashboard.theme` and `branding` only decide the colours and the
 *  logo of a board that opens either way (`orgBoardChrome`, the sponsor lockup), never whether it opens. */
const ALLOWED = new Set(["realtime", "dashboard.theme", "branding"]);

function files(dir: string, accept: (f: string) => boolean, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "__tests__" && e.name !== "node_modules") files(full, accept, out);
    } else if (/\.tsx?$/.test(e.name) && accept(full)) out.push(full);
  }
  return out;
}

describe("no door of the slideshow or the court screens asks a plan for anything but `realtime`", () => {
  // Every door a screen is opened, made or managed through. A folder that disappears or empties fails below (the per-source count), so a
  // rename cannot quietly take a door out of the scan.
  const SOURCES: Array<[label: string, found: string[]]> = [
    ["server/tv", files(path.join(SRC, "server", "tv"), () => true)],
    ["app/slideshow", files(path.join(SRC, "app", "slideshow"), () => true)],
    ["app/tv", files(path.join(SRC, "app", "tv"), () => true)],
    ["app/api/tv", files(path.join(SRC, "app", "api", "tv"), () => true)],
    // The organiser's side: the Screens panel's API (make, list, regenerate, revoke a link) and the page that hosts the panel.
    ["app/api/v1/competitions/[id]/tv-links", files(path.join(SRC, "app", "api", "v1", "competitions", "[id]", "tv-links"), () => true)],
    ["app/o/[orgSlug]/c/[compSlug]/screens", files(path.join(SRC, "app", "o", "[orgSlug]", "c", "[compSlug]", "screens"), () => true)],
    // The quick-match side: the signed-in-by-token door and the usecase behind it.
    ["app/q/[token]/tv", files(path.join(SRC, "app", "q", "[token]", "tv"), () => true)],
    ["server/slideshow-data.ts", [path.join(SRC, "server", "slideshow-data.ts")]],
    ["server/usecases/quick-match-tv.ts", [path.join(SRC, "server", "usecases", "quick-match-tv.ts")]],
  ];
  const doors = SOURCES.flatMap(([, found]) => found);

  it("scans every door source, each one non-empty, and says how many files it read", () => {
    for (const [label, found] of SOURCES) expect(found.length, `no files found under ${label}`).toBeGreaterThan(0);
    for (const f of doors) expect(fs.existsSync(f), `${f} is gone`).toBe(true);
    // Printed on purpose: a scan that reads nothing must be visible as such in the run, and the count moves when a door is added.
    console.info(`screens-every-plan: ${doors.length} door files checked across ${SOURCES.length} sources`);
    expect(doors.length, "zero door files checked").toBeGreaterThan(0);
  });

  it("scans the doors and finds the `realtime` asks (anti-vacuity: the scan sees what it is looking for)", () => {
    expect(doors.length, `the doors were found (${doors.length} files)`).toBeGreaterThan(25);
    let realtime = 0;
    for (const f of doors) for (const m of fs.readFileSync(f, "utf8").matchAll(GATE)) if (m[2]?.slice(1, -1) === "realtime") realtime++;
    expect(realtime, "the court view and both boards ask `realtime`").toBeGreaterThanOrEqual(5);
  });

  it("every entitlement ask on those doors names a key from the closed list, and none asks a plan or a limit", () => {
    const stray: string[] = [];
    let asks = 0;
    for (const f of doors) {
      for (const m of fs.readFileSync(f, "utf8").matchAll(GATE)) {
        asks++;
        const key = m[2]?.slice(1, -1);
        if (key === undefined || !ALLOWED.has(key)) stray.push(`${path.relative(SRC, f)}: ${m[0].trim()}`);
      }
    }
    expect(asks, "anti-vacuity: asks were read").toBeGreaterThanOrEqual(8);
    expect(stray, "a plan gate on a screen makes the pricing table's `every plan` ticks untrue").toEqual([]);
  });
});
