// The invites pop-up and the round panel's line, drawn and driven.
//
// The drawing reads markup, with every sentence taken from the English dictionary. The driving goes through the REAL round panel: its own open
// press, its reducers and its polling, with the network doubled at `apiV1` and the clock faked, because a pop-up drawn right that no press ever
// opens is worth nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { quoteOf } from "@/lib/__tests__/_receipt-quote";
import { emptyExtendTally } from "@/lib/checkin-extend";
import type { Dict } from "@/lib/i18n-constants";
import { INVITE_PROBLEM_KINDS, type InviteProgress, type InviteProgressGroup, type InviteProgressProblem } from "@/lib/invite-progress";
import type { MatchDayOnlineRound } from "@/lib/match-day/types";
import { messages } from "@/lib/messages";
import { ONLINE_PACKAGE_CODES } from "@/lib/online-chess-package";
import type { OpenRoundView } from "@/lib/open-round";
import type { MatchDayCtx } from "../court-focus";
import { InviteProgressDialog, InviteProgressLine } from "../invite-progress";
import { CheckinHero, OpenRoundBlockView, RoundFocus, type RoundFocusProps } from "../round-focus";
import { OpenPayReceipt } from "../../online-chess/open-pay-receipt";
import { openNoticeText } from "../../desk/open-round-control";
import { LANDED_READ_MS } from "../../desk/use-open-round";
import enUi from "@/dictionaries/en/ui.json";
import { checkinRound, iso, NOW, round } from "./_online-fixtures";

type Call = { url: string; json?: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void };
/** `read`: answers every read of the progress by itself, at once (it may throw); null leaves each to the test. `real`: the reads go through the
 *  product's own `apiV1`, to whatever `fetch` the test put there. */
const net = vi.hoisted(() => ({ calls: [] as Call[], read: null as null | (() => unknown), real: false }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string, options?: RequestInit & { json?: unknown }) =>
      new Promise((resolve, reject) => {
        net.calls.push({ url, json: options?.json, resolve, reject });
        if (net.real) return void actual.apiV1(url, options).then(resolve, reject);
        if (net.read !== null && url.includes("/open-round?roundNo=")) resolve(net.read());
      }),
  };
});
const { ApiV1Error } = await import("@/lib/client-v1");

const en = messages as unknown as Record<string, string>;
const t = (key: string, vars: Record<string, string | number> = {}) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), en[key]!);
const pl = (key: string, n: number, vars: Record<string, string | number> = {}) => t(`${key}.${n === 1 ? "one" : "other"}`, { count: n, ...vars });
const P = (key: string, vars?: Record<string, string | number>) => t(`matchDay.progress.${key}`, vars);

const group = (o: Partial<InviteProgressGroup> = {}): InviteProgressGroup => ({
  fromBoard: 1, toBoard: 20, total: 40, sent: 40, state: "sent", opensAt: iso(NOW - 60_000), closesAt: iso(NOW + 600_000), here: 12, players: 40, ...o,
});
const progress = (o: Partial<InviteProgress> = {}): InviteProgress => ({
  pressedAt: iso(NOW), ageMs: 90_000, opening: true, total: 128, sent: 57, failed: 0, left: 71, msLeft: 120_000, dailyLimit: false, delayed: false,
  groups: [group(), group({ fromBoard: 21, toBoard: 40, sent: 17, state: "sending" }), group({ fromBoard: 41, toBoard: 60, sent: 0, state: "waiting", opensAt: iso(NOW + 45_000), here: 0 })],
  problems: [], ...o,
});

/** A browser as far as the polling and the pop-up's focus need one; the timers are vitest's own fake ones. `drawn` is the markup on the page: an
 *  element is found by its id only when it is there. */
let focused: string[] = [];
let drawn: () => string = () => "";
beforeEach(() => {
  net.calls.length = 0;
  net.read = null;
  net.real = false;
  focused = [];
  drawn = () => "";
  vi.useFakeTimers({ now: NOW });
  const body = {};
  vi.stubGlobal("window", { setInterval: (fn: () => void, ms: number) => setInterval(fn, ms), clearInterval: (id: never) => clearInterval(id) });
  vi.stubGlobal("document", {
    visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined, body, activeElement: body,
    getElementById: (id: string) => (drawn().includes(` id="${id}"`) ? { focus: () => focused.push(id) } : null),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const html = (node: ReactNode) => renderToStaticMarkup(<DictProvider dict={enUi as unknown as Dict} locale="en">{node}</DictProvider>);

describe("InviteProgressDialog", () => {
  /** What the pop-up says, read off its own tree at the faked clock. */
  const drawn = (p: InviteProgress, stale = false) => {
    const ui = renderIsland(InviteProgressDialog, { progress: p, stale, round: 1, onClose: () => undefined });
    vi.advanceTimersByTime(1);
    const modal = ui.tree()[0]!;
    const by = (id: string) => ui.tree().filter((e) => propsOf(e)["data-testid"] === id);
    return { title: propsOf(modal).title, footer: textOf(propsOf(modal).footer as ReactNode), body: textOf(propsOf(modal).children as ReactNode), groups: by("md-invite-group").map(textOf), time: by("md-invite-progress-time").map(textOf), problems: ui.tree().filter((e) => propsOf(e).tone !== undefined) };
  };

  it("part sent: the total, the time left, and each group's emails and check-in", () => {
    const d = drawn(progress());
    expect(d.title).toBe(P("title.opening", { round: 1 }));
    expect(d.body).toContain(pl("matchDay.progress.sent", 128, { sent: 57 }));
    expect(d.time).toEqual([pl("matchDay.progress.timeLeft", 2)]);
    expect(d.groups).toEqual([
      [P("boards", { from: 1, to: 20 }), P("group.sent"), P("checkin.open", { here: 12, total: 40 })].join(" "),
      [P("boards", { from: 21, to: 40 }), P("group.sending", { sent: 17, total: 40 }), P("checkin.open", { here: 12, total: 40 })].join(" "),
      [P("boards", { from: 41, to: 60 }), P("group.waiting"), P("checkin.opens", { time: "0:45" })].join(" "),
    ]);
    expect(d.footer).toBe([P("canClose"), P("close")].join(" "));
  });

  it("finished: the round is open, every email sent, Done", () => {
    const d = drawn(progress({ sent: 128, left: 0, msLeft: null, groups: [group()] }));
    expect([d.title, d.footer, d.time]).toEqual([P("title.open", { round: 1 }), P("done"), []]);
    expect(d.body).toContain(pl("matchDay.progress.allSent", 128));
  });

  it("the titles and times of the other presses: more players invited, a last half minute, and no pace to read", () => {
    expect(drawn(progress({ opening: false })).title).toBe(P("title.inviting", { round: 1 }));
    expect(drawn(progress({ msLeft: 30_000 })).time).toEqual([P("timeLeft.short")]);
    expect(drawn(progress({ msLeft: 80_000 })).time).toEqual([pl("matchDay.progress.timeLeft", 1)]);
    expect(drawn(progress({ msLeft: null })).time).toEqual([]);
  });

  it("the day's limit: sending has stopped, who has no email yet, and what they can do", () => {
    const d = drawn(progress({ sent: 97, left: 31, msLeft: null, dailyLimit: true, groups: [group({ sent: 17, state: "problem" })] }));
    expect([d.title, d.time, d.footer]).toEqual([P("title.open", { round: 1 }), [P("stopped")], P("close")]);
    expect(d.groups[0]).toContain(P("group.problem", { sent: 17, total: 40 }));
    expect(d.problems.map((e) => [propsOf(e).kind, propsOf(e).title, propsOf(e).children])).toEqual([["daily_limit", pl("matchDay.progress.limit.title", 31), P("limit.todo")]]);
  });

  it("each problem names its board and what to do", () => {
    const at = { fixtureId: "f7", boardNo: 7, closesAt: iso(NOW + 600_000) };
    const d = drawn(progress({
      delayed: true,
      problems: [
        { kind: "bounced", ...at, player: "Asha Rao" },
        { kind: "not_delivered", ...at, player: "Noor Aziz" },
        { kind: "not_invited", ...at, player: "Kim Lee" },
        { kind: "lichess_unlinked", ...at, player: null },
        { kind: "lichess_reconnect", ...at, player: null },
      ],
    }));
    expect(d.problems.map((e) => [propsOf(e).title, propsOf(e).children])).toEqual([
      [P("delayed"), undefined],
      [P("problem.bounced", { board: 7, player: "Asha Rao" }), P("problem.bouncedTodo")],
      [P("problem.notDelivered", { board: 7, player: "Noor Aziz" }), P("problem.notDeliveredTodo")],
      [P("problem.notInvited", { board: 7, player: "Kim Lee" }), P("problem.notInvitedTodo")],
      [P("problem.lichess", { board: 7 }), P("problem.lichessLinkTodo")],
      [P("problem.lichess", { board: 7 }), P("problem.lichessReconnectTodo")],
    ]);
  });

  it("more than three problems of a kind are one note with their boards; what to do is said only while a check-in it could help is open", () => {
    const lost = (boardNo: number, closesAt: number, kind: InviteProgressProblem["kind"] = "not_delivered"): InviteProgressProblem => ({ kind, fixtureId: `f${boardNo}`, boardNo, player: `P${boardNo}`, closesAt: iso(closesAt) });
    const notes = (problems: InviteProgressProblem[]) => drawn(progress({ sent: 128, left: 0, problems })).problems.map((e) => [propsOf(e).title, propsOf(e).children]);
    const open = NOW + 60_000;
    const closed = NOW - 1;
    const one = (n: number) => P("problem.notDelivered", { board: n, player: `P${n}` });
    expect(notes([1, 2, 3].map((n) => lost(n, open)))).toEqual([1, 2, 3].map((n) => [one(n), P("problem.notDeliveredTodo")]));
    // Both players of board 9, and a kind of its own beside them.
    const many = [lost(12, open), lost(1, closed), lost(9, closed), lost(9, closed), lost(4, closed), lost(3, closed), lost(5, closed), lost(2, open, "bounced")];
    expect(notes(many)).toEqual([
      [P("problem.many.notDelivered", { count: 7, boards: "1, 3\u20135, 9, 12" }), P("problem.many.notDeliveredTodo")],
      [P("problem.bounced", { board: 2, player: "P2" }), P("problem.bouncedTodo")],
    ]);
    expect(notes([1, 2, 3, 4].map((n) => lost(n, closed)))).toEqual([[P("problem.many.notDelivered", { count: 4, boards: "1\u20134" }), undefined]]);
    expect(notes([lost(1, closed), lost(2, open)])).toEqual([[one(1), undefined], [one(2), P("problem.notDeliveredTodo")]]);
    const kinds = INVITE_PROBLEM_KINDS.map((k) => notes([1, 2, 3, 4].map((n) => lost(n, open, k)))[0]!);
    expect(new Set(kinds.map((k) => k.join("|"))).size, "each kind has its own words").toBe(5);
  });

  it("the bar is the emails finished with, sent or failed; the words keep the number sent", () => {
    // 128 sent, then one bounced: the words go down by one, the bar does not.
    const p = progress({ sent: 127, failed: 1, left: 0 });
    const out = html(<InviteProgressDialog progress={p} stale={false} round={1} onClose={() => undefined} />);
    expect(out).toContain(`>${pl("matchDay.progress.sent", 128, { sent: 127 })}<`);
    expect(out).toContain('aria-valuenow="128"');
    expect(html(<InviteProgressLine progress={progress({ sent: 56, failed: 1, left: 71 })} stale={false} onShow={() => undefined} />)).toContain('aria-valuenow="57"');
  });

  it("numbers the server has not confirmed for a while are called that, and nothing on them moves", () => {
    const d = drawn(progress(), true);
    expect([d.title, d.time, d.footer]).toEqual([P("title.open", { round: 1 }), [], P("close")]);
    expect(d.problems.map((e) => propsOf(e).title)).toEqual([P("stale")]);
    expect(d.groups[1]).toContain(P("group.problem", { sent: 17, total: 40 }));
    expect(html(<InviteProgressDialog progress={progress()} stale={false} round={1} onClose={() => undefined} />), "live, one group is moving").toContain("animate-spin");
    expect(html(<InviteProgressDialog progress={progress()} stale round={1} onClose={() => undefined} />).split("animate-spin")).toHaveLength(1);
  });

  it("a screen reader hears the total at each quarter and at the end, not at every email", () => {
    const ui = renderIsland(InviteProgressDialog, { progress: progress({ sent: 33, left: 95 }), stale: false, round: 1, onClose: () => undefined });
    const said = () => textOf(ui.tree().find((e) => propsOf(e).role === "status")!);
    const heard = [33, 40, 63, 64, 90, 128].map((sent) => {
      ui.rerender({ progress: progress({ sent, left: 128 - sent }), stale: false, round: 1, onClose: () => undefined });
      return said();
    });
    const of = (sent: number) => pl("matchDay.progress.sent", 128, { sent });
    expect(heard).toEqual([of(33), of(33), of(33), of(64), of(64), pl("matchDay.progress.allSent", 128)]);
  });
});

describe("the round panel's line and the open's answer, beside the pop-up", () => {
  it("the line stands while an email is left, and says when sending has stopped", () => {
    expect(html(<InviteProgressLine progress={progress()} stale={false} onShow={() => undefined} />)).toContain(`>${P("line", { sent: 57, total: 128 })}<`);
    expect(html(<InviteProgressLine progress={progress({ dailyLimit: true })} stale={false} onShow={() => undefined} />)).toContain(`>${P("lineStopped", { sent: 57, total: 128 })}<`);
    expect(html(<InviteProgressLine progress={progress()} stale onShow={() => undefined} />)).toContain(`>${P("lineStale", { sent: 57, total: 128 })}<`);
    expect(html(<InviteProgressLine progress={progress({ sent: 128, left: 0 })} stale={false} onShow={() => undefined} />)).toBe("");
  });

  it("the open's answer leaves the counting to the line, then counts what was sent; a board skipped is named throughout", () => {
    const answer = { kind: "answered" as const, result: { opened: true as const, invited: 17, retrying: 111, skipped: [{ fixtureId: "f1", reason: "lichess_unlinked" as const }], payment: null } };
    const say = (live: { sent: number; left: number } | null) => openNoticeText(answer, VIEW, t as never, pl as never, live);
    const [skipped] = say(progress());
    expect(say(progress())).toHaveLength(1);
    expect(skipped).toContain(en["externalPlay.openRound.skipped.lichessUnlinked"]);
    expect(say(progress({ sent: 128, left: 0 }))).toEqual([pl("externalPlay.openRound.invited", 128), skipped]);
    const landed = (live: { sent: number; left: number } | null) => openNoticeText({ kind: "landed" }, VIEW, t as never, pl as never, live);
    expect([landed(null), landed(progress()), landed(progress({ sent: 128, left: 0 }))], "an open whose answer was lost: its progress counts for it").toEqual([[], [], [pl("externalPlay.openRound.invited", 128)]]);
    expect(say(null), "with no progress read, the answer speaks for itself").toEqual([pl("externalPlay.openRound.invited", 17), pl("runsheet.round.sending", 111), skipped]);
  });
});

const VIEW: OpenRoundView = {
  stageId: "stage-1", stageName: "Swiss", roundNo: 3, state: "paired", openedAt: null, deadlineAt: null, windowMinutes: 10, staggered: false, batches: [], staggerSpanMinutes: 0,
  scheduledAt: null, press: "open", earlierInPlay: [], extendableBoards: 0, extendWindows: [], extendRefusals: emptyExtendTally(),
  pairings: [{ fixtureId: "f1", boardNo: 1, whiteName: "White 1", blackName: "Black 1", invitedAt: null, owedSeats: 2, canResend: false }],
};

describe("RoundFocus: Open round becomes its progress", () => {
  const ctx = { dict: enUi, locale: "en", orgSlug: "club", compSlug: "autumn", competitionId: "comp-1", tz: "Europe/London", readOnly: false, frozen: false, orgId: "org-1" } as unknown as MatchDayCtx;
  const onChanged = vi.fn();
  const noop = () => undefined;
  const propsFor = (r: MatchDayOnlineRound, editor = true): RoundFocusProps => ({
    ctx, round: r, next: null, reader: { editor, offered: true, frozen: false }, nowMs: NOW, backLabel: "All rounds", onBack: noop, onChanged, onFrozen: noop, onOpenBoard: noop, onOpenRound: noop,
  });
  const paired = round("stage-1:3", "before", null, { view: VIEW });
  const opened = checkinRound("stage-1:3", { view: { ...VIEW, state: "open", press: "none", openedAt: iso(NOW) } });
  const mount = (r: MatchDayOnlineRound, editor?: boolean) => {
    const ui = renderIsland(RoundFocus, propsFor(r, editor));
    const find = (type: unknown) => ui.tree().find((e) => e.type === type);
    return {
      ui,
      block: () => propsOf(find(OpenRoundBlockView)!) as unknown as { on: { ask(): void; open(): void }; state: { confirming: boolean; busy: unknown } },
      receipt: () => find(OpenPayReceipt),
      popup: () => { const e = find(InviteProgressDialog); return e === undefined ? null : (propsOf(e) as unknown as { progress: InviteProgress; stale: boolean; onClose(): void }); },
      line: () => { const e = (propsOf(find(CheckinHero)!).invites || null) as { props: { progress: InviteProgress; stale: boolean; onShow(): void } } | null; return e === null ? null : e.props; },
      /** The whole panel as the page has it. */
      markup: () => html(ui.tree()[0] as ReactNode),
    };
  };
  const READ = "/api/v1/stages/stage-1/open-round?roundNo=3";
  const reads = () => net.calls.filter((c) => c.url === READ);
  const answerRead = async (p: InviteProgress) => { reads().at(-1)!.resolve(p); await vi.advanceTimersByTimeAsync(0); };

  beforeEach(() => onChanged.mockReset());

  it("stands up while the open is still sending, survives Close and Show progress, and stops reading once every email is out and it is closed", async () => {
    const m = mount(paired);
    drawn = m.markup;
    m.block().on.ask();
    m.block().on.open();
    expect(m.block().state.confirming, "the confirmation holds until the press is on file").toBe(true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reads(), "one read, a second in").toHaveLength(1);
    await answerRead(progress({ ageMs: 700, sent: 3, left: 125 }));
    expect(m.popup()?.progress.sent).toBe(3);
    expect([m.block().state.confirming, m.block().state.busy], "the confirmation has made way, its request is still out").toEqual([false, { kind: "open", seen: true }]);
    expect(onChanged, "the panel behind is told the round is open").toHaveBeenCalledTimes(1);

    m.ui.rerender(propsFor(opened));
    await answerRead(progress({ sent: 3, left: 125 })); // the panel's own read, as the round comes up checking in
    m.popup()!.onClose();
    expect(m.popup()).toBeNull();
    expect(focused, "focus goes to the line's button").toEqual(["md-invite-progress-show"]);
    focused = [];
    expect(m.line()?.progress.left).toBe(125);
    m.line()!.onShow();
    expect(m.popup()).not.toBeNull();

    await vi.advanceTimersByTimeAsync(3_000);
    await answerRead(progress({ sent: 128, left: 0 }));
    expect(m.popup()?.progress.left, "it stays up to say so").toBe(0);
    m.popup()!.onClose();
    expect(focused, "the line has gone with its last email: the panel's heading takes focus").toEqual(["md-round-title"]);
    const n = reads().length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads(), "nothing is left to ask").toHaveLength(n);
    net.calls[0]!.resolve({ opened: true, invited: 17, retrying: 111, skipped: [], payment: null });
  });

  it("a press whose every email failed at once becomes its progress too: who to help is named there", async () => {
    const m = mount(paired);
    m.block().on.ask();
    m.block().on.open();
    net.calls[0]!.resolve({ opened: true, invited: 0, retrying: 0, skipped: [{ fixtureId: "f1", reason: "send_failed" }], payment: null });
    await vi.advanceTimersByTimeAsync(0);
    await answerRead(progress({ ageMs: 300, total: 2, sent: 0, failed: 2, left: 0, problems: [{ kind: "not_delivered", fixtureId: "f1", boardNo: 1, player: "White 1", closesAt: iso(NOW + 600_000) }] }));
    expect(m.popup()?.progress.problems).toHaveLength(1);
  });

  it("a paid open: the receipt makes way for it too", async () => {
    const quote = quoteOf({ size: 16 });
    const m = mount(paired);
    m.block().on.ask();
    m.block().on.open();
    net.calls[0]!.reject(new ApiV1Error("unpaid", 402, ONLINE_PACKAGE_CODES.unpaid, { quote, next: null, invitable: 1 }));
    await vi.advanceTimersByTimeAsync(0);
    expect(m.popup()).toBeNull();
    const receipt = propsOf(m.receipt()!) as unknown as { onPay(b: unknown): Promise<void> };
    void receipt.onPay({ size: 16, expectedOwed: quote.owed });
    await vi.advanceTimersByTimeAsync(1_000);
    await answerRead(progress({ ageMs: 800 }));
    expect([m.receipt() === undefined, m.popup()?.progress.sent]).toEqual([true, 57]);
  });

  it("after a reload mid-send the line is back without the pop-up; a viewer is never asked for", async () => {
    const m = mount(opened);
    await answerRead(progress());
    expect([m.popup(), m.line()?.progress.sent]).toEqual([null, 57]);
    net.calls.length = 0;
    mount(opened, false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(net.calls.filter((c) => c.url === READ).length, "the organiser's line keeps reading, the viewer's panel adds none").toBe(1);
  });

  /** The one check-in closes this long after the press. Short, because the panel draws itself again at every half second of it. */
  const CLOSES = 120_000;
  /** As long again: room for reads that should have stopped to show themselves. */
  const PAST_THE_END = 2 * CLOSES;
  /** The server, answering every read by itself: the press was made at `NOW`. */
  const serve = (p: () => Partial<InviteProgress>) => {
    net.read = () => progress({ ageMs: Date.now() - NOW, groups: [group({ closesAt: iso(NOW + CLOSES) })], ...p() });
  };

  it("finished and left open, it reads at the line's pace until the check-ins have closed, then never again", async () => {
    serve(() => (Date.now() === NOW ? {} : { sent: 128, left: 0 }));
    const m = mount(opened);
    await vi.advanceTimersByTimeAsync(0);
    m.line()!.onShow();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(m.popup()?.progress.left).toBe(0);
    expect(reads(), "one as the round came up, one with the pop-up up").toHaveLength(2);
    await vi.advanceTimersByTimeAsync(PAST_THE_END);
    // Every 10 s from 3 s: 13, 23, ... The first at or past 120 s is the twelfth.
    expect(reads()).toHaveLength(2 + 12);
    expect(m.popup(), "it stays until it is closed").not.toBeNull();
  });

  it("reads that keep failing slow down, say so, and stop at the last deadline", async () => {
    serve(() => ({}));
    const m = mount(opened);
    await vi.advanceTimersByTimeAsync(0);
    net.read = () => { throw new TypeError("Failed to fetch"); };
    await vi.advanceTimersByTimeAsync(20_000);
    expect([reads().length, m.line()?.stale]).toEqual([3, false]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect([reads().length, m.line()?.stale]).toEqual([4, true]);
    await vi.advanceTimersByTimeAsync(PAST_THE_END);
    // Then every 30 s: at 60, 90 and 120, the deadline.
    expect([reads().length, m.line()?.stale]).toEqual([4 + 3, true]);
  });

  it("a read that never answers is given up after fifteen seconds, and counts as one that failed", async () => {
    serve(() => ({}));
    const m = mount(opened);
    await vi.advanceTimersByTimeAsync(0);
    // The browser's own timeout runs on a real clock, which the faked one never reaches: the same thing on the faked one.
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException("timed out", "TimeoutError")), ms);
      return c.signal;
    });
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason))));
    net.real = true;
    // Asked at 10, 30 and 50 s, given up at 25, 45 and 65: the polls in between find a read still out.
    await vi.advanceTimersByTimeAsync(64_999);
    expect([reads().length, m.line()?.stale]).toEqual([4, false]);
    await vi.advanceTimersByTimeAsync(1);
    expect([reads().length, m.line()?.stale]).toEqual([4, true]);
  });

  it("a press that leaves the file while its pop-up is up takes the pop-up with it, and nothing more is read", async () => {
    serve(() => (Date.now() === NOW ? {} : { pressedAt: null, ageMs: 0, total: 0, sent: 0, left: 0, groups: [] }));
    const m = mount(opened);
    await vi.advanceTimersByTimeAsync(0);
    m.line()!.onShow();
    expect(m.popup()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([m.popup(), reads().length]).toEqual([null, 2]);
  });

  const failed = en["runsheet.round.err.failed"]!;
  const lostOpen = async (m: ReturnType<typeof mount>) => {
    m.block().on.ask();
    m.block().on.open();
    net.calls[0]!.reject(new TypeError("Failed to fetch"));
    await vi.advanceTimersByTimeAsync(0);
  };

  it("a lost connection is settled by one read before the round is said not to have opened", async () => {
    const m = mount(paired);
    await lostOpen(m);
    expect([reads().length, m.block().state.busy], "asked at once, and nobody is told anything yet").toEqual([1, { kind: "open" }]);
    expect(m.markup()).not.toContain(failed);
    await answerRead(progress({ ageMs: 0 }));
    expect([m.block().state.confirming, m.block().state.busy]).toEqual([false, null]);
    await answerRead(progress({ ageMs: 0 }));
    expect(m.popup()?.progress.sent, "the round is open: its progress stands up").toBe(57);
    expect(m.markup()).not.toContain(failed);
    expect(onChanged).toHaveBeenCalled();
  });

  it("no press on file, or no answer to that read either, and the round could not be opened", async () => {
    for (const answer of [() => reads()[0]!.resolve(progress({ ageMs: 60_000 })), () => reads()[0]!.reject(new TypeError("Failed to fetch")), () => undefined]) {
      net.calls.length = 0;
      const m = mount(paired);
      await lostOpen(m);
      answer();
      await vi.advanceTimersByTimeAsync(LANDED_READ_MS);
      expect(m.block().state.busy).toBeNull();
      expect(m.markup()).toContain(failed);
      expect(m.popup()).toBeNull();
    }
  });

  it("this press's own refusal is told even when another organiser's press has closed its confirmation", async () => {
    const m = mount(paired);
    m.block().on.ask();
    m.block().on.open();
    await vi.advanceTimersByTimeAsync(1_000);
    await answerRead(progress({ ageMs: 700 }));
    expect(m.popup()).not.toBeNull();
    net.calls[0]!.reject(new ApiV1Error("changed", 409, "ROUND_CHANGED"));
    await vi.advanceTimersByTimeAsync(0);
    expect(m.markup()).toContain(en["runsheet.round.err.roundChanged"]!);
  });
});
