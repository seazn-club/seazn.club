// Hall TV court screens, plan Task 8 (the sponsor producer): the lockup of the bottom strip, read once for the competition and carried on
// the view a screen is handed (`CourtView.sponsor`, `WallView.sponsor`), through the SAME door as the rest of the view.
//
// The rules under test come from the dispatch and the product's own sponsor surfaces, never from the module:
//  - WHO is "presented by" is the public page's rule (`hasTitleSponsor`, `components/public-site/sponsors-board.tsx`): a TITLE sponsor
//    of an org whose plan has sponsor tiers, active and unarchived, the competition's own before an org-wide one (`resolveSponsors`'
//    order). A partner or gold sponsor is on the public board's strip but never "presented by"; an org without tiers has no title
//    tier at all (its leftover `title` row is a flat partner chip);
//  - the brand colour is the org's public accent, behind the SAME entitlement gate the public pages use (`dashboard.theme`), the
//    competition's own colour before the org's; it is a hex colour or nothing (it is painted through an inline style);
//  - the logo is an absolute http(s) address or a site path, never anything else (it is an `<img src>` on a no-login screen);
//  - a court's screen and the wall carry it; a wall CELL never does (the strip is the wall's, not a cell's); a quick match has none
//    and does not even read the sponsors; a link that opens nothing carries none;
//  - the read is a courtesy: a sponsor read that fails leaves the screen with no lockup, never a failed poll, and recovers on the next.
//
// Real Postgres required (skipped without DATABASE_URL; CI runs them).
import { describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { archiveSponsor, createSponsor, patchSponsor } from "@/server/usecases/sponsors";
import { place, type Day } from "@/server/usecases/__tests__/_match-day-seed";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { createCompetition } from "@/server/usecases/competitions";
import { HAS_DB, courtLink, makeQuickMatch, registerCourtViewRig, seedDay, wallLink } from "./_court-view-rig";
import { createQuickMatchTvLink, revokeTvLink } from "../links";
import { getCourtView, getWallView, unavailableCourtView, unavailableWallView } from "../court-view";

// The warnings logged (the soft failure is read from here) and a seam that makes the sponsors read fail on demand and counts its calls.
const logged = vi.hoisted(() => ({ warn: [] as unknown[][] }));
const sponsorsSeam = vi.hoisted(() => ({ fail: false, calls: 0 }));
vi.mock("@/server/logger", () => {
  const quiet: Record<string, unknown> = {
    info: () => undefined,
    warn: (...args: unknown[]) => {
      logged.warn.push(args);
    },
    error: () => undefined,
    debug: () => undefined,
    trace: () => undefined,
    fatal: () => undefined,
  };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/server/usecases/sponsors", async (orig) => {
  const real = await orig<typeof import("@/server/usecases/sponsors")>();
  return {
    ...real,
    resolveSponsors: async (...args: Parameters<typeof real.resolveSponsors>) => {
      sponsorsSeam.calls++;
      if (sponsorsSeam.fail) throw new Error("the sponsors read failed (test seam)");
      return real.resolveSponsors(...args);
    },
  };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
registerCourtViewRig();

const LOGO = "https://cdn.example.test/logos/northfield.png";
const BRAND = "#ff8a5c";

/** A seeded day whose first court holds one match (so the wall has a cell to carry, or not carry, the lockup). */
async function dayWithMatch(): Promise<Day> {
  const day = await seedDay();
  await place(day, day.comp.fixtures[0]!.id, 0, day.courts.c1);
  return day;
}
const titleOf = (day: Day, name: string, extra: { logo_path?: string; competition_id?: string | null; tier?: "title" | "gold" | "silver" | "partner" } = {}) =>
  createSponsor(day.auth, { name, tier: extra.tier ?? "title", status: "active", ...(extra.logo_path === undefined ? {} : { logo_path: extra.logo_path }), ...(extra.competition_id === undefined ? {} : { competition_id: extra.competition_id }) });
const setBranding = async (table: "organizations" | "competitions", id: string, colour: unknown) =>
  sql`update ${sql(table)} set branding = ${sql.json({ colors: { primary: colour } } as never)} where id = ${id}`;

/** The lockup both screens read for a day's competition: the court's own view and the wall's. */
async function lockups(day: Day, now?: Date) {
  const court = await courtLink(day, day.courts.c1);
  const wall = await wallLink(day);
  return { court: (await getCourtView(court.code, now)).sponsor, wall: (await getWallView(wall.code, now)).sponsor };
}

describe.skipIf(!HAS_DB)("the sponsor producer: who is presented by (court screen and wall)", () => {
  it("a title sponsor of the competition is carried by the court's view AND the wall's, with its logo and the org's brand colour", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Northfield Sports", { logo_path: LOGO, competition_id: day.comp.id });
    await setBranding("organizations", day.orgId, BRAND);
    const expected = { name: "Northfield Sports", logoUrl: LOGO, colour: BRAND };
    expect(await lockups(day)).toEqual({ court: expected, wall: expected });
  });

  it("no sponsor at all: null on both, never an empty object (the strip is then absent)", async () => {
    const day = await dayWithMatch();
    expect(await lockups(day)).toEqual({ court: null, wall: null });
  });

  it("only a TITLE sponsor is 'presented by': a gold, silver or partner sponsor beside it changes nothing, and alone they are no lockup (counted)", async () => {
    const day = await dayWithMatch();
    let checked = 0;
    for (const tier of ["gold", "silver", "partner"] as const) {
      await titleOf(day, `Only ${tier}`, { tier });
      expect(await lockups(day), `a ${tier} sponsor alone`).toEqual({ court: null, wall: null });
      checked++;
    }
    expect(checked).toBe(3);
    await titleOf(day, "The Title One");
    const both = await lockups(day);
    expect(both.court?.name, "positive pair: the title among them").toBe("The Title One");
    expect(both.wall?.name).toBe("The Title One");
  });

  it("a sponsor that is not active, is archived, or belongs to another competition or another org is no lockup; the live one beside them is (positive pair)", async () => {
    const day = await dayWithMatch();
    const other = await seedOrg("pro");
    const pending = await createSponsor(day.auth, { name: "Pending Co", tier: "title", status: "pending" });
    const inactive = await createSponsor(day.auth, { name: "Inactive Co", tier: "title", status: "inactive" });
    const archived = await createSponsor(day.auth, { name: "Archived Co", tier: "title", status: "active" });
    await archiveSponsor(day.auth, archived.id);
    // another competition of the same org: a sponsor scoped to it is not this competition's
    const elsewhere = await createCompetition(day.auth, { ends_on: "2030-12-31", name: "Elsewhere", visibility: "public", branding: {} });
    await createSponsor(day.auth, { name: "Elsewhere Co", tier: "title", status: "active", competition_id: elsewhere.id });
    await createSponsor(other.auth, { name: "Stranger Co", tier: "title", status: "active" });
    expect(pending.status).toBe("pending");
    expect(inactive.status).toBe("inactive");
    expect(await lockups(day), "none of the five is this competition's lockup").toEqual({ court: null, wall: null });
    await titleOf(day, "Live Co");
    expect((await lockups(day)).court?.name).toBe("Live Co");
  });

  it("an org WITHOUT sponsor tiers has no title tier: its leftover title row is a flat chip, never 'presented by' (positive pair: the same row on a tiered org)", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Leftover Title");
    expect((await lockups(day)).court?.name, "premise: tiered, the title shows").toBe("Leftover Title");
    // The plan loses its tiers: a staff deny on the key (the override layer), exactly what a downgrade is to this read.
    await sql`insert into org_entitlement_overrides (org_id, feature_key, bool_value) values (${day.orgId}, 'sponsors.tiers', false)`;
    await invalidateOrgEntitlements(day.orgId);
    expect(await lockups(day)).toEqual({ court: null, wall: null });
  });

  it("two title sponsors: the competition's own is presented by, before an org-wide one (the board's own order)", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Org Wide Title");
    await titleOf(day, "Competition Title", { competition_id: day.comp.id });
    expect((await lockups(day)).court?.name).toBe("Competition Title");
    expect((await lockups(day)).wall?.name).toBe("Competition Title");
  });
});

describe.skipIf(!HAS_DB)("the sponsor producer: the brand colour and the logo are data from the organiser, so each is checked", () => {
  it("the colour is the org's accent behind the public pages' own gate: no branding, a denied theme key and junk are all null; the competition's colour comes first (counted)", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Colourful Co");
    expect((await lockups(day)).court?.colour, "no branding").toBeNull();
    await setBranding("organizations", day.orgId, "#112233");
    expect((await lockups(day)).court?.colour, "the org's").toBe("#112233");
    await setBranding("competitions", day.comp.id, "#445566");
    expect((await lockups(day)).court?.colour, "the competition's before the org's").toBe("#445566");
    // A competition with no colour of its own falls back to the org's: the chain is per blob, as the page's theme chain is.
    await sql`update competitions set branding = '{}'::jsonb where id = ${day.comp.id}`;
    expect((await lockups(day)).court?.colour).toBe("#112233");
    // the gate: a plan without the theme key shows the name but not the colour
    await sql`insert into org_entitlement_overrides (org_id, feature_key, bool_value) values (${day.orgId}, 'dashboard.theme', false)`;
    await invalidateOrgEntitlements(day.orgId);
    const gated = await lockups(day);
    expect(gated.court, "the sponsor itself still shows").not.toBeNull();
    expect(gated.court?.colour, "the colour does not").toBeNull();
    expect(gated.wall?.colour).toBeNull();
  });

  it("a colour that is not a hex colour is null, whatever else the sponsor shows: a style-injection string, a name, a number, a short or a long hex (counted)", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Colourful Co");
    const junk: unknown[] = ["red", "#ff8a5c; background: url(//evil)", "#12", "#1234567", "rgb(1,2,3)", 7, ["#fff"], "", " #fff"];
    let checked = 0;
    for (const colour of junk) {
      await setBranding("organizations", day.orgId, colour);
      const { court, wall } = await lockups(day);
      expect(court?.name, `${JSON.stringify(colour)}: the sponsor still shows`).toBe("Colourful Co");
      expect(court?.colour, JSON.stringify(colour)).toBeNull();
      expect(wall?.colour, JSON.stringify(colour)).toBeNull();
      checked++;
    }
    expect(checked, "every junk shape ran").toBe(junk.length);
    for (const good of ["#abc", "#AABBCC", "#0a0b0c"]) {
      await setBranding("organizations", day.orgId, good);
      expect((await lockups(day)).court?.colour, `positive pair: ${good}`).toBe(good);
    }
    // The chain's first blob that carries a colour wins, and a winner that is not usable is no colour, not the next blob's (the page's
    // own rule): a competition's junk colour does not fall through to the org's good one, but an EMPTY one carries no colour at all.
    await setBranding("organizations", day.orgId, "#0a0b0c");
    await setBranding("competitions", day.comp.id, "red");
    expect((await lockups(day)).court?.colour, "a junk winner stops the chain").toBeNull();
    await setBranding("competitions", day.comp.id, "");
    expect((await lockups(day)).court?.colour, "an empty colour is no colour: the org's follows").toBe("#0a0b0c");
  });

  it("the logo is an absolute http(s) address or a site path; anything else is no logo and the name still shows (counted, with its positive pairs)", async () => {
    const day = await dayWithMatch();
    const sponsor = await titleOf(day, "Logo Co");
    const bad = ["javascript:alert(1)", "data:text/html;base64,AAAA", "//evil.example/x.png", "ftp://files.example/x.png", "logos/x.png", "file:///etc/passwd"];
    let checked = 0;
    for (const logo of bad) {
      await sql`update sponsors set logo_path = ${logo} where id = ${sponsor.id}`;
      const { court, wall } = await lockups(day);
      expect(court?.name, `${logo}: the name still shows`).toBe("Logo Co");
      expect(court?.logoUrl, logo).toBeNull();
      expect(wall?.logoUrl, logo).toBeNull();
      checked++;
    }
    expect(checked).toBe(bad.length);
    for (const logo of ["https://cdn.example.test/a.png", "http://cdn.example.test/a.png", "/uploads/a.png"]) {
      await sql`update sponsors set logo_path = ${logo} where id = ${sponsor.id}`;
      expect((await lockups(day)).court?.logoUrl, `positive pair: ${logo}`).toBe(logo);
    }
    await sql`update sponsors set logo_path = null where id = ${sponsor.id}`;
    expect((await lockups(day)).court?.logoUrl, "no logo at all").toBeNull();
  });
});

describe.skipIf(!HAS_DB)("the sponsor producer: where the lockup is and is not carried", () => {
  it("a wall's CELLS carry none (the strip is the wall's), the wall itself does; a wall with NO cell still does (empty wall, positive pair)", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Northfield Sports");
    const wall = await getWallView((await wallLink(day)).code);
    expect(wall.courts.length, "premise: the wall has a cell").toBeGreaterThan(0);
    expect(wall.sponsor?.name).toBe("Northfield Sports");
    for (const cell of wall.courts) expect(cell.sponsor, `cell ${cell.courtName}`).toBeNull();
    // a competition with nothing placed on any court: the wall has no cell and still says who presents it
    await sql`update fixtures set court_id = null, venue_id = null where division_id = ${day.comp.divisionId}`;
    const empty = await getWallView((await wallLink(day)).code);
    expect(empty.courts).toEqual([]);
    expect(empty.sponsor?.name).toBe("Northfield Sports");
  });

  it("a link that opens nothing carries none: the neutral views, a revoked court link and a revoked wall link (the sponsor is the org's data)", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Northfield Sports");
    expect(unavailableCourtView().sponsor).toBeNull();
    expect(unavailableWallView().sponsor).toBeNull();
    const court = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);
    expect((await getCourtView(court.code)).sponsor, "premise: open").not.toBeNull();
    await revokeTvLink(day.auth, court.id);
    await revokeTvLink(day.auth, wall.id);
    expect((await getCourtView(court.code)).sponsor).toBeNull();
    expect((await getWallView(wall.code)).sponsor).toBeNull();
    expect((await getCourtView("NOPENOPE")).sponsor).toBeNull();
  });

  it("a quick match has no lockup and does not even read the sponsors (no query on the hot path); the organiser's court beside it reads once per view (positive pair)", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Northfield Sports");
    const qm = await makeQuickMatch();
    const link = await createQuickMatchTvLink(qm);
    sponsorsSeam.calls = 0;
    const view = await getCourtView(link.code);
    expect(view.state, "premise: a real quick-match screen").not.toBe("unavailable");
    expect(view.sponsor).toBeNull();
    expect(sponsorsSeam.calls, "the quick match read no sponsors").toBe(0);
    await getCourtView((await courtLink(day, day.courts.c1)).code);
    expect(sponsorsSeam.calls, "the organiser's court read them once").toBe(1);
  });
});

describe.skipIf(!HAS_DB)("the sponsor producer: the sequence a screen lives through", () => {
  it("a sponsor added after the first read shows on the next, a changed name follows, and a taken-down one goes (the screen's own poll, three reads)", async () => {
    const day = await dayWithMatch();
    const court = await courtLink(day, day.courts.c1);
    expect((await getCourtView(court.code)).sponsor, "before").toBeNull();
    const s = await titleOf(day, "First Name");
    expect((await getCourtView(court.code)).sponsor?.name, "after it is added").toBe("First Name");
    await patchSponsor(day.auth, s.id, { name: "Second Name" });
    expect((await getCourtView(court.code)).sponsor?.name, "after the rename").toBe("Second Name");
    await archiveSponsor(day.auth, s.id);
    expect((await getCourtView(court.code)).sponsor, "after it is archived").toBeNull();
  });

  it("a sponsors read that fails costs the lockup, never the screen: the view is whole, a warning names ids only, and the next read recovers", async () => {
    const day = await dayWithMatch();
    await titleOf(day, "Northfield Sports");
    const court = await courtLink(day, day.courts.c1);
    const wall = await wallLink(day);
    logged.warn.length = 0;
    sponsorsSeam.fail = true;
    try {
      const view = await getCourtView(court.code);
      const wallView = await getWallView(wall.code);
      expect(view.state, "the court's view is whole").not.toBe("unavailable");
      expect(view.courtName).toBe("Court 1");
      expect(view.sponsor).toBeNull();
      expect(wallView.state).toBe("ready");
      expect(wallView.courts.length, "the wall's cells are whole").toBeGreaterThan(0);
      expect(wallView.sponsor).toBeNull();
    } finally {
      sponsorsSeam.fail = false;
    }
    const warnings = logged.warn.filter((args) => JSON.stringify(args).includes("sponsor"));
    expect(warnings.length, "one warning per failed read (court and wall)").toBe(2);
    for (const args of warnings) {
      const ctx = JSON.stringify(args[0], (_k, v) => (v instanceof Error ? undefined : v));
      expect(ctx, "ids only: no sponsor name, no code").not.toMatch(/Northfield|[A-Z2-7]{8}/);
    }
    expect((await getCourtView(court.code)).sponsor?.name, "recovered").toBe("Northfield Sports");
  });
});
