// /d/new on a completed or archived competition (owner, 2026-11-24): the create wizard used to render and then 409 on submit
// (COMPETITION_ENDED). The page now refuses up front - a redirect to the competition page, like a view-only member - judged by the
// SAME predicate the write uses (`competitionIsEnded`). The live case is the positive pair: the wizard still renders.
import { beforeEach, describe, expect, it, vi } from "vitest";

// `cap` and `seen` belong to the plan-limits B3 pair below: what the (stubbed) limit lookup answers, and what the builder was handed.
// The cap here is a stub the page must pass through unchanged, not a plan figure.
const h = vi.hoisted(() => ({
  status: "live",
  canEdit: true,
  builderRendered: 0,
  cap: null as number | null,
  /** The lookup rejects (a transient failure of the entitlement read). */
  capFails: false,
  limitCalls: [] as unknown[][],
  planKey: "community",
  online: false,
  /** The catalogue read: Community's figure as the matrix carries it; `matrixFails` makes the read itself reject. */
  communityFigure: 30 as number | null,
  /** Pro's figure as the same matrix carries it (a stand-in the page must pass through); null leaves Pro's row out. */
  proFigure: 90 as number | null,
  matrixFails: false,
  /** The organisation's own staff limit on the entrant key (`overrideRow`): null = none; `overrideFails` makes the read reject. */
  override: null as { bool_value: boolean | null; int_value: number | null } | null,
  overrideFails: false,
  /** How many times the page asked for the catalogue. */
  matrixReads: 0,
  errors: [] as unknown[][],
  seen: [] as Array<{ entrantCap?: { cap: number | null; community: boolean; proFigure: number | null }; onlinePackage?: { planCap: number | null } }>,
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/server/page-auth", () => ({
  requireCompetitionPage: async () => ({
    auth: { orgId: "org-1" },
    org: { id: "org-1", name: "Riverside CC", slug: "riverside" },
    competition: { id: "comp-1", name: "Summer League", slug: "summer-league" },
    canEdit: h.canEdit,
  }),
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: async () => ({ id: "comp-1", name: "Summer League", status: h.status, starts_on: null, ends_on: null }),
}));
vi.mock("@/server/engine-db", () => ({ resolveModule: () => ({}) }));
vi.mock("@/server/usecases/external-play", () => ({ onlineChessOffered: async () => h.online }));
vi.mock("@/server/usecases/stream-credits-tab", () => ({ projectedStreamCreditsTotal: async () => 5 }));
vi.mock("@/lib/pricing-matrix-server", () => ({
  loadPricingMatrix: async () => {
    h.matrixReads++;
    if (h.matrixFails) throw new Error("the catalogue read failed");
    return h.communityFigure === null
      ? {}
      : {
          "entrants.per_division.max": {
            community: { bool_value: null, int_value: h.communityFigure },
            ...(h.proFigure === null ? {} : { pro: { bool_value: null, int_value: h.proFigure } }),
          },
        };
  },
}));
vi.mock("@/server/logger", () => ({
  log: {
    error: (...args: unknown[]) => void h.errors.push(args),
    warn: (...args: unknown[]) => void h.errors.push(args),
    info: () => undefined,
    debug: () => undefined,
  },
}));
vi.mock("@/server/external-play/camera-policy", () => ({ competitionCameraPolicy: async () => "off" }));
vi.mock("@/server/usecases/format-gates", () => ({ templateLocksForOrg: async () => ({}) }));
vi.mock("@/server/usecases/division-slots", () => ({ archivedSlotsExplainRefusal: async () => false }));
vi.mock("@/server/usecases/venues", () => ({ listVenues: async () => [] }));
vi.mock("@/server/usecases/divisions", () => ({ recentDivisionSports: async () => [] }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/lib/db", () => ({
  withTenant: async (_org: string, fn: (tx: unknown) => unknown) => fn(async () => []),
}));
vi.mock("@/lib/entitlements", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/entitlements")>()),
  hasFeature: async () => false,
  orgPlanKey: async () => h.planKey,
  overrideRow: async () => {
    if (h.overrideFails) throw new Error("the override read failed");
    return h.override;
  },
  getLimit: async (...args: unknown[]) => {
    h.limitCalls.push(args);
    if (h.capFails) throw new Error("the entitlement read failed");
    return h.cap;
  },
}));
vi.mock("@/components/v2/division-builder", () => ({
  DivisionBuilder: (props: { entrantCap?: { cap: number | null; community: boolean; proFigure: number | null }; onlinePackage?: { planCap: number | null } }) => {
    h.builderRendered++;
    h.seen.push({ entrantCap: props.entrantCap, onlinePackage: props.onlinePackage });
    return null;
  },
}));

import { ENTRANT_CAP_KEY } from "@/server/usecases/entrant-plan-cap";
import Page from "../d/new/page";

const params = Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" });
const COMP_URL = "/o/riverside/c/summer-league";

async function run(): Promise<string> {
  try {
    const el = await Page({ params });
    // Render the returned tree once so a DivisionBuilder child is actually reached.
    const { renderToStaticMarkup } = await import("react-dom/server");
    renderToStaticMarkup(el);
    return "RENDERED";
  } catch (e) {
    return (e as Error).message;
  }
}

beforeEach(() => {
  h.status = "live";
  h.canEdit = true;
  h.builderRendered = 0;
  h.cap = null;
  h.capFails = false;
  h.limitCalls = [];
  h.planKey = "community";
  h.online = false;
  h.communityFigure = 30;
  h.proFigure = 90;
  h.matrixFails = false;
  h.override = null;
  h.overrideFails = false;
  h.matrixReads = 0;
  h.errors = [];
  h.seen = [];
});

describe("/d/new refuses an ended competition up front", () => {
  it.each(["completed", "archived"])("%s: redirects to the competition page and never renders the wizard", async (status) => {
    h.status = status;
    expect(await run()).toBe(`REDIRECT:${COMP_URL}`);
    expect(h.builderRendered).toBe(0);
  });

  it.each(["draft", "published", "live"])("%s: the wizard renders (the positive pair)", async (status) => {
    h.status = status;
    expect(await run()).toBe("RENDERED");
    expect(h.builderRendered).toBe(1);
  });

  it("a view-only member is still redirected, whatever the status", async () => {
    h.canEdit = false;
    expect(await run()).toBe(`REDIRECT:${COMP_URL}`);
    expect(h.builderRendered).toBe(0);
  });
});

// Plan limits PR 2, B3: the page asks the limit lookup for this competition's per-division entrant limit (a competition's Event Pass and a
// staff override are resolved there, by competition id) and hands the answer to the builder - NULL (no plan limit) included - with whether
// it is Community's own figure. A builder that is never told the limit cannot state it, so the page is the seam to prove. The figures
// here are stand-ins the page must pass through: the catalogue's own rows are read by the DB-backed suites and the smoke.
describe("/d/new tells the builder the entrant limit this competition has", () => {
  it.each([{ cap: 7 }, { cap: null }])("limit $cap: asked by competition for the entrant-limit key, handed to the builder as it came", async ({ cap }) => {
    h.cap = cap;
    expect(await run()).toBe("RENDERED");
    expect(h.limitCalls.filter((c) => c[1] === ENTRANT_CAP_KEY), "one lookup of the entrant limit").toEqual([["org-1", ENTRANT_CAP_KEY, "comp-1"]]);
    expect(h.seen, "the builder rendered once").toHaveLength(1);
    expect(h.seen[0]!.entrantCap?.cap, "handed over unchanged").toBe(cap);
  });

  it("a limit that is not looked up is not the same as no limit: the answer is the lookup's, never defaulted", async () => {
    h.cap = 7;
    await run();
    h.cap = null;
    h.seen = [];
    await run();
    expect(h.seen[0]!.entrantCap, "null stays null (not undefined, not the earlier 7)").toEqual({ cap: null, community: false, proFigure: null });
  });

  it("a Community organisation whose limit IS Community's figure is shown Community's name", async () => {
    h.cap = h.communityFigure;
    await run();
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: true, proFigure: h.proFigure });
  });

  it("a catalogue that does not state Pro's row names neither plan: Community's figure alone is not enough to say what Pro raises it to", async () => {
    h.cap = h.communityFigure;
    h.proFigure = null;
    await run();
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: false, proFigure: null });
    // The pair: with Pro's row stated the same limit is Community's.
    h.proFigure = 90;
    h.seen = [];
    await run();
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: true, proFigure: 90 });
  });

  it("a Community organisation with a different limit (a staff limit, a size pack, a retired pass) is not: the figure stands, no plan named", async () => {
    let checked = 0;
    for (const other of [h.communityFigure! - 1, h.communityFigure! + 1, h.communityFigure! * 16]) {
      h.cap = other;
      h.seen = [];
      await run();
      expect(h.seen[0]!.entrantCap, `limit ${other}`).toEqual({ cap: other, community: false, proFigure: h.proFigure });
      checked++;
    }
    expect(checked, "anti-vacuity: three other figures").toBe(3);
  });

  it("a Community organisation whose staff limit EQUALS Community's figure is not shown Community's name: the figure is the same, the owner is not", async () => {
    h.cap = h.communityFigure;
    h.override = { bool_value: null, int_value: h.communityFigure };
    await run();
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: false, proFigure: h.proFigure });
    // The pair, with the same page and figures: no staff limit names Community (the test above).
    h.override = null;
    h.seen = [];
    await run();
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: true, proFigure: h.proFigure });
  });

  it("the staff-limit read fails: the limit is still stated, with no plan's name (a plan that cannot be confirmed is never named)", async () => {
    h.cap = h.communityFigure;
    h.overrideFails = true;
    expect(await run()).toBe("RENDERED");
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: false, proFigure: null });
    expect(h.errors.length, "the miss is logged").toBeGreaterThan(0);
  });

  it("an organisation not on Community is never shown Community's name, whatever its limit", async () => {
    h.cap = h.communityFigure;
    h.planKey = "pro";
    await run();
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: false, proFigure: h.proFigure });
  });

  it("the catalogue cannot be read: the limit is still stated, with no plan's name", async () => {
    h.cap = h.communityFigure;
    h.matrixFails = true;
    expect(await run()).toBe("RENDERED");
    expect(h.seen[0]!.entrantCap).toEqual({ cap: h.communityFigure, community: false, proFigure: null });
    expect(h.errors.length, "the miss is logged").toBeGreaterThan(0);
  });

  it("the catalogue is read for a limit that is a figure, once, and not at all for no limit (there is no plan to name)", async () => {
    h.cap = h.communityFigure;
    await run();
    expect(h.matrixReads, "a figure: the catalogue is asked once").toBe(1);
    h.cap = null;
    h.matrixReads = 0;
    h.matrixFails = true; // were it asked, it would fail and log
    h.errors = [];
    h.seen = [];
    expect(await run()).toBe("RENDERED");
    expect(h.matrixReads, "no limit: the catalogue is not asked").toBe(0);
    expect(h.errors, "and nothing is logged for a read that was never made").toEqual([]);
    expect(h.seen[0]!.entrantCap).toEqual({ cap: null, community: false, proFigure: null });
  });

  it("the log lines say what could not be read, in neutral words (they are read by operators, not by the card)", async () => {
    h.cap = h.communityFigure;
    h.matrixFails = true;
    await run();
    h.capFails = true;
    h.matrixFails = false;
    await run();
    const texts = h.errors.map((e) => String(e[1]));
    expect(texts, "anti-vacuity: both reads logged").toHaveLength(2);
    for (const text of texts) expect(text, text).not.toMatch(/\bcard\b|\bmaximum\b/);
  });
});

// B3 fix round (review I2): the entitlement read is a courtesy to the builder, never a reason to lose the page.
describe("/d/new survives a failed entrant-limit read", () => {
  it("the lookup rejects: the page renders, the builder is told nothing (so it states the format's maximum alone), and the failure is logged", async () => {
    h.capFails = true;
    expect(await run()).toBe("RENDERED");
    expect(h.builderRendered).toBe(1);
    expect(h.seen[0]!.entrantCap, "no limit is claimed that was not read").toBeUndefined();
    expect(h.errors.length, "the failure is logged").toBeGreaterThan(0);
  });

  it("the lookup rejects on an online chess organisation: the page renders and the size select is not drawn (no package facts), as for any failed package read", async () => {
    h.capFails = true;
    h.online = true;
    expect(await run()).toBe("RENDERED");
    expect(h.seen[0]!.entrantCap).toBeUndefined();
    expect(h.seen[0]!.onlinePackage, "no package facts without the limit").toBeUndefined();
  });
});

// B3 fix round (review M2): an online chess organisation used to read the limit twice with the same arguments.
describe("/d/new reads the entrant limit once", () => {
  it("an online chess organisation: one read, and the package facts carry the same answer the line was drawn from", async () => {
    h.online = true;
    h.cap = 11;
    expect(await run()).toBe("RENDERED");
    expect(h.limitCalls.filter((c) => c[1] === ENTRANT_CAP_KEY), "one lookup, shared").toHaveLength(1);
    expect(h.seen[0]!.entrantCap?.cap).toBe(11);
    expect(h.seen[0]!.onlinePackage?.planCap, "the package facts read the same answer").toBe(11);
  });

  it("an organisation that does not play online chess: one read too, and no package facts", async () => {
    h.cap = 11;
    await run();
    expect(h.limitCalls.filter((c) => c[1] === ENTRANT_CAP_KEY)).toHaveLength(1);
    expect(h.seen[0]!.onlinePackage).toBeUndefined();
  });
});
