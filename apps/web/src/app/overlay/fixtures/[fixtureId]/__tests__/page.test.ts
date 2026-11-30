// Task 5d — closing the delay-compensation seam (AGENTS.md failure class 1,
// recurred 6x before this task; ledger 2026-09-09 owner override of Task 1's
// "leave delayMs to R2"). Before this task `type Query = { style?: string;
// lang?: string }` — no caller could ever set a delay at all.
//
// This proves the REAL page — `OverlayPage`, unmocked — resolves `?delay=`
// via `resolveDelayMs` and threads it into the REAL `<OverlayStage>` element
// it returns, i.e. the producer half of the seam. `overlay-stage-delay.test.tsx`
// (components/overlay/__tests__) proves the consumer half: that same prop
// reaching `presentationNowOffsetMs` and the rendered clock. Together they
// prove the seam end to end without either test calling a hook with a
// hand-written prop.
//
// Same mocking shape as the sibling public fixture page's own page.test.ts
// (`(public)/live/.../fixtures/[fixtureId]/__tests__/page.test.ts`):
// server-only data reads are mocked, everything pure (`resolveTheme`,
// `getDictionary`, `overlayStartLabel`) stays real.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_KEY_PARAM } from "@/lib/realtime-purpose";
import { designFor } from "@/components/overlay/designs";

const publicFixtureSlugs = vi.fn();
const getPublicFixture = vi.fn();
vi.mock("@/server/public-site/data", () => ({
  publicFixtureSlugs: (...a: unknown[]) => publicFixtureSlugs(...a),
  getPublicFixture: (...a: unknown[]) => getPublicFixture(...a),
}));

const hasFeature = vi.fn();
vi.mock("@/lib/entitlements", () => ({
  hasFeature: (...a: unknown[]) => hasFeature(...a),
}));

const loadOverlayLiveData = vi.fn();
vi.mock("@/server/overlay/load", () => ({
  loadOverlayLiveData: (...a: unknown[]) => loadOverlayLiveData(...a),
}));

const side = (id: string, name: string, short: string) => ({
  entrantId: id,
  name,
  short,
  colour: null,
  badgeUrl: null,
});

const baseFixtureData = () => ({
  org: { id: "o1", default_locale: "en" },
  competition: { id: "c1", name: "Southend Premier League 2026" },
  division: { sport_key: "football", name: "Open Division" },
  fixture: { id: "f1", home_entrant_id: "home", away_entrant_id: "away", scheduled_at: null },
  entrantNames: { home: "Home XI", away: "Away XI" },
  realtime: false,
  venueTz: "UTC",
  // stages.name — the slate pill's third segment. Distinct from division.name
  // on purpose so a regression that reverts to the division label fails here.
  stageName: "League",
  matchCentre: {
    header: {
      sides: [side("home", "Home XI", "HOM"), side("away", "Away XI", "AWY")],
    },
    cricket: null,
  },
});

const baseInitial: OverlayLiveData = {
  status: "in_play",
  summary: null,
  outcome: null,
  lastSeq: 1,
  venueTz: "UTC",
};

/** Drives the REAL `OverlayPage` default export with a given raw `?delay=`
 *  value (or `undefined` for the param being absent entirely) and returns
 *  the `<OverlayStage>` element it produces — the page's own top-level
 *  return, so `.props` is exactly what a real request would hand the stage. */
async function renderPage(delay: string | undefined): Promise<ReactElement> {
  publicFixtureSlugs.mockResolvedValue({ orgSlug: "test-org", compSlug: "test-comp", divSlug: "open" });
  getPublicFixture.mockResolvedValue(baseFixtureData());
  hasFeature.mockResolvedValue(true);
  loadOverlayLiveData.mockResolvedValue(baseInitial);
  const { default: OverlayPage } = await import("../page");
  const query = delay === undefined ? {} : { delay };
  return OverlayPage({
    params: Promise.resolve({ fixtureId: "f1" }),
    searchParams: Promise.resolve(query),
  }) as unknown as ReactElement;
}

function delayMsPropOf(el: ReactElement): unknown {
  return (el.props as { delayMs?: unknown }).delayMs;
}

function slateMetaPropOf(el: ReactElement): { competition?: string; stage?: string } | null | undefined {
  return (el.props as { slateMeta?: { competition?: string; stage?: string } | null }).slateMeta;
}

describe("OverlayPage — ?delay= resolves server-side and reaches <OverlayStage>'s delayMs prop (Task 5d)", () => {
  it("absent ?delay= resolves to 0 — the pre-Task-5d behaviour, unchanged", async () => {
    const el = await renderPage(undefined);
    expect(delayMsPropOf(el)).toBe(0);
  });

  it("a valid ?delay=5000 reaches the prop as 5000 — the seam is no longer inert", async () => {
    const el = await renderPage("5000");
    expect(delayMsPropOf(el)).toBe(5000);
  });

  it("junk ?delay=banana falls back to 0 and the page still renders (never throws, never 404s)", async () => {
    const el = await renderPage("banana");
    expect(delayMsPropOf(el)).toBe(0);
  });

  it("an absurd ?delay=99999999 falls back to 0, not the raw out-of-range value", async () => {
    const el = await renderPage("99999999");
    expect(delayMsPropOf(el)).toBe(0);
  });
});

describe("OverlayPage — slateMeta uses stages.name, not division.name", () => {
  it("threads competition.name + stageName onto slateMeta.stage", async () => {
    const el = await renderPage(undefined);
    expect(slateMetaPropOf(el)).toEqual({
      competition: "Southend Premier League 2026",
      stage: "League",
    });
  });

  it("omits stage when stageName is null — never falls back to division.name", async () => {
    publicFixtureSlugs.mockResolvedValue({ orgSlug: "test-org", compSlug: "test-comp", divSlug: "open" });
    getPublicFixture.mockResolvedValue({ ...baseFixtureData(), stageName: null });
    hasFeature.mockResolvedValue(true);
    loadOverlayLiveData.mockResolvedValue(baseInitial);
    const { default: OverlayPage } = await import("../page");
    const el = (await OverlayPage({
      params: Promise.resolve({ fixtureId: "f1" }),
      searchParams: Promise.resolve({}),
    })) as unknown as ReactElement;
    expect(slateMetaPropOf(el)).toEqual({
      competition: "Southend Premier League 2026",
    });
    expect(slateMetaPropOf(el)?.stage).toBeUndefined();
  });
});

// RT (lane-close fix, ruled 2026-09-29): the OBS URL the panel copies carries a signed `?key=`. The page hands the stage
// that key as a prop, so without this the key would stop at the page. Read under the route's own parameter name. Since
// the per-sport overlay T2 the purpose is no prop: every overlay host mints under the overlay purpose
// (`mintOverlayToken`), so the page passes the key alone.
describe("OverlayPage — the OBS URL's signed key reaches <OverlayStage> (RT)", () => {
  async function renderWith(query: Record<string, string | string[]>): Promise<ReactElement> {
    publicFixtureSlugs.mockResolvedValue({ orgSlug: "test-org", compSlug: "test-comp", divSlug: "open" });
    getPublicFixture.mockResolvedValue(baseFixtureData());
    hasFeature.mockResolvedValue(true);
    loadOverlayLiveData.mockResolvedValue(baseInitial);
    const { default: OverlayPage } = await import("../page");
    return (await OverlayPage({
      params: Promise.resolve({ fixtureId: "f1" }),
      searchParams: Promise.resolve(query),
    })) as unknown as ReactElement;
  }
  const rtProps = (el: ReactElement) => {
    const p = el.props as { realtimePurpose?: unknown; overlayKey?: unknown; realtime?: unknown };
    return { realtimePurpose: p.realtimePurpose, overlayKey: p.overlayKey, realtime: p.realtime };
  };

  it("a key in the URL → the stage gets it (and no purpose prop); `realtime` stays the org's own", async () => {
    const el = await renderWith({ style: "bug", [OVERLAY_KEY_PARAM]: "KEY_abc-123" });
    expect(rtProps(el)).toEqual({ realtimePurpose: undefined, overlayKey: "KEY_abc-123", realtime: false });
    expect("realtimePurpose" in (el.props as object), "the purpose is the mint's, never a prop").toBe(false);
  });

  it("no key, an empty key or a REPEATED key → no key prop: the stage mints keyless", async () => {
    const cases: [string, Record<string, string | string[]>][] = [
      ["absent", {}],
      ["empty", { [OVERLAY_KEY_PARAM]: "" }],
      ["repeated", { [OVERLAY_KEY_PARAM]: ["a", "b"] }],
    ];
    let checked = 0;
    for (const [name, query] of cases) {
      const el = await renderWith(query);
      expect("realtimePurpose" in (el.props as object), `${name}: no purpose prop`).toBe(false);
      expect("overlayKey" in (el.props as object), `${name}: no key prop`).toBe(false);
      checked++;
    }
    expect(checked).toBe(cases.length);
  });
});

// R2007 decision 2 (spec 2026-10-15 §4.4) read `?template=` first and `?style=` as its alias. Per-sport overlay T1 retires
// both: the OBS page's root names the sport's DESIGN whatever the URL carries — an old URL with either, a retired or an
// unknown id included. The element is RENDERED, so the assertion reads what the OBS page actually carries, anchored on
// `="` (an omitted prop serialises as "$undefined", AGENTS.md).
describe("OverlayPage — the root names the sport's design, whatever ?template= or ?style= says (T1, was R2007)", () => {
  async function rootOf(sportKey: string, query: Record<string, string>): Promise<string> {
    publicFixtureSlugs.mockResolvedValue({ orgSlug: "test-org", compSlug: "test-comp", divSlug: "open" });
    const data = baseFixtureData();
    getPublicFixture.mockResolvedValue({ ...data, division: { ...data.division, sport_key: sportKey } });
    hasFeature.mockResolvedValue(true);
    loadOverlayLiveData.mockResolvedValue(baseInitial);
    const { default: OverlayPage } = await import("../page");
    const el = (await OverlayPage({
      params: Promise.resolve({ fixtureId: "f1" }),
      searchParams: Promise.resolve(query),
    })) as unknown as ReactElement;
    const html = renderToStaticMarkup(el);
    const root = /<div data-testid="ovl-root"[^>]*>/.exec(html)?.[0];
    if (root === undefined) throw new Error(`no ovl-root in:\n${html.slice(0, 400)}`);
    return root;
  }

  const QUERIES: Record<string, string>[] = [
    {},
    { template: "bug", style: "bar" },
    { style: "bar" },
    { template: "nope", style: "bar" },
    { template: "gone" },
  ];
  for (const sport of ["football", "cricket"]) {
    it(`${sport}: data-design="${designFor(sport).id}" and no data-style, for every knob (count reported)`, async () => {
      let checked = 0;
      for (const q of QUERIES) {
        const root = await rootOf(sport, q);
        expect(root, JSON.stringify(q)).toContain(`data-design="${designFor(sport).id}"`);
        expect(root, JSON.stringify(q)).not.toContain("data-style=");
        checked++;
      }
      expect(checked).toBe(QUERIES.length);
    });
  }
});

// T1 (per-sport overlay plan, Batch 1): one design per sport, so the URL's template knob is dead — `?template=` and
// `?style=` (an OBS URL written before T1 carries either) change NOTHING the page hands the stage. Deep-equal props,
// with and without, per sport and per knob value.
describe("OverlayPage — ?template=bar and ?style=bar change nothing (T1)", () => {
  async function propsFor(sportKey: string, query: Record<string, string>): Promise<Record<string, unknown>> {
    publicFixtureSlugs.mockResolvedValue({ orgSlug: "test-org", compSlug: "test-comp", divSlug: "open" });
    const data = baseFixtureData();
    getPublicFixture.mockResolvedValue({ ...data, division: { ...data.division, sport_key: sportKey } });
    hasFeature.mockResolvedValue(true);
    loadOverlayLiveData.mockResolvedValue(baseInitial);
    const { default: OverlayPage } = await import("../page");
    const el = (await OverlayPage({
      params: Promise.resolve({ fixtureId: "f1" }),
      searchParams: Promise.resolve(query),
    })) as unknown as ReactElement;
    return el.props as Record<string, unknown>;
  }

  const QUERIES: Record<string, string>[] = [{ template: "bar" }, { style: "bar" }, { template: "bug" }, { style: "bug" }, { template: "bar", style: "bug" }];
  for (const sport of ["football", "cricket"]) {
    it(`${sport}: every template/style knob yields the props of a URL with none`, async () => {
      const plain = await propsFor(sport, {});
      let checked = 0;
      for (const q of QUERIES) {
        expect(await propsFor(sport, q), JSON.stringify(q)).toEqual(plain);
        checked++;
      }
      expect(checked).toBe(QUERIES.length);
    });
  }
});
