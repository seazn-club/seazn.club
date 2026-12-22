// Closing a venue's courts, or opening them at special times, and the dates to come. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/client-v1")>()), apiV1: vi.fn() }));

import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { DateTimeField } from "@/components/v2/shared/datetime-field";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import type { Court } from "@/lib/venue-list";
import type { CourtException } from "@/server/usecases/venues";
import { ClosuresTab, DatesRow } from "../closures-tab";
import { TimeChips } from "../time-chips";

const URL = "/api/v1/orgs/org-1/venues/v-1/dates";
const TODAY = "2026-12-23"; // A Wednesday.
const closed = (date: string): CourtException => ({ date, closed: true, open_min: null, close_min: null });
const court = (n: number, exceptions: CourtException[] = [], over: Partial<Court> = {}): Court => ({
  id: `c-${n}`, venue_id: "v-1", name: `Court ${n}`, sort: n, tags: [], archived_at: null, created_at: "2026-01-01T00:00:00Z", hours: [], exceptions, ...over,
});
const COURTS = [
  court(1, [closed("2026-12-20"), closed("2026-12-25"), closed("2026-12-31")]),
  court(2, [closed("2026-12-25"), { date: "2027-01-02", closed: false, open_min: 600, close_min: 840 }]),
  court(3, [], { archived_at: "2026-02-01T00:00:00Z" }),
];
const props = (over = {}) => ({ venueId: "v-1", courts: COURTS, orgId: "org-1", canEdit: true, today: TODAY, ...over });

const drive = (over = {}) => {
  const tab = renderIsland(ClosuresTab, props(over));
  const all = (test: (p: Record<string, unknown>) => boolean) => tab.tree().filter((e) => test(propsOf(e)));
  const pick = (value: string) => (propsOf(all((p) => p.type === "radio" && p.value === value)[0]!).onChange as () => void)();
  return {
    /** Everything on screen, its child components too. */
    said: () => renderToStaticMarkup(<>{tab.tree()[0]}</>).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/,/g, ""),
    tab,
    pick,
    tick: (id: string) => (propsOf(all((p) => p.type === "checkbox" && p.value === id)[0]!).onChange as () => void)(),
    ticked: () => all((p) => p.type === "checkbox" && p.checked === true).map((e) => propsOf(e).value),
    day: (n: number, value: string) => (propsOf(tab.tree().filter((e) => e.type === DateTimeField)[n]!).onChange as (v: string) => void)(value),
    submit: () => propsOf(all((p) => p["data-testid"] === "closures-submit")[0]!),
    press: (testId: string) => (propsOf(all((p) => p["data-testid"] === testId)[0]!).onClick as () => unknown)(),
    rows: () => tab.tree().filter((e) => e.type === DatesRow).map((e) => propsOf(e) as unknown as Parameters<typeof DatesRow>[0]),
  };
};
const send = async (form: ReturnType<typeof drive>) => {
  await (form.submit().onClick as () => Promise<void>)();
};
const sent = () => vi.mocked(apiV1).mock.calls.map(([url, init]) => [init?.method, url, init?.json]);
const CLOSED = { closed: true };

beforeEach(() => {
  vi.mocked(apiV1).mockReset().mockResolvedValue({ courts: [], strandedFixtureCount: 0, newlyStrandedFixtureCount: 0 });
});

describe("the form", () => {
  it("closes every active court today with nothing changed", async () => {
    const form = drive();
    expect(form.submit().children).toBe("Close 2 courts");
    await send(form);
    expect(sent()).toEqual([["PUT", URL, { court_ids: ["c-1", "c-2"], from: TODAY, to: TODAY, rule: CLOSED }]]);
    expect(form.said()).toContain("Closed: Wed 23 Dec.");
  });

  it("tomorrow, this weekend and a range are the organisation's days", async () => {
    const form = drive();
    const table: [string, string, string][] = [
      ["tomorrow", "2026-12-24", "2026-12-24"],
      ["weekend", "2026-12-26", "2026-12-27"],
    ];
    for (const [when, from, to] of table) {
      form.pick(when);
      await send(form);
      expect(sent().at(-1)![2], when).toMatchObject({ from, to });
    }
    expect(table).toHaveLength(2);
    form.pick("range");
    form.day(0, "2026-12-30");
    form.day(1, "2027-01-02");
    await send(form);
    expect(sent().at(-1)![2]).toMatchObject({ from: "2026-12-30", to: "2027-01-02" });
  });

  it("will not send a range that runs backwards or is too long, or a form with no court", () => {
    const form = drive();
    form.pick("range");
    form.day(0, "2026-12-30");
    form.day(1, "2026-12-29");
    expect(form.submit().disabled).toBe(true);
    expect(form.said()).toContain("The last day has to be the same as the first or later.");
    form.day(1, "2028-01-01");
    expect(form.submit().disabled).toBe(true);
    expect(form.said()).toContain("Choose 366 days or fewer.");
    form.pick("today");
    expect(form.submit().disabled).toBe(false);
    form.tick("all");
    expect(form.ticked()).toEqual([]);
    expect(form.submit().disabled).toBe(true);
  });

  it("starts with every court ticked, or with the one the address names", () => {
    const form = drive();
    expect(form.ticked()).toEqual(["all", "c-1", "c-2"]);
    form.tick("c-1");
    expect(form.ticked()).toEqual(["c-2"]);
    form.tick("all");
    expect(form.ticked()).toEqual(["all", "c-1", "c-2"]);
    expect(drive({ opened: "c-2" }).ticked()).toEqual(["c-2"]);
    expect(drive({ opened: "c-3" }).ticked(), "an archived court").toEqual(["all", "c-1", "c-2"]);
  });

  it("a special opening is the same form with times", async () => {
    const form = drive();
    form.pick("special");
    const chips = () => propsOf(form.tab.tree().find((e) => e.type === TimeChips)!) as unknown as Parameters<typeof TimeChips>[0];
    chips().onChange([{ open_min: 600, close_min: 600 }]);
    expect(form.submit().disabled).toBe(true);
    chips().onChange([{ open_min: 600, close_min: 840 }]);
    expect(form.submit().children).toBe("Set times for 2 courts");
    await send(form);
    expect(sent()[0]![2]).toMatchObject({ rule: { closed: false, open_min: 600, close_min: 840 } });
  });

  it("one court goes back to its usual hours on the chosen days, and the others stay closed", async () => {
    const form = drive();
    form.pick("range");
    form.day(0, "2026-12-25");
    form.day(1, "2026-12-26");
    form.tick("c-1");
    form.pick("usual");
    expect(form.said()).toContain("Removes any closure or special times on these days.");
    expect(form.submit().children).toBe("Set usual hours for 1 court");
    await send(form);
    expect(sent()).toEqual([["DELETE", URL, { court_ids: ["c-2"], from: "2026-12-25", to: "2026-12-26" }]]);
    expect(form.said()).toContain("Back to usual hours: Fri 25 Dec – Sat 26 Dec.");
  });

  it("names the special openings it would replace, and asks first", async () => {
    vi.mocked(apiV1).mockRejectedValueOnce(new ApiV1Error("exists", 409, "SPECIAL_OPENING_EXISTS", { dates: ["2026-12-25", "2026-12-26"] }));
    const form = drive();
    await send(form);
    const said = form.said();
    expect(said).toContain("Special opening times are already set on Fri 25 Dec – Sat 26 Dec. Saving replaces them.");
    expect(said).not.toContain("Closed: ");
    await form.press("closures-replace");
    expect(sent()[1]![2]).toEqual({ court_ids: ["c-1", "c-2"], from: TODAY, to: TODAY, rule: CLOSED, replace: true });
    expect(form.said()).not.toContain("Saving replaces them.");
  });

  it("drops the question when it is declined, or when the form changes", async () => {
    for (const answer of ["closures-keep", "change"]) {
      vi.mocked(apiV1).mockRejectedValueOnce(new ApiV1Error("exists", 409, "SPECIAL_OPENING_EXISTS", { dates: ["2026-12-25"] }));
      const form = drive();
      await send(form);
      if (answer === "change") form.pick("tomorrow");
      else await form.press(answer);
      expect(form.said(), answer).not.toContain("Saving replaces them.");
      expect(form.submit().children, answer).toBe("Close 2 courts");
    }
    expect(apiV1).toHaveBeenCalledTimes(2);
  });

  it("says how many matches the closure leaves outside the hours", async () => {
    vi.mocked(apiV1).mockResolvedValue({ courts: [], strandedFixtureCount: 4, newlyStrandedFixtureCount: 4 });
    const form = drive();
    await send(form);
    expect(form.said()).toContain("4 matches on the courts you saved now fall outside the hours.");
    expect(form.said()).not.toContain("In all");
  });
});

describe("the dates to come", () => {
  it("are grouped into this week and later, with the past behind a switch", () => {
    const form = drive();
    expect(form.rows().map((r) => [r.dates.from, r.dates.to, r.dates.courtIds])).toEqual([
      ["2026-12-25", "2026-12-25", ["c-1", "c-2"]],
      ["2026-12-31", "2026-12-31", ["c-1"]],
      ["2027-01-02", "2027-01-02", ["c-2"]],
    ]);
    const html = renderToStaticMarkup(<ClosuresTab {...props()} />).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/,/g, "");
    expect(html).toMatch(/This week Fri 25 Dec All 2 courts closed all day Remove Later Thu 31 Dec Court 1 closed all day Remove Sat 2 Jan 2027 Court 2 open 10:00–14:00 only/);
    (propsOf(form.tab.tree().find((e) => e.type === ToggleSwitch)!).onChange as (v: boolean) => void)(true);
    expect(form.rows().map((r) => r.dates.from).at(-1)).toBe("2026-12-20");
  });

  it("Remove clears that entry's courts and days, and keeps the days gone by", async () => {
    const running = [court(1, [closed("2026-12-22"), closed("2026-12-23"), closed("2026-12-24")])];
    const form = drive({ courts: running });
    await form.rows()[0]!.onRemove!();
    expect(sent()).toEqual([["DELETE", URL, { court_ids: ["c-1"], from: TODAY, to: "2026-12-24" }]]);
  });

  it("a viewer sees the dates and no form", () => {
    const html = renderToStaticMarkup(<ClosuresTab {...props({ canEdit: false })} />);
    expect(html).not.toMatch(/<form|Remove|closures-submit/);
    expect(html).toContain("closed all day");
  });
});
