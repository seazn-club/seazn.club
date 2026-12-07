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
  limitCalls: [] as unknown[][],
  seen: [] as Array<{ entrantCap?: number | null }>,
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
vi.mock("@/server/usecases/external-play", () => ({ onlineChessOffered: async () => false }));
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
  orgPlanKey: async () => "community",
  getLimit: async (...args: unknown[]) => {
    h.limitCalls.push(args);
    return h.cap;
  },
}));
vi.mock("@/components/v2/division-builder", () => ({
  DivisionBuilder: (props: { entrantCap?: number | null }) => {
    h.builderRendered++;
    h.seen.push({ entrantCap: props.entrantCap });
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
  h.limitCalls = [];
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
// staff override are resolved there, by competition id) and hands the answer to the builder untouched - NULL (no plan limit) included. A
// builder that is never told the limit cannot state it, so the page is the seam to prove.
describe("/d/new tells the builder the entrant limit this competition has", () => {
  it.each([{ cap: 7 }, { cap: null }])("limit $cap: asked by competition for the entrant-limit key, handed to the builder as it came", async ({ cap }) => {
    h.cap = cap;
    expect(await run()).toBe("RENDERED");
    expect(h.limitCalls.filter((c) => c[1] === ENTRANT_CAP_KEY), "one lookup of the entrant limit").toEqual([["org-1", ENTRANT_CAP_KEY, "comp-1"]]);
    expect(h.seen, "the builder rendered once").toHaveLength(1);
    expect(h.seen[0]!.entrantCap, "handed over unchanged").toBe(cap);
  });

  it("a limit that is not looked up is not the same as no limit: the prop is the lookup's answer, never defaulted", async () => {
    h.cap = 7;
    await run();
    h.cap = null;
    h.seen = [];
    await run();
    expect(h.seen[0]!.entrantCap, "null stays null (not undefined, not the earlier 7)").toBeNull();
  });
});
