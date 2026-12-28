// The organiser's ladder panel (W7b T6), read as the organiser reads it, and pressed as they press it. The ladder is handed over as the server
// answers it; what each button writes is caught at `apiV1`. The layout, the sheet and the tabs' own look are the browser's: e2e/w7b-ladder.spec.ts
// and e2e/mobile/w7b-ladder.spec.ts. Sport: not applicable, a ladder's rungs are the same in all of them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const { apiV1, refresh, confirm } = vi.hoisted(() => ({
  apiV1: vi.fn<(url: string, options?: { method: string; json?: unknown }) => Promise<unknown>>(async () => ({})),
  refresh: vi.fn(),
  confirm: vi.fn<(options: { title: string; body?: unknown }) => Promise<boolean>>(async () => true),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => confirm }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1 }));

import type { ActionMenuItem } from "@/components/ui/action-menu";
import { UpgradeGate } from "@/components/upgrade-gate";
import publicWords from "@/dictionaries/en/public.json";
import { ApiV1Error } from "@/lib/client-v1";
import { messages } from "@/lib/messages";
import type { OrganiserLadder } from "@/server/usecases/ladder";
import type { LadderQueueItem } from "@/server/usecases/ladder-selfserve";
import { LadderConsole, LadderPanel, type LadderPanelProps } from "../ladder-panel";
import { ChallengeForm } from "../ladder/challenge-form";
import { DecisionQueue } from "../ladder/decision-queue";
import { MoveDialog } from "../ladder/move-dialog";
import { OpenChallenges } from "../ladder/open-challenges";
import { SettingsCard } from "../ladder/settings-card";
import { ladder, queueItem, words } from "./_ladder-fixture";

const PROPS = { stageId: "s1", queue: [] as LadderQueueItem[], matchHref: { f1: "/o/club/f/1", f2: "/o/club/f/2" }, publicWords, draws: true, tz: "Europe/London", canEdit: true, viewerPlan: "community", locale: "en" } as const;
const panel = (view: OrganiserLadder | null, over: Partial<LadderPanelProps> = {}) => renderToStaticMarkup(<LadderPanel {...PROPS} stageName="Club ladder" view={view} {...over} />);
const speech = { msg: (key: string, vars: Record<string, string | number> = {}) => (messages as Record<string, string>)[key]!.replace(/\{(\w+)\}/g, (_, v: string) => String(vars[v])), locale: "en", tz: "Europe/London" } as const;

beforeEach(() => {
  // A date says its year when that is not this one.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-25T12:00:00Z") });
  vi.clearAllMocks();
  apiV1.mockResolvedValue({});
  confirm.mockResolvedValue(true);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the panel, read", () => {
  it("has two tabs, Challenges first, each with its count", () => {
    const html = panel(ladder());
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*aria-selected="(\w+)"[^>]*>(.*?)<\/button>/g)].map((m) => `${words(m[2]!).trim()}, ${m[1]}`);
    expect(tabs).toEqual(["Challenges 2, true", "Ladder 7, false"]);
    expect(words(html)).toContain("Challenges reach up to 3 rungs up. Open at the same time: 1 sent, 1 received. 7 days before a rematch.");
  });

  it("lists the rungs with who challenges whom, who is away and who is new", () => {
    const rows = [...panel(ladder()).matchAll(/<li data-rung="\d+"[^>]*>(.*?)<div data-testid="ladder-menu/g)].map((m) => words(m[1]!).trim());
    expect(rows).toEqual([
      "Rung 1 1 Mia Challenged by rung 4",
      "Rung 2 2 Kai Challenged by rung 5",
      "Rung 3 3 Ana Away",
      "Rung 4 4 Zed Challenging rung 1",
      "Rung 5 5 Tom Challenging rung 2",
      "Rung 6 6 Bea",
      "Rung 7 7 Lou New",
    ]);
  });

  it("shows an overdue and an open challenge, each with both sides, its date and the way to the match", () => {
    const html = panel(ladder());
    const cards = [...html.matchAll(/<li data-testid="ladder-challenge"[^>]*>(.*?)<\/li>/g)].map((m) => words(m[1]!).trim());
    expect(cards).toEqual([
      "Past reply date Reply was due 23 Dec 2 Kai 5 Tom challenger Enter score Accept for them Cancel challenge",
      "Open Reply by 26 Dec 1 Mia 4 Zed challenger Enter score Accept for them Cancel challenge",
    ]);
    expect(html).toContain('href="/o/club/f/1"');
  });

  it("an accepted challenge says by when to play, and a reported result says who has not answered it", () => {
    const [tom, zed] = ladder().challenges.map((c) => ({ ...c, status: "accepted" as const, reply_overdue: false, play_due_at: "2026-12-30T23:59:59.999Z" }));
    const html = words(panel(ladder({ challenges: [tom!, { ...zed!, reported_by_entrant_id: "zed" }] })));
    expect(html).toContain("Accepted Play by 30 Dec 2 Kai 5 Tom challenger Enter score Cancel challenge");
    expect(html).toContain("Result reported 1 Mia 4 Zed challenger Zed reported a result. Mia has not answered it yet. Enter score Cancel challenge");
  });

  it("a match left open for a day is not being played, and a date in another year says so", () => {
    const [, zed] = ladder().challenges;
    const html = (live_stale: boolean) => words(panel(ladder({ challenges: [{ ...zed!, match_status: "in_play", live_stale }], left: [{ entrant_id: "gil", name: "Gil", status: "withdrawn", left_at: "2025-12-15T12:00:00.000Z" }] })));
    expect(html(false)).toContain("Being played 1 Mia 4 Zed challenger");
    expect(html(true)).toContain("Started, no result yet 1 Mia 4 Zed challenger");
    expect(html(true)).toContain("Left on 15 Dec 2025.");
  });

  it("before the ladder has started, somebody put back returns to the place their seed gives", () => {
    const left = [{ entrant_id: "gil", name: "Gil", status: "withdrawn", left_at: null }];
    expect(words(panel(ladder({ started: false, challenges: [], left })))).toContain(
      "Gil Withdrawn Left before the ladder started. If you put them back, they return to the place their seed gives. Put back",
    );
    expect(words(panel(ladder({ left })))).toContain("Gil Withdrawn Left before the ladder started. Put back on the bottom rung");
  });

  it("a locked schedule offers nothing that would be refused, and says where it is unlocked", () => {
    const html = panel(ladder({ schedule_locked: true }));
    expect(words(html)).toContain("The schedule is locked, so there are no challenges, moves or Away changes for now. Unlock it on the Schedule tab.");
    expect(html).not.toContain("<form");
    expect(words(html)).not.toContain("Cancel challenge");
    expect(words(html), "a result can still be entered").toContain("Enter score");
    expect([...html.matchAll(/data-testid="ladder-menu-7-item-(\w+)"/g)].map((m) => m[1])).toEqual(["leave"]);
  });

  it("a finished ladder is its final order, with nothing to press", () => {
    const html = panel(ladder({ finished: true, challenges: [] }));
    expect(words(html)).toContain("This ladder has finished. This is the final order.");
    expect(html).toContain('data-rung="7"');
    expect(html).not.toContain("<button");
  });

  it("someone who may only look reads it all and can open a match", () => {
    const html = panel(ladder(), { canEdit: false });
    expect(words(html)).toContain("Reply by 26 Dec 1 Mia 4 Zed challenger Open match");
    expect([...html.matchAll(/<button[^>]*role="(\w+)"/g)].map((m) => m[1]), "the two tabs are the only buttons").toEqual(["tab", "tab"]);
    expect((html.match(/<button/g) ?? []).length).toBe(2);
    expect(html).not.toContain("<form");
  });

  it("RB7-E9: one player alone is told a challenge needs two, and gets no form", () => {
    const html = panel(ladder({ rungs: ladder().rungs.slice(0, 1), challenges: [], left: [] }));
    expect(words(html)).toContain("A challenge needs two on the ladder.");
    expect(html).not.toContain("<form");
  });

  it("RB7-E10: the player on the top rung has nobody to challenge, and the menu says why", () => {
    const html = panel(ladder());
    const item = /<button[^>]*data-testid="ladder-menu-1-item-challenge"[^>]*>.*?<\/button>/.exec(html)![0];
    expect(words(item)).toContain("Challenge someone Already on the top rung.");
    expect(item).toContain('aria-disabled="true"');
  });

  it("says so when it could not be read, and when nobody is on it", () => {
    expect(words(panel(null))).toContain("The ladder could not be loaded.");
    expect(words(panel(ladder({ rungs: [], challenges: [], left: [] })))).toContain("Nobody is on this ladder yet.");
  });
});

describe("what waits for the organiser's decision", () => {
  const cards = (html: string) => [...html.matchAll(/<li data-testid="ladder-queue-item"[^>]*>(.*?)<\/li>/g)].map((m) => words(m[1]!).trim());
  // Tom challenged Kai, Zed challenged Mia; both are accepted.
  const view = (over: Partial<OrganiserLadder> = {}) => ladder({ challenges: ladder().challenges.map((c) => ({ ...c, status: "accepted" as const, reply_overdue: false })), ...over });
  const late = queueItem({ fixture_id: "f2", reason: "overdue", challenger: { entrant_id: "zed", name: "Zed" }, opponent: { entrant_id: "mia", name: "Mia" }, play_due_at: "2026-12-24T23:59:59.999Z", report: null });

  it("nothing waits: no queue, and an accepted challenge stands among the open ones", () => {
    const html = panel(view());
    expect(html).not.toContain('data-testid="ladder-queue"');
    expect(words(html)).toContain("Accepted 2 Kai 5 Tom challenger Enter score Cancel challenge");
  });

  it("a disputed result, one nobody can answer and a match nobody played: each says why, what confirming does, and what can be done", () => {
    const nobody = queueItem({ reason: "nobody_to_answer", report: { ...queueItem().report!, disputed_at: null, dispute_note: null, winner_entrant_id: "kai", score: { kind: "winner", winner: "away" } } });
    const html = panel(view(), { queue: [queueItem(), late] });
    expect(cards(html)).toEqual([
      "Disputed result Reported on 24 Dec 2 Kai 5 Tom challenger Tom reported this result. Kai says it is wrong. Kai 1 Tom 3 Tom won and takes rung 2. Note from Kai: It was 2-2 when we stopped. Confirm this result Enter a different result Cancel challenge",
      "Not played in time Play date was 24 Dec 1 Mia 4 Zed challenger Accepted, but there is no result. Enter the score on the match page, or cancel the challenge. Enter score Cancel challenge",
    ]);
    expect(html).toContain('href="/o/club/f/1"');
    expect(words(html), "not twice on the page").not.toContain("Accepted 2 Kai");
    expect(words(html)).toContain("Needs your decision 2");
    expect(cards(panel(view(), { queue: [nobody] }))).toEqual([
      "Nobody can confirm it Reported on 24 Dec 2 Kai 5 Tom challenger Tom reported this result. Kai has no account to answer it, so you decide. Kai won, so nobody moves. Confirm this result Enter a different result Cancel challenge",
    ]);
  });

  it("a challenge nobody accepted in time can be accepted for them, and a result that did not count by itself can be confirmed", () => {
    // Kai's reply was due, and the walkover is not the clock's to write.
    const silent = queueItem({ reason: "no_reply", play_due_at: null, report: null });
    const stuck = queueItem({ reason: "overdue", report: { ...queueItem().report!, disputed_at: null, dispute_note: null } });
    expect(cards(panel(ladder(), { queue: [silent] }))).toEqual([
      "No reply Reply was due 23 Dec 2 Kai 5 Tom challenger Kai did not accept in time, but does not lose by walkover automatically. Accept for them, enter the score, or cancel the challenge. Enter score Accept for them Cancel challenge",
    ]);
    expect(cards(panel(view(), { queue: [stuck] }))).toEqual([
      "Result not recorded Reported on 24 Dec 2 Kai 5 Tom challenger Tom reported this result. It should count by now, but it could not be recorded. Confirm it, or enter a different result. Kai 1 Tom 3 Tom won and takes rung 2. Confirm this result Enter a different result Cancel challenge",
    ]);
  });

  it("someone who may only look reads it, and a locked schedule leaves the results", () => {
    expect(cards(panel(view(), { queue: [queueItem()], canEdit: false }))[0]).toMatch(/stopped\. Open match$/);
    expect(cards(panel(view({ schedule_locked: true }), { queue: [queueItem()] }))[0]).toMatch(/Confirm this result Enter a different result$/);
  });

  it("a queue that cannot be read says so, and the ladder stands", () => {
    const html = words(panel(view(), { queue: null }));
    expect(html).toContain("What waits for your decision could not be loaded.");
    expect(html).toContain("Accepted 2 Kai 5 Tom challenger");
  });
});

describe("the challenge form", () => {
  const form = (challenger: string, opponent = "") =>
    renderToStaticMarkup(<ChallengeForm id="form" view={ladder()} draft={{ challenger, opponent }} error={null} speech={speech} onDraft={() => {}} onSubmit={() => {}} />);
  const options = (html: string) => [...html.matchAll(/<label[^>]*data-testid="ladder-opponent"[^>]*>(.*?)<\/label>/g)].map((m) => `${words(m[1]!).trim()}${m[1]!.includes("disabled") ? " (off)" : ""}`);

  it("lists who is in reach, in ladder order, and says why a blocked one is", () => {
    const html = form("bea");
    expect(words(html)).toContain("Rungs 3 to 5 are within reach.");
    expect(options(html)).toEqual([
      "3 Ana Away (off)",
      "4 Zed Played recently. Can meet again from 31 Dec, 19:30 (off)",
      "5 Tom Free to challenge",
    ]);
    expect(options(form("kai"))).toEqual(["1 Mia Already challenged by Zed (off)"]);
  });

  it("somebody who can not challenge at all gets the one reason, and no list", () => {
    const html = form("zed");
    expect(words(html)).toContain("Who do they challenge? Already has a challenge out, to Mia.");
    expect(options(html)).toEqual([]);
  });

  it("says what a win does, to the rung above and further up", () => {
    expect(words(form("lou", "bea"))).toContain("If they win, they take rung 6 and Bea drops to rung 7.");
    expect(words(form("lou", "zed"))).toContain("If they win, they take rung 4. Zed and everyone between drop one rung.");
  });
});

describe("the panel, pressed", () => {
  const open = (over: Partial<OrganiserLadder> = {}, locale: "en" | "es" = "en") => {
    const island = renderIsland(LadderConsole, { ...PROPS, locale, view: ladder(over) });
    const element = (type: unknown) => propsOf(island.tree().find((e) => e.type === type)!);
    const byId = (testId: string) => propsOf(island.tree().find((e) => propsOf(e)["data-testid"] === testId)!);
    const menu = (entrant: string): ActionMenuItem[] => {
      const list = propsOf(island.tree().find((e) => typeof propsOf(e).menuOf === "function")!);
      const view = list.view as OrganiserLadder;
      return propsOf((list.menuOf as (r: unknown) => never)(view.rungs.find((r) => r.entrant_id === entrant))).items as ActionMenuItem[];
    };
    return { island, element, byId, menu };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const sent = () => apiV1.mock.calls.map(([url, options]) => `${options!.method} ${url} ${JSON.stringify(options!.json ?? null)}`);

  it("creates a challenge, and asks for the ladder again", async () => {
    const { element, byId } = open();
    (element(ChallengeForm).onDraft as (d: unknown) => void)({ challenger: "lou", opponent: "bea" });
    expect(byId("ladder-create-challenge").disabled).toBe(false);
    (element(ChallengeForm).onSubmit as () => void)();
    await settle();
    expect(sent()).toEqual(['POST /api/v1/stages/s1/challenges {"challenger_id":"lou","opponent_id":"bea"}']);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(element(ChallengeForm).draft, "the form is ready for the next one").toEqual({ challenger: "", opponent: "" });
  });

  it("says a refusal in the organiser's language, keeps the choice, and asks for the ladder again", async () => {
    apiV1.mockRejectedValueOnce(new ApiV1Error("the player being challenged is away", 422, "LADDER_OPPONENT_AWAY"));
    const { element } = open({}, "es");
    (element(ChallengeForm).onDraft as (d: unknown) => void)({ challenger: "lou", opponent: "bea" });
    (element(ChallengeForm).onSubmit as () => void)();
    await settle();
    expect(element(ChallengeForm).error).toBe("El jugador retado está ausente, así que no se le puede retar.");
    expect(element(ChallengeForm).draft).toEqual({ challenger: "lou", opponent: "bea" });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("each rung's menu says what it will do, or why it cannot", () => {
    const { menu } = open();
    const read = (entrant: string) => menu(entrant).map((i) => `${i.label}: ${i.hint}${i.disabled ? " (off)" : ""}`);
    expect(read("lou")).toEqual([
      "Challenge someone: Up to 3 rungs above.",
      "Move to a rung: Only before their next result.",
      "Set as away: Can't challenge or be challenged. They keep their rung.",
      "Take off the ladder: Everyone below moves up one. Results stay.",
    ]);
    expect(read("mia")[0]).toBe("Challenge someone: Already on the top rung. (off)");
    expect(read("mia")[1]).toBe("Move to a rung: Only before their first match. Now results move them. (off)");
    expect(read("tom").slice(0, 2)).toEqual(["Challenge someone: Already has a challenge out, to Kai. (off)", "Move to a rung: Cancel their open challenge first. (off)"]);
    expect(read("ana")[2]).toBe("Back from away: Can play again, from rung 3.");
  });

  it("away, back, off the ladder, cancel and back on it: each asks first where it takes something away, and writes once", async () => {
    const { island, menu } = open();
    const press = async (entrant: string, item: string) => {
      await menu(entrant).find((i) => i.id === item)!.onSelect();
    };
    await press("bea", "away");
    expect(confirm, "nothing of hers is open, so nothing is lost").not.toHaveBeenCalled();
    await press("tom", "away");
    await press("ana", "back");
    await press("bea", "leave");
    const challenges = propsOf(island.tree().find((e) => typeof propsOf(e).onCancel === "function")!);
    (challenges.onCancel as (c: unknown) => void)(ladder().challenges[0]);
    await settle();
    const putBack = propsOf(island.tree().find((e) => e.type === "button" && textOf(e) === "Put back on the bottom rung")!);
    (putBack.onClick as () => void)();
    await settle();
    expect(confirm.mock.calls.map(([{ title }]) => title)).toEqual(["Set Tom as away?", "Withdraw Bea?", "Cancel this challenge?", "Reinstate Gil?"]);
    expect(confirm.mock.calls[2]![0].body).toBe("Tom against Kai. Their match is cancelled with no result, and nobody moves.");
    expect(confirm.mock.calls[3]![0].body).toContain("On a ladder they join on the bottom rung, or at the place their seed gives if it has not started yet.");
    expect(sent()).toEqual([
      'POST /api/v1/stages/s1/ladder/away {"entrant_id":"bea","away":true}',
      'POST /api/v1/stages/s1/ladder/away {"entrant_id":"tom","away":true}',
      'POST /api/v1/stages/s1/ladder/away {"entrant_id":"ana","away":false}',
      "POST /api/v1/entrants/bea/withdraw {}",
      "POST /api/v1/stages/s1/ladder/challenges/f1/cancel null",
      'PATCH /api/v1/entrants/gil {"status":"registered"}',
    ]);
  });

  it("confirms a reported result as it was sent, and cancels one from the queue after asking", async () => {
    const island = renderIsland(LadderConsole, { ...PROPS, queue: [queueItem()], view: ladder() });
    const queue = propsOf(island.tree().find((e) => e.type === DecisionQueue)!) as unknown as Parameters<typeof DecisionQueue>[0];
    queue.onConfirm!(queue.items[0]!);
    await settle();
    queue.onCancel!(queue.items[0]!);
    await settle();
    expect(confirm.mock.calls.map(([{ body }]) => body)).toEqual(["Tom against Kai. Their match is cancelled with no result, and nobody moves."]);
    expect(sent(), "the confirmation names the score on the card").toEqual([
      'POST /api/v1/stages/s1/ladder/challenges/f1/confirm {"score":{"kind":"totals","home":3,"away":1}}',
      "POST /api/v1/stages/s1/ladder/challenges/f1/cancel null",
    ]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("accepts for the player challenged, after asking", async () => {
    const { element } = open();
    const accept = () => (element(OpenChallenges).onAccept as (c: unknown) => void)(ladder().challenges[0]);
    confirm.mockResolvedValueOnce(false);
    accept();
    await settle();
    expect(sent(), "not without a yes").toEqual([]);
    accept();
    await settle();
    expect(confirm.mock.calls[1]![0]).toMatchObject({ title: "Accept for Kai?", body: "Do this once you know that they will play. After that there are 14 days to play the match." });
    expect(sent()).toEqual(["POST /api/v1/stages/s1/ladder/challenges/f1/accept null"]);
  });

  it("accepts from the queue as from the open challenges", async () => {
    const silent = queueItem({ reason: "no_reply", play_due_at: null, report: null });
    const island = renderIsland(LadderConsole, { ...PROPS, queue: [silent], view: ladder() });
    const queue = propsOf(island.tree().find((e) => e.type === DecisionQueue)!) as unknown as Parameters<typeof DecisionQueue>[0];
    queue.onAccept!(queue.items[0]!);
    await settle();
    expect(confirm.mock.calls[0]![0]).toMatchObject({ title: "Accept for Kai?" });
    expect(sent()).toEqual(["POST /api/v1/stages/s1/ladder/challenges/f1/accept null"]);
  });

  it("moves a newcomer to the rung picked, and closes", async () => {
    const { island, element, menu } = open();
    await menu("lou").find((i) => i.id === "move")!.onSelect();
    await (element(MoveDialog).onMove as (rung: number) => Promise<unknown>)(4);
    expect(sent()).toEqual(['POST /api/v1/stages/s1/ladder/place {"entrant_id":"lou","rung":4}']);
    expect(island.tree().some((e) => e.type === MoveDialog)).toBe(false);
  });

  it("a refused move is said in its own dialog, and not on the challenge form", async () => {
    apiV1.mockRejectedValueOnce(new ApiV1Error("played", 422, "LADDER_PLACE_PLAYED"));
    const { island, element, menu } = open();
    await menu("lou").find((i) => i.id === "move")!.onSelect();
    expect(await (element(MoveDialog).onMove as (rung: number) => Promise<string | null>)(4)).toContain("has played a match since they joined the ladder");
    expect(island.tree().some((e) => e.type === MoveDialog), "it stays open").toBe(true);
    expect(element(ChallengeForm).error).toBeNull();
  });

  it("takes one write at a time: until the first is answered nothing else can be pressed", async () => {
    let answer: (value: unknown) => void = () => {};
    apiV1.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const { island, menu } = open();
    const cancelling = () => propsOf(island.tree().find((e) => typeof propsOf(e).onCancel === "function")!).busy;
    const puttingBack = () => propsOf(island.tree().find((e) => e.type === "button" && textOf(e) === "Put back on the bottom rung")!).disabled;
    const off = () => [menu("lou").every((i) => i.disabled === true), cancelling(), puttingBack()];
    expect(off()).toEqual([false, false, false]);
    void menu("bea").find((i) => i.id === "away")!.onSelect();
    expect(off()).toEqual([true, true, true]);
    answer({});
    await settle();
    expect(off()).toEqual([false, false, false]);
  });

  it("the cancel dialog says when the match has started", async () => {
    const { island } = open();
    const challenges = propsOf(island.tree().find((e) => typeof propsOf(e).onCancel === "function")!);
    (challenges.onCancel as (c: unknown) => void)({ ...ladder().challenges[0]!, match_status: "in_play" });
    await settle();
    expect(confirm.mock.calls[0]![0].body).toBe("Tom against Kai. Their match has already started. It is cancelled with no result, and nobody moves.");
  });

  it("no room left on the plan: the upgrade gate, as on the Entrants tab", async () => {
    apiV1.mockRejectedValueOnce(new ApiV1Error("plan limit", 402, "PAYMENT_REQUIRED", { feature_key: "entrants.per_division" }));
    const { island, element } = open();
    const putBack = propsOf(island.tree().find((e) => e.type === "button" && textOf(e) === "Put back on the bottom rung")!);
    (putBack.onClick as () => void)();
    await settle();
    expect(element(UpgradeGate)).toMatchObject({ feature: "entrants.per_division", viewerPlan: "community" });
    expect(island.tree().some((e) => propsOf(e).role === "alert"), "never the server's English").toBe(false);
  });
});

describe("the move dialog", () => {
  it("shows the order after the move, from the rung above it to where they stood", () => {
    const view = ladder();
    const island = renderIsland(MoveDialog, { view, mover: view.rungs[6]!, busy: false, speech, onMove: async () => null, onClose: () => {} });
    const stepper = propsOf(island.tree().find((e) => propsOf(e).testId === "ladder-move-rung")!);
    expect(island.text()).toContain("Any rung from 1 to 7. Now on rung 7.");
    (stepper.onText as (t: string) => void)("5");
    const after = island.tree().find((e) => propsOf(e)["data-testid"] === "ladder-move-after")!;
    expect(words(renderToStaticMarkup(after)).trim()).toBe("4 Zed No change 5 Lou From 7 6 Tom Was 5 7 Bea Was 6");
  });
});

describe("the settings card", () => {
  const settings = ladder().settings;
  const card = (locked: boolean) => ({ id: "card", settings, locked, busy: false, publicWords, draws: true, speech, onSave: vi.fn(async () => null) });

  it("is open until the first challenge, and read-only with the reason after it", () => {
    const open = renderToStaticMarkup(<SettingsCard {...card(false)} />);
    expect(words(open)).toContain("You can change these until the first challenge. After that they are locked.");
    expect((open.match(/<input/g) ?? []).length).toBe(6);
    expect(words(open)).toContain(
      "How the public page says it Challenge anyone up to 3 rungs above you. Win and you take their rung; they and everyone between drop one. Lose or draw and nobody moves. You can play the same opponent again after 7 days. Players with an account challenge from their own page. Otherwise, ask the organiser.",
    );
    expect(words(renderToStaticMarkup(<SettingsCard {...card(false)} draws={false} />))).toContain("Lose and nobody moves.");
    const locked = renderToStaticMarkup(<SettingsCard {...card(true)} />);
    expect(words(locked)).toContain("Locked since the first challenge, so the rules stay the same for everyone.");
    expect(words(locked)).toContain("Days to reply Anyone with an account who has not accepted by then loses by walkover. 3");
    expect(locked).not.toMatch(/<(input|button)/);
  });

  it("sends only what changed", async () => {
    const props = card(false);
    const island = renderIsland(SettingsCard, props);
    const type = (key: string, text: string) => (propsOf(island.tree().find((e) => propsOf(e).testId === `ladder-setting-${key}`)!).onText as (t: string) => void)(text);
    const save = () => propsOf(island.tree().find((e) => propsOf(e)["data-testid"] === "ladder-settings-save")!);
    expect(save().disabled, "nothing to save yet").toBe(true);
    type("maxOpenSent", "");
    expect(save().disabled, "an empty box is not a number").toBe(true);
    type("maxOpenSent", "01");
    expect(save().disabled, "the same number, typed another way").toBe(true);
    type("replyDays", "5");
    (save().onClick as () => void)();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(props.onSave.mock.calls).toEqual([[{ replyDays: 5 }]]);
    expect(island.text()).toContain("Settings saved.");
    const box = () => propsOf(island.tree().find((e) => propsOf(e).testId === "ladder-setting-replyDays")!).text;
    expect(box(), "until the ladder is read again").toBe("5");
    island.rerender({ ...props, settings: { ...settings, replyDays: 6 } });
    expect(box(), "then what it holds").toBe("6");
  });
});
