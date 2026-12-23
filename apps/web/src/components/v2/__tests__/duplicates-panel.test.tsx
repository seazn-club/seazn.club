import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { renderIsland, propsOf, textOf, type Props } from "@/components/__tests__/_hook-harness";
import { Modal } from "@/components/modal";
import {
  DuplicatesPanel,
  MergeConfirmDialog,
  MergeHistoryList,
  MergeOutcomeCard,
  mergeErrorText,
  ReverseConfirmDialog,
  type DupCandidate,
  type DupPerson,
} from "@/components/v2/duplicates-panel";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { msg as msgEn, type MessageKey } from "@/lib/messages";
import esUi from "@/dictionaries/es/ui.json";

// There is no router in a node test; the panel refreshes after every answer and leaves a merge's address with `replace`.
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const posted = vi.hoisted(() => ({ calls: [] as { url: string; method?: string; json: unknown }[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const real = (await importOriginal()) as Record<string, unknown>;
  return {
    ...real,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      posted.calls.push({ url, method: options?.method, json: options?.json });
      return { merge_id: "m-new", survivor: { id: "p1" }, revealed: [] };
    }),
  };
});

const person = (over: Partial<DupPerson> & { id: string; full_name: string }): DupPerson => ({
  dob: null,
  gender: null,
  consent: {},
  photo_path: null,
  user_id: null,
  ...over,
});

// The #403 case that must not be got wrong silently: the survivor is the more
// permissive record, so "the survivor's flags win" and "the stricter wins"
// disagree on public_name and agree on public_photo.
const SURVIVOR = person({
  id: "p1",
  full_name: "Ada Lovelace",
  dob: "1990-01-02",
  consent: { public_name: true, public_photo: true },
});
const ABSORBED = person({
  id: "p2",
  full_name: "Ada Lovelace",
  dob: "1990-01-02",
  consent: { public_name: false, public_photo: true },
});

const find = (tree: ReturnType<ReturnType<typeof renderIsland>["tree"]>, attr: string) =>
  tree.find((el) => propsOf(el)[attr] !== undefined);
const propsFor = (island: { tree: () => ReturnType<ReturnType<typeof renderIsland>["tree"]> }, attr: string): Props => {
  const el = find(island.tree(), attr);
  if (!el) throw new Error(`no element carrying ${attr}`);
  return propsOf(el);
};
const check = (island: { tree: () => ReturnType<ReturnType<typeof renderIsland>["tree"]> }, attr: string) => {
  (propsFor(island, attr).onChange as (e: unknown) => void)({ target: { checked: true } });
};

const props = (canEdit: boolean, over: Partial<ComponentProps<typeof DuplicatesPanel>> = {}) => ({
  orgId: "org-1",
  orgSlug: "riverside",
  canEdit,
  candidates: [],
  total: 0,
  dismissed: [],
  merges: [],
  picking: null,
  behind: { list: "players" as const, state: {} },
  ...over,
});
const PAGE = "/o/riverside/directory/players/duplicates";
const KEPT_PAGE = "/o/riverside/directory/players/p1";

const dialogProps = (a: DupPerson, b: DupPerson) => ({
  a,
  b,
  onCancel: () => {},
  onMerged: () => {},
});

describe("DuplicatesPanel — the merge confirmation", () => {
  it("keeps the confirm control disabled until the organiser affirms", () => {
    const island = renderIsland(MergeConfirmDialog, dialogProps(SURVIVOR, ABSORBED));
    expect(propsFor(island, "data-merge-confirm").disabled).toBe(true);
    check(island, "data-affirm");
    expect(propsFor(island, "data-merge-confirm").disabled).toBe(false);
  });

  it("shows the RESOLVED consent, not the survivor's — the stricter value wins", () => {
    const html = renderToStaticMarkup(<MergeConfirmDialog {...dialogProps(SURVIVOR, ABSORBED)} />);
    // survivor true AND absorbed false -> off. "Survivor wins" would read "on".
    expect(html).toMatch(/data-consent-key="public_name"[^>]*data-resolved="off"/);
    // Both true -> on, so the assertion above cannot pass by turning everything off.
    expect(html).toMatch(/data-consent-key="public_photo"[^>]*data-resolved="on"/);
  });

  // `mergePersons` CARRIES `user_id` onto an unlinked survivor and releases it
  // from the tombstone in the same statement, so nothing is stranded — the note
  // says which record holds the link, not that it is about to be lost. It is
  // still said before the confirmation rather than after: the organiser is
  // folding away the record their player signs in to, and the surviving
  // record's own name and details are what that player sees afterwards.
  it("names the side that carries the account link, and the swap clears the note", () => {
    const linked = person({ ...ABSORBED, user_id: "u9" });
    const island = renderIsland(MergeConfirmDialog, dialogProps(SURVIVOR, linked));
    const noted = () => island.tree().some((el) => propsOf(el)["data-account-note"] !== undefined);
    expect(noted()).toBe(true);
    // Swapping puts the linked record on the surviving side, so it holds its own
    // link and there is nothing left to point out.
    (propsFor(island, "data-swap").onClick as () => void)();
    expect(noted()).toBe(false);
  });

  // Below `sm` the three-column diff stacks and the column headers go with it,
  // leaving two near-identical values with nothing to tell them apart.
  it("names the side of every value, so the stacked diff still reads", () => {
    const html = renderToStaticMarkup(<MergeConfirmDialog {...dialogProps(SURVIVOR, ABSORBED)} />);
    expect(html.match(/data-role="keep"/g) ?? []).toHaveLength(4);
    expect(html.match(/data-role="absorb"/g) ?? []).toHaveLength(4);
  });

  it("shows a date of birth only the merged-in record has on the kept side, not struck through", () => {
    const undated = person({ ...SURVIVOR, dob: null });
    const html = renderToStaticMarkup(<MergeConfirmDialog {...dialogProps(undated, ABSORBED)} />);
    expect(html.match(/2 Jan 1990/g) ?? []).toHaveLength(2);
    expect(html).not.toContain("line-through");
    // A value the merge does drop is still struck through.
    const dropped = renderToStaticMarkup(
      <MergeConfirmDialog {...dialogProps(undated, person({ ...ABSORBED, full_name: "Ada King" }))} />,
    );
    expect(dropped).toContain("line-through");
  });

  it("a date of birth that cannot be right is no date: the other is shown as kept, whichever record goes, and nothing is asked about it", () => {
    const mistyped = person({ ...SURVIVOR, dob: "0015-01-02" });
    const kept = renderToStaticMarkup(<MergeConfirmDialog {...dialogProps(mistyped, ABSORBED)} />);
    expect(kept.match(/2 Jan 1990/g) ?? []).toHaveLength(2);
    expect(kept).not.toContain("line-through");
    expect(kept).not.toContain("data-dob-differ");
    const goes = renderToStaticMarkup(<MergeConfirmDialog {...dialogProps(ABSORBED, mistyped)} />);
    expect(goes).toMatch(/line-through[^>]*>[^<]*(<[^>]*>)*2 Jan 15</);
    expect(goes).not.toContain("data-dob-differ");
  });

  it("sends the explicit confirmation, and the dob override only when the dates differ", async () => {
    posted.calls.length = 0;
    const same = renderIsland(MergeConfirmDialog, dialogProps(SURVIVOR, ABSORBED));
    check(same, "data-affirm");
    await (propsFor(same, "data-merge-confirm").onClick as () => Promise<void>)();
    expect(posted.calls[0]?.url).toBe("/api/v1/persons/p1/merge");
    expect(posted.calls[0]?.json).toEqual({ duplicate_id: "p2", confirmed: true });

    // A hand-picked pair whose dates disagree needs its OWN affirmation.
    const other = person({ ...ABSORBED, dob: "1991-07-07" });
    const differing = renderIsland(MergeConfirmDialog, dialogProps(SURVIVOR, other));
    check(differing, "data-affirm");
    expect(propsFor(differing, "data-merge-confirm").disabled).toBe(true);
    check(differing, "data-affirm-dob");
    expect(propsFor(differing, "data-merge-confirm").disabled).toBe(false);
    await (propsFor(differing, "data-merge-confirm").onClick as () => Promise<void>)();
    expect(posted.calls[1]?.json).toEqual({
      duplicate_id: "p2",
      confirmed: true,
      allow_dob_mismatch: true,
    });
    // Both dates are on screen so the organiser can see what they are overriding.
    const html = renderToStaticMarkup(<MergeConfirmDialog {...dialogProps(SURVIVOR, other)} />).replaceAll("<!-- -->", "");
    expect(html).toContain(">2 Jan 1990 · 7 Jul 1991<");
    expect(html.match(/7 Jul 1991/g), "in the warning, and side by side").toHaveLength(2);
  });
});

describe("DuplicatesPanel — after the merge", () => {
  const board = (over: Record<string, unknown>) => ({
    division_id: "d1",
    conflicts: [{ fixtureId: "f1", reason: "person_overlap" }],
    ...over,
  });

  it("renders a revealed conflict on a COMPLETED division instead of filtering it away", () => {
    const html = renderToStaticMarkup(
      <MergeOutcomeCard
        kept={SURVIVOR}
        href={KEPT_PAGE}
        boards={[
          board({ division_id: "d-done", name: "Autumn League", status: "completed" }),
          board({ division_id: "d-live", name: "Spring League", status: "active" }),
        ]}
        onUndo={() => {}}
        onClose={() => {}}
      />,
    );
    expect(html).toMatch(/data-board="d-done"[^>]*data-board-completed="true"/);
    expect(html).toMatch(/data-board="d-live"[^>]*data-board-completed="false"/);
    expect(html).toContain("Autumn League");
    expect(html).toContain("person overlap");
  });

  it("offers Undo for a live merge and not for one already reversed", () => {
    const html = renderToStaticMarkup(
      <MergeHistoryList
        entries={[
          { merge_id: "m-live", survivor_name: "Ada", absorbed_name: "A. Lovelace", reversed: false, when: "4 Feb 2026" },
          { merge_id: "m-gone", survivor_name: "Bea", absorbed_name: "B. Bee", reversed: true, when: "3 Feb 2026" },
        ]}
        onUndo={() => {}}
      />,
    );
    // The reversed merge stays in the log — it is the audit trail.
    expect(html).toMatch(/data-merge-entry="m-gone"/);
    expect(html).toMatch(/data-undo="m-live"/);
    expect(html).not.toMatch(/data-undo="m-gone"/);
  });
});

describe("DuplicatesPanel — the queue", () => {
  const candidate = (over: Partial<DupCandidate>): DupCandidate => ({
    a: SURVIVOR,
    b: ABSORBED,
    score: 4,
    evidence: [],
    ...over,
  });

  it("renders the evidence behind every candidate", () => {
    const html = renderToStaticMarkup(
      <DuplicatesPanel
        {...props(true)}
        total={2}
        candidates={[
          candidate({
            evidence: [
              { kind: "name", detail: "ada lovelace" },
              { kind: "dob", detail: "1990-01-02" },
              { kind: "shared_entrant", detail: "Riverside Reds" },
            ],
          }),
          candidate({
            a: person({ id: "p3", full_name: "Grace Hopper" }),
            b: person({ id: "p4", full_name: "Grace Hopper" }),
            score: 1,
            evidence: [{ kind: "name", detail: "grace hopper" }],
          }),
        ]}
      />,
    );
    for (const detail of ["ada lovelace", "Riverside Reds", "grace hopper"]) {
      expect(html).toContain(detail);
    }
    // In the signal itself: the records above it show the date too.
    expect(html.match(/data-evidence-kind="dob"[\s\S]*?<\/li>/)![0]).toMatch(/Same date of birth<.*>2 Jan 1990</);
    expect(html).toContain("Plays for the same team");
    // The second pair has name evidence only, so its other meters are empty.
    expect(html).toMatch(/data-evidence-kind="shared_entrant"[^>]*data-evidence-on="false"/);
  });

  it("reads as reassurance, not absence, when there is nothing to review", () => {
    const html = renderToStaticMarkup(<DuplicatesPanel {...props(true)} />);
    expect(html).toContain("No duplicates to review");
    expect(html).toMatch(/data-dupes-empty="true"/);
  });
});

describe("DuplicatesPanel — answering a pair", () => {
  const PAIR: DupCandidate = { a: SURVIVOR, b: ABSORBED, score: 1, evidence: [{ kind: "name", detail: "ada lovelace" }] };
  const press = (island: { tree: () => ReturnType<ReturnType<typeof renderIsland>["tree"]> }, attr: string) =>
    (propsFor(island, attr).onClick as () => unknown)();
  const modal = (island: { tree: () => ReturnType<ReturnType<typeof renderIsland>["tree"]> }) => island.tree().find((el) => el.type === Modal);
  const comparison = (island: { tree: () => ReturnType<ReturnType<typeof renderIsland>["tree"]> }) =>
    island.tree().find((el) => el.type === MergeConfirmDialog);
  beforeEach(() => {
    posted.calls.length = 0;
    for (const fn of Object.values(router)) fn.mockClear();
  });

  it("Not the same person tells the organisation's own address, says so, and offers it back", async () => {
    const island = renderIsland(DuplicatesPanel, props(true, { candidates: [PAIR], total: 1 }));
    await press(island, "data-not-same");
    const pair = { person_a: "p1", person_b: "p2" };
    const url = "/api/v1/orgs/org-1/persons/distinct-pairs";
    expect(posted.calls).toEqual([{ url, method: "POST", json: pair }]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    const said = island.tree().find((el) => propsOf(el)["data-testid"] === "not-same-done")!;
    expect(textOf(said)).toContain("Ada Lovelace and Ada Lovelace will not be suggested again.");
    await press(island, "data-restore");
    expect(posted.calls[1]).toEqual({ url, method: "DELETE", json: pair });
    expect(island.tree().some((el) => propsOf(el)["data-testid"] === "not-same-done"), "taken back, so the line goes").toBe(false);
  });

  it("a pair told apart before is listed with the day it was, and can be restored", async () => {
    const island = renderIsland(DuplicatesPanel, props(true, { dismissed: [{ a: SURVIVOR, b: ABSORBED, when: "4 Feb 2026" }] }));
    expect(island.text()).toContain("4 Feb 2026");
    await press(island, "data-restore");
    expect(posted.calls).toEqual([
      { url: "/api/v1/orgs/org-1/persons/distinct-pairs", method: "DELETE", json: { person_a: "p1", person_b: "p2" } },
    ]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("an answer that did not arrive is said, and the pair stays", async () => {
    vi.mocked(apiV1).mockImplementationOnce(async () => {
      throw new ApiV1Error("person not found", 404, "NOT_FOUND", {});
    });
    const island = renderIsland(DuplicatesPanel, props(true, { candidates: [PAIR], total: 1 }));
    await press(island, "data-not-same");
    expect(island.text()).toContain("person not found");
    expect(router.refresh).not.toHaveBeenCalled();
    expect(find(island.tree(), "data-candidate")).toBeDefined();
  });

  it("a gender reads as a word, in the queue and side by side", () => {
    const words: string[] = [];
    for (const [gender, word] of [["m", "Male"], ["f", "Female"], ["x", "Other"]] as const) {
      const a = { ...SURVIVOR, gender };
      expect(renderToStaticMarkup(<DuplicatesPanel {...props(true, { candidates: [{ ...PAIR, a }], total: 1 })} />)).toContain(`2 Jan 1990 · ${word}`);
      const html = renderToStaticMarkup(<MergeConfirmDialog {...dialogProps(a, ABSORBED)} />);
      expect(html).toContain(`</span>${word}</p>`);
      words.push(word);
    }
    expect(words).toHaveLength(3);
  });

  it("says when more pairs are waiting than are listed", () => {
    expect(renderIsland(DuplicatesPanel, props(true, { candidates: [PAIR], total: 61 })).text()).toContain("1 of 61 pairs are listed");
    expect(renderIsland(DuplicatesPanel, props(true, { candidates: [PAIR], total: 1 })).text()).not.toContain("pairs are listed");
  });

  it("after a merge it names who was kept, links to them, and Undo asks before it undoes", async () => {
    const island = renderIsland(DuplicatesPanel, props(true, { candidates: [PAIR], total: 1 }));
    press(island, "data-review");
    // Swapped in the comparison, so the second record is the one kept.
    const kept = { ...ABSORBED, full_name: "Ada King" };
    (propsOf(comparison(island)!).onMerged as (r: unknown, kept: DupPerson, gone: DupPerson) => void)({ merge_id: "m-1", survivor: { id: "p2" }, revealed: [] }, kept, SURVIVOR);
    expect(comparison(island), "the comparison is over").toBeUndefined();
    expect(router.refresh).toHaveBeenCalled();
    expect(router.replace, "nothing to leave: the address is the queue's own").not.toHaveBeenCalled();
    expect(propsOf(modal(island)!).title).toBe("Merged into Ada King");
    const card = propsOf(island.tree().find((el) => el.type === MergeOutcomeCard)!);
    expect(card.href).toBe("/o/riverside/directory/players/p2");
    (card.onUndo as () => void)();
    expect(modal(island), "one window at a time").toBeUndefined();
    const undo = propsOf(island.tree().find((el) => el.type === ReverseConfirmDialog)!);
    expect(undo.entry).toMatchObject({ merge_id: "m-1", survivor_name: "Ada King", absorbed_name: "Ada Lovelace" });
    (undo.onReversed as () => void)();
    expect(island.tree().some((el) => el.type === ReverseConfirmDialog || el.type === MergeOutcomeCard)).toBe(false);
  });

  it("an official's name leads to their own page, and so does the record that is kept of two of them", () => {
    const official = { ...ABSORBED, official_id: "o-2" };
    const pair = { ...PAIR, b: official };
    const html = renderToStaticMarkup(<DuplicatesPanel {...props(true, { candidates: [pair], total: 1 })} />);
    for (const href of ["/o/riverside/directory/players/p1", "/o/riverside/directory/officials/o-2"]) expect(html).toContain(`href="${href}"`);
    const island = renderIsland(DuplicatesPanel, props(true, { candidates: [pair], total: 1 }));
    press(island, "data-review");
    // The one without a page is kept, and takes over the other's.
    (propsOf(comparison(island)!).onMerged as (r: unknown, kept: DupPerson, gone: DupPerson) => void)({ merge_id: "m-1", survivor: { id: "p1" }, revealed: [] }, SURVIVOR, official);
    expect(propsOf(island.tree().find((el) => el.type === MergeOutcomeCard)!).href).toBe("/o/riverside/directory/officials/o-2");
  });

  it("the queue has the focus once a merge or an undo is over, whichever window was the last", () => {
    const merged = () => {
      const island = renderIsland(DuplicatesPanel, props(true, { candidates: [PAIR], total: 1 }));
      const focus = vi.fn();
      (propsOf(island.tree().find((el) => propsOf(el)["aria-label"] === "Possible duplicates")!).ref as { current: unknown }).current = { focus };
      press(island, "data-review");
      (propsOf(comparison(island)!).onMerged as (r: unknown, kept: DupPerson, gone: DupPerson) => void)({ merge_id: "m-1", survivor: { id: "p1" }, revealed: [] }, SURVIVOR, ABSORBED);
      const card = () => propsOf(island.tree().find((el) => el.type === MergeOutcomeCard)!);
      const undo = () => propsOf(island.tree().find((el) => el.type === ReverseConfirmDialog)!);
      return { focus, card, undo };
    };
    const left = merged();
    (left.card().onUndo as () => void)();
    (left.undo().onCancel as () => void)();
    expect(left.focus, "a window is still open").not.toHaveBeenCalled();
    (left.card().onClose as () => void)();
    expect(left.focus.mock.calls).toEqual([[{ preventScroll: true }]]);

    const undone = merged();
    (undone.card().onUndo as () => void)();
    (undone.undo().onReversed as () => void)();
    expect(undone.focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it("a viewer reads the pairs, the ones told apart and the merges, and can change none of them", () => {
    const all = { candidates: [PAIR], total: 1, dismissed: [{ a: SURVIVOR, b: ABSORBED, when: "4 Feb 2026" }], merges: [{ merge_id: "m-1", survivor_name: "Bea", absorbed_name: "B. Bee", when: "3 Feb 2026" }] };
    const html = (canEdit: boolean) => renderToStaticMarkup(<DuplicatesPanel {...props(canEdit, all)} />);
    for (const seen of ['data-candidate="p1:p2"', "4 Feb 2026", 'data-merge-entry="m-1"']) expect(html(false), seen).toContain(seen);
    expect(html(false)).not.toContain("<button");
    expect(html(true).match(/<button/g), "the pair: Review, Not the same person, Restore, Undo").toHaveLength(4);
  });
});

describe("DuplicatesPanel — one player picked, the other still to find", () => {
  const FOUND = person({ id: "p3", full_name: "A. Lovelace", dob: "1990-01-02", gender: "f" });
  const picking = (over: object = {}) => ({ title: "persons.page.merge" as const, kept: SURVIVOR, q: "a. l", found: [FOUND], total: 1, other: null, toldApart: null, keptHref: KEPT_PAGE, ...over });
  const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>/g)].map((m) => m[1]!.replaceAll("&amp;", "&"));
  beforeEach(() => {
    for (const fn of Object.values(router)) fn.mockClear();
  });

  it("names who is kept, holds the search, and opens the comparison at an address of its own", () => {
    const html = renderToStaticMarkup(<DuplicatesPanel {...props(true, { picking: picking() })} />);
    expect(html).toContain(">Ada Lovelace<");
    expect(html).toMatch(/<input[^>]*type="search"[^>]*name="q"[^>]*value="a\. l"/);
    expect(html).toContain("2 Jan 1990 · Female");
    expect(links(html)).toContain(`${PAGE}?keep=p1&with=p3&q=a.+l`);
    expect(links(html), "and the way to the whole queue").toContain(PAGE);
    expect(html).not.toContain("data-dupes-empty");
  });

  it("says when nobody else matches, and when more do than are listed", () => {
    const text = (over: object) => renderToStaticMarkup(<DuplicatesPanel {...props(true, { picking: picking(over) })} />);
    expect(text({ found: [], total: 0 })).toContain("Nobody else matches &quot;a. l&quot;.");
    expect(text({ total: 30 })).toContain("1 of 30 matches are listed.");
    expect(text({})).not.toContain("matches are listed");
  });

  it("the comparison keeps the player it came with; closing it goes back to the search, merging goes to the queue", () => {
    const island = renderIsland(DuplicatesPanel, props(true, { picking: picking({ other: FOUND }) }));
    const open = () => island.tree().find((el) => el.type === MergeConfirmDialog);
    expect([(propsOf(open()!).a as DupPerson).id, (propsOf(open()!).b as DupPerson).id]).toEqual(["p1", "p3"]);
    (propsOf(open()!).onCancel as () => void)();
    expect(open(), "without waiting for the server").toBeUndefined();
    expect(router.replace.mock.calls).toEqual([[`${PAGE}?keep=p1&q=a.+l`, { scroll: false }]]);

    island.rerender(props(true, { picking: picking() }));
    island.rerender(props(true, { picking: picking({ other: FOUND }) }));
    expect(open(), "picked again").toBeDefined();
    (propsOf(open()!).onMerged as (r: unknown, kept: DupPerson, gone: DupPerson) => void)({ merge_id: "m-1", survivor: { id: "p1" }, revealed: [] }, SURVIVOR, FOUND);
    expect(open()).toBeUndefined();
    expect(router.replace).toHaveBeenLastCalledWith(PAGE, { scroll: false });
    island.rerender(props(true));
    expect(island.tree().some((el) => el.type === MergeOutcomeCard), "what the merge did is still on screen there").toBe(true);
  });

  it("closing the comparison and merging keep the list the page was opened from in the address", () => {
    const behind = { list: "players" as const, state: { q: "ada", page: 2 } };
    const island = renderIsland(DuplicatesPanel, props(true, { behind, picking: picking({ other: FOUND }) }));
    const comparison = propsOf(island.tree().find((el) => el.type === MergeConfirmDialog)!);
    (comparison.onCancel as () => void)();
    (comparison.onMerged as (r: unknown, kept: DupPerson, gone: DupPerson) => void)({ merge_id: "m-1", survivor: { id: "p1" }, revealed: [] }, SURVIVOR, FOUND);
    expect(router.replace.mock.calls.map(([href]) => href)).toEqual([`${PAGE}?keep=p1&q=a.+l&list_q=ada&page=2`, `${PAGE}?list_q=ada&page=2`]);
  });
});

// Review n4 (a): `MERGE_ROSTER_CHANGED` used to reach the organiser as the
// server's raw English, in every locale, and said "merge" on an undo too.
describe("DuplicatesPanel — a merge or undo refused because the person's teams changed", () => {
  const RAW = "this person's teams changed while the merge ran — try again";
  const refused = () => new ApiV1Error(RAW, 409, "MERGE_ROSTER_CHANGED", {});
  const es = (key: MessageKey) => (esUi as Record<string, string>)[key]!;

  it("the merge dialog shows the dictionary text for the code, not the server's English", async () => {
    vi.mocked(apiV1).mockImplementationOnce(async () => {
      throw refused();
    });
    const island = renderIsland(MergeConfirmDialog, dialogProps(SURVIVOR, ABSORBED));
    check(island, "data-affirm");
    await (propsFor(island, "data-merge-confirm").onClick as () => Promise<void>)();
    const shown = island
      .tree()
      .filter((el) => propsOf(el).role === "status")
      .map((el) => propsOf(el).children);
    expect(shown).toEqual([msgEn("persons.dupes.rosterChanged.merge")]);
    expect(shown).not.toContain(RAW);
  });

  it("the undo dialog reports the undo's own text, and stays open with it", async () => {
    vi.mocked(apiV1).mockImplementationOnce(async () => {
      throw refused();
    });
    const reversed = vi.fn();
    const island = renderIsland(ReverseConfirmDialog, {
      entry: { merge_id: "m1", survivor_name: "Ada", absorbed_name: "Ada L" },
      onCancel: () => {},
      onReversed: reversed,
    });
    await (propsFor(island, "data-reverse-confirm").onClick as () => Promise<void>)();
    expect(textOf(island.tree().filter((el) => propsOf(el).role === "status"))).toBe(msgEn("persons.dupes.rosterChanged.unmerge"));
    expect(reversed).not.toHaveBeenCalled();
  });

  it("in Spanish, each action gets its own sentence; any other refusal keeps the server's message", () => {
    const merge = mergeErrorText(refused(), "merge", es);
    const unmerge = mergeErrorText(refused(), "unmerge", es);
    expect(merge).toBe(esUi["persons.dupes.rosterChanged.merge"]);
    expect(unmerge).toBe(esUi["persons.dupes.rosterChanged.unmerge"]);
    expect(merge).not.toBe(unmerge);
    expect(merge).not.toBe(msgEn("persons.dupes.rosterChanged.merge"));
    const other = new ApiV1Error("this merge has already been reversed", 409, "MERGE_ALREADY_REVERSED", {});
    expect(mergeErrorText(other, "unmerge", es)).toBe("this merge has already been reversed");
    expect(mergeErrorText(new Error(""), "merge", es)).toBe(esUi["persons.dupes.error"]);
  });
});
