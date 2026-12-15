// G5 T3 (items #60 #171 #216): the chrome around the entrants LIST, driven through the real EntrantsPanel with the hook harness.
//
//   #60  a count above the list: "5 entrants · room for 27 more". The room is the door's cap less the places held - the figures the
//        page already reads for the limit strip - so a division with no cap says no room, and nothing here invents a plan figure.
//   #171 the Add entrant form used to come first and fill the screen, so the list of who is already in sat below the fold. The list
//        (with its count) now comes FIRST in the page order, the form second (beside it from `lg`), and one banner row (a refusal,
//        the paywall) sits above both. Layout itself is CSS and is judged from screenshots; what a test can hold is the ORDER the
//        page is built in, because below `lg` that order IS the layout.
//   #216 two entrants that were confirmed "Add anyway" read the same in the table and in the confirm dialogs: each now carries its
//        place among its namesakes ("Gold Stars (2 of 2)"), and a withdrawn namesake is not counted.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { EntrantNameField, EntrantsPanel, EntrantTableRow } from "@/components/v2/entrants-panel";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
const confirms = vi.hoisted(() => ({ asked: [] as { title: string }[] }));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async (opts: { title: string }) => {
    confirms.asked.push({ title: opts.title });
    return false;
  }),
}));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const api = vi.hoisted(() => ({ personsLoaded: 0 }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string) => {
      if (url.startsWith("/api/v1/persons?")) {
        api.personsLoaded++;
        return { items: [], nextCursor: null };
      }
      // The disqualify dialog reads a preview first; "cannot be read" is a state it handles (ruling 260's general body).
      if (url.includes("withdrawal-preview")) throw new Error("no preview in this test");
      return [];
    }),
  };
});

const INDIVIDUAL: EffectiveEntrantModel = { kinds: ["individual"], defaultKind: "individual", squadNumbers: false, captain: false, maxTeamMembers: null };
const flush = () => new Promise((r) => setTimeout(r, 0));
const entrant = (id: string, display_name: string, status = "registered") => ({
  id, kind: "individual", team_id: null, display_name, seed: null, status, badge_url: null,
});

/** Five in the field (two of them "Gold Stars") and one withdrawn "Gold Stars" the table keeps. */
const ROWS = [
  entrant("e1", "Gold Stars"),
  entrant("e2", "Blue Jays"),
  entrant("e3", "Gold Stars"),
  entrant("e4", "Red Kites", "confirmed"),
  entrant("e5", "Green Owls"),
  entrant("e6", "Gold Stars", "withdrawn"),
];

async function mount(over: Record<string, unknown> = {}) {
  api.personsLoaded = 0;
  confirms.asked = [];
  const island = renderIsland(EntrantsPanel, {
    divisionId: "div-1",
    entrants: ROWS,
    canEdit: true,
    positionGroups: [],
    roles: [],
    eligibility: { category: null, age_min: null, age_max: null, eligibility_note: null },
    entrantModel: INDIVIDUAL,
    viewerPlan: "community" as const,
    divisionStatus: "setup",
    ...over,
  } as never);
  await vi.waitFor(() => expect(api.personsLoaded, "premise: Players was read").toBeGreaterThan(0));
  await flush();
  const byTestId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
  const rows = () => island.tree().filter((el) => el.type === EntrantTableRow);
  const indexOf = (match: (el: ReactElement) => boolean) => island.tree().findIndex(match);
  return { island, byTestId, rows, indexOf };
}

beforeEach(() => {
  confirms.asked = [];
});

describe("the count above the list (#60)", () => {
  it("says who is in and the room the door has left; a division without a cap says no room", async () => {
    const panel = await mount({ capFigures: { doorCap: 32, held: 5 } });
    expect(ROWS.filter((r) => r.status !== "withdrawn"), "premise: five are in the field, a sixth row is withdrawn").toHaveLength(5);
    expect(textOf([panel.byTestId("entrants-count")!])).toBe("5 entrants · room for 27 more");

    // After Start (or on Pro) the door has no cap to count down from: the count stands alone.
    const noCap = await mount({ capFigures: { doorCap: null, held: 5 } });
    expect(textOf([noCap.byTestId("entrants-count")!])).toBe("5 entrants");

    // The page read nothing (a failed read answers no figures) and a viewer never gets them: same, never an error.
    const unread = await mount({ capFigures: null, canEdit: false });
    expect(textOf([unread.byTestId("entrants-count")!])).toBe("5 entrants");

    // The empty division: zero, with the whole cap free - the line is there before the first add.
    const empty = await mount({ entrants: [], capFigures: { doorCap: 32, held: 0 } });
    expect(textOf([empty.byTestId("entrants-count")!])).toBe("0 entrants · room for 32 more");
  });
});

describe("the list comes first, the form second (#171)", () => {
  it("builds the page banner row, then the list with its count, then the Add card; a refusal lands in the banner row and is brought into view", async () => {
    const panel = await mount();
    const importControls = propsOf(panel.island.tree().find((el) => propsOf(el).importControls !== undefined)!).importControls as ReactElement;
    // A team file on an individual-only division is refused in the organiser's words before any write: a banner to find.
    await (propsOf(importControls).onImport as (rows: unknown[]) => Promise<void>)([{ name: "Ann", team: "Reds" }]);
    await flush();

    const error = panel.indexOf((el) => propsOf(el)["data-testid"] === "entrants-error");
    const count = panel.indexOf((el) => propsOf(el)["data-testid"] === "entrants-count");
    const table = panel.indexOf((el) => el.type === "table");
    const add = panel.indexOf((el) => propsOf(el).id === "add-entrant");
    for (const [name, at] of Object.entries({ error, count, table, add })) expect(at, `premise: ${name} is on the page`).toBeGreaterThanOrEqual(0);
    expect(error, "the refusal is above both columns").toBeLessThan(count);
    expect(count, "the count leads the list").toBeLessThan(table);
    expect(table, "the list is reachable without scrolling past the form").toBeLessThan(add);

    // The Add card is below the list on a phone, so the list offers the way down to it - and only where it exists.
    const jump = panel.byTestId("entrants-jump-add")!;
    expect(propsOf(jump).href).toBe("#add-entrant");
    const locked = await mount({ rosterLocked: true });
    expect(locked.byTestId("entrants-jump-add"), "no form, nothing to jump to").toBeUndefined();
    const viewer = await mount({ canEdit: false });
    expect(viewer.byTestId("entrants-jump-add"), "a viewer has no form").toBeUndefined();

    // The refusal sits above where the organiser acted, so it brings itself into view when it appears (a stable ref callback:
    // it fires when the banner mounts, not on every render while it stays).
    const scrolled = vi.fn();
    const ref = propsOf(panel.byTestId("entrants-error")!).ref as (el: unknown) => void;
    expect(typeof ref).toBe("function");
    ref({ scrollIntoView: scrolled });
    expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
  });
});

// Headless check at 1280, 768 and 320 (the G4 #273 class): the banner is scrolled into view (`block: "nearest"`), which parks its top edge at the
// viewport's top - UNDER the sticky site header, so it sat fully covered (1280, 768) or lost its first line (320). A scroll margin of the
// header's own height token plus clearance puts it below. The token is the app's (`--app-header-h`, globals.css), never a number typed here.
describe("the refusal banner, scrolled into view, lands below the sticky site header (#171)", () => {
  it("carries a scroll margin of the header's height token plus clearance, and that token and sticky header exist", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = (rel: string) => readFileSync(join(process.cwd(), "src", rel), "utf8");
    // The premise: a sticky header the scrolled element can slide under, and the token that sizes it.
    expect(src("components/nav.tsx"), "the site header is sticky at the top").toMatch(/<header className="[^"]*\bsticky top-0\b/);
    const token = /--app-header-h:\s*(\d+)px/.exec(src("app/globals.css"));
    expect(token, "globals.css defines --app-header-h in px").not.toBeNull();
    const headerPx = Number(token![1]);
    expect(headerPx, "the token is a real height").toBeGreaterThan(0);
    // The panel scrolls exactly ONE element into view (its refusal banner): a second one added later owes the same class.
    expect(src("components/v2/entrants-panel.tsx").match(/\.scrollIntoView\(/g)?.length, "scrollIntoView call sites in the panel").toBe(1);

    const panel = await mount();
    const importControls = propsOf(panel.island.tree().find((el) => propsOf(el).importControls !== undefined)!).importControls as ReactElement;
    await (propsOf(importControls).onImport as (rows: unknown[]) => Promise<void>)([{ name: "Ann", team: "Reds" }]);
    await flush();
    const banner = panel.byTestId("entrants-error");
    expect(banner, "the banner is up").toBeDefined();
    expect(typeof propsOf(banner!).ref, "and it is the element the panel scrolls into view").toBe("function");

    const margin = String(propsOf(banner!).className ?? "")
      .split(/\s+/u)
      .map((c) => /^scroll-mt-\[calc\(var\(--app-header-h\)\+([\d.]+)rem\)\]$/u.exec(c))
      .find((m) => m !== null);
    expect(margin, "a scroll margin of the header token plus clearance").toBeTruthy();
    const clearanceRem = Number(margin![1]);
    expect(clearanceRem, "clearance beyond the header itself").toBeGreaterThan(0);
    // The banner's top edge lands at header + clearance, so it is below the header's bottom (the token) at any root font size.
    expect(headerPx + clearanceRem * 16, "below the header").toBeGreaterThan(headerPx);
  });
});

describe("two entrants of one name are told apart (#216)", () => {
  it("each namesake still in the field carries its place; the withdrawn one and the others carry none", async () => {
    const panel = await mount();
    const byId = Object.fromEntries(panel.rows().map((r) => [(propsOf(r).entrant as { id: string }).id, propsOf(r).ordinal]));
    expect(Object.keys(byId), "premise: all six rows are drawn").toHaveLength(6);
    expect(byId.e1).toEqual({ n: 1, total: 2 });
    expect(byId.e3).toEqual({ n: 2, total: 2 });
    for (const id of ["e2", "e4", "e5", "e6"]) expect(byId[id], `${id} has no namesake in the field`).toBeFalsy();
  });

  it("the row prints it, the Delete and Disqualify dialogs name the same entrant, and the Name field still edits the real name", async () => {
    const panel = await mount();
    const second = panel.rows().find((r) => (propsOf(r).entrant as { id: string }).id === "e3")!;

    // The consumer end: the row itself, rendered from the props the panel gave it.
    const row = renderIsland(EntrantTableRow as never, propsOf(second) as never);
    expect(row.text()).toContain("Gold Stars (2 of 2)");
    const seed = row.tree().find((el) => propsOf(el)["data-testid"] === "entrant-row-seed")!;
    expect(propsOf(seed)["aria-label"]).toBe("Seed for Gold Stars (2 of 2)");
    // Opening the row shows the Name field with the name as it is stored: an ordinal must never be saved into a name.
    (propsOf(row.tree().find((el) => propsOf(el)["data-testid"] === "entrant-row-disclosure")!).onClick as () => void)();
    const field = row.tree().find((el) => el.type === EntrantNameField);
    expect(field, "premise: opening the row shows its Name field").toBeDefined();
    expect(propsOf(field!).name, "the Name field is handed the stored name").toBe("Gold Stars");

    await (propsOf(second).onDelete as () => Promise<void>)();
    await (propsOf(second).onDisqualify as () => Promise<void>)();
    expect(confirms.asked.map((c) => c.title)).toEqual(["Delete Gold Stars (2 of 2)?", "Disqualify Gold Stars (2 of 2)?"]);

    // An entrant with a name of its own is named as it always was.
    const solo = panel.rows().find((r) => (propsOf(r).entrant as { id: string }).id === "e2")!;
    confirms.asked = [];
    await (propsOf(solo).onDelete as () => Promise<void>)();
    expect(confirms.asked.map((c) => c.title)).toEqual(["Delete Blue Jays?"]);
  });
});
