// Hall TV court screens, plan Task 9: the Screens page's door. A screen's code is its address, so the page must not paint one for a reader
// who may not hold it: an owner or admin (`canEdit`, the people the link routes admit) gets the panel with the server's read model; a viewer
// gets the 404 every console page gives a stranger, and nothing is read for them. The page's gate is one line, and a green panel suite
// cannot see it (the panel never knows who is looking), so it is pinned here, with its positive pair.
// Sport: not applicable (the page lists courts, not sports).
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, walk } from "@/components/__tests__/_hook-harness";
import { ShowOnTvPanel } from "@/components/tv/organiser/show-on-tv-panel";
import en from "@/dictionaries/en/ui.json";
import { routes } from "@/lib/routes";
import { Visibility } from "@/server/api-v1/schemas/common";

const state = vi.hoisted(() => ({
  canEdit: true,
  list: vi.fn(),
  require: vi.fn(),
  competition: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  },
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/page-auth", () => ({ requireCompetitionPage: state.require }));
vi.mock("@/server/tv/screens", () => ({ listTvScreens: state.list }));
vi.mock("@/server/usecases/competitions", () => ({ getCompetition: state.competition }));

import ScreensPage from "../page";

const AUTH = { orgId: "o1", via: "session", userId: "u1", role: "owner" };
const COMP = { id: "c1c1c1c1-0000-4000-8000-000000000001", slug: "spring-open", name: "Spring Open" };
const COURT = "c0000001-0000-4000-8000-000000000001";
const LINK = { id: "a0000001-0000-4000-8000-000000000001", kind: "court" as const, code: "K7M2QX4P", courtId: COURT, scoringQr: true };
const DIVISION = "d0000001-0000-4000-8000-000000000001";
const SHOW = { id: "a0000002-0000-4000-8000-000000000002", kind: "slideshow" as const, code: "M3NP7QRS", courtId: null, scoringQr: false };
const LISTING = {
  courts: [{ courtId: COURT, courtName: "Court 3", venueName: "Harbour Vale SC", link: LINK }],
  wall: null,
  slideshow: { link: SHOW, divisionIds: [DIVISION] },
  divisions: [{ id: DIVISION, name: "Under 15" }],
};

beforeEach(() => {
  state.list.mockReset();
  state.list.mockResolvedValue(LISTING);
  state.require.mockReset();
  state.require.mockImplementation(async () => ({ auth: AUTH, canEdit: state.canEdit, competition: COMP }));
  state.competition.mockReset();
  state.competition.mockResolvedValue({ ...COMP, visibility: "public" });
});

const render = () => ScreensPage({ params: Promise.resolve({ orgSlug: "club", compSlug: "spring-open" }) });

describe("the Screens page", () => {
  it("an owner or admin gets the panel, seeded with the server's read model in wire form, and the schedule board as its way out", async () => {
    state.canEdit = true;
    const tree = (await render()) as ReactElement;
    const panels = walk(tree).filter((el) => el.type === ShowOnTvPanel);
    expect(panels, "one panel").toHaveLength(1);
    expect(propsOf(panels[0]!)).toMatchObject({
      competitionId: COMP.id,
      scheduleHref: routes.competitionSchedule("club", "spring-open"),
      competitionPrivate: false,
      initial: {
        courts: [{ court_id: COURT, court_name: "Court 3", venue_name: "Harbour Vale SC", link: { id: LINK.id, kind: "court", code: "K7M2QX4P", court_id: COURT, scoring_qr: true } }],
        wall: null,
        slideshow: { link: { id: SHOW.id, kind: "slideshow", code: "M3NP7QRS", court_id: null, scoring_qr: false }, division_ids: [DIVISION] },
        divisions: [{ id: DIVISION, name: "Under 15" }],
      },
    });
    expect(state.require).toHaveBeenCalledWith("club", "spring-open", { tail: "/screens" });
    expect(state.list).toHaveBeenCalledWith(AUTH, COMP.id);
    const heading = walk(tree).find((el) => el.type === "h1");
    expect(heading && String(propsOf(heading).children)).toBe(en["tvScreens.title"]);
    // A way back to the competition, named for it.
    const back = walk(tree).find((el) => propsOf(el).href === routes.competition("club", "spring-open"));
    expect(back, "a link back to the competition").toBeDefined();
  });

  it("a viewer gets the 404, and no link is read for them", async () => {
    state.canEdit = false;
    await expect(render()).rejects.toThrow("404");
    expect(state.list, "nothing was read").not.toHaveBeenCalled();
    expect(state.competition, "nor the competition's visibility").not.toHaveBeenCalled();
  });

  // The slideshow card warns "even if this competition is private" only for a competition that is. Which visibilities that is comes from
  // the ruling in `usecases/entitlement-freeze.ts` (2026-09-05): `unlisted` withholds discoverability and nothing else, the same page to
  // anyone holding the link, so it is not private here; only `private` is. Typed per visibility, and checked against the full enum so a
  // visibility added later fails here until someone says which side it is on.
  it("tells the panel the competition is private only when its visibility is private (public and unlisted are read by anyone with the address)", async () => {
    state.canEdit = true;
    const expected: Record<string, boolean> = { private: true, unlisted: false, public: false };
    expect(Object.keys(expected).sort(), "every visibility the API knows is classified here").toEqual([...Visibility.options].sort());
    let checked = 0;
    for (const visibility of Visibility.options) {
      state.competition.mockResolvedValue({ ...COMP, visibility });
      const tree = (await render()) as ReactElement;
      const panels = walk(tree).filter((el) => el.type === ShowOnTvPanel);
      expect(panels, `${visibility}: one panel`).toHaveLength(1);
      expect(propsOf(panels[0]!)["competitionPrivate"], visibility).toBe(expected[visibility]);
      checked++;
    }
    expect(checked, "anti-vacuity: every visibility was driven").toBe(3);
    expect(state.competition).toHaveBeenLastCalledWith(AUTH, COMP.id);
  });
});
