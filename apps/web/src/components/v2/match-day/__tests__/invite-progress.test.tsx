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
import type { InviteProgress, InviteProgressGroup } from "@/lib/invite-progress";
import type { MatchDayOnlineRound } from "@/lib/match-day/types";
import { messages } from "@/lib/messages";
import { ONLINE_PACKAGE_CODES } from "@/lib/online-chess-package";
import type { OpenRoundView } from "@/lib/open-round";
import type { MatchDayCtx } from "../court-focus";
import { InviteProgressDialog, InviteProgressLine } from "../invite-progress";
import { CheckinHero, OpenRoundBlockView, RoundFocus, type RoundFocusProps } from "../round-focus";
import { OpenPayReceipt } from "../../online-chess/open-pay-receipt";
import { openNoticeText } from "../../desk/open-round-control";
import enUi from "@/dictionaries/en/ui.json";
import { checkinRound, iso, NOW, round } from "./_online-fixtures";

type Call = { url: string; json?: unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const net = vi.hoisted(() => ({ calls: [] as Call[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string, options?: { json?: unknown }) => new Promise((resolve, reject) => net.calls.push({ url, json: options?.json, resolve, reject })),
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

/** A browser as far as the polling and the pop-up's focus need one; the timers are vitest's own fake ones. */
let focused: string[] = [];
beforeEach(() => {
  net.calls.length = 0;
  focused = [];
  vi.useFakeTimers({ now: NOW });
  const body = {};
  vi.stubGlobal("window", { setInterval: (fn: () => void, ms: number) => setInterval(fn, ms), clearInterval: (id: never) => clearInterval(id) });
  vi.stubGlobal("document", {
    visibilityState: "visible", addEventListener: () => undefined, removeEventListener: () => undefined, body, activeElement: body,
    getElementById: (id: string) => ({ focus: () => focused.push(id) }),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("InviteProgressDialog", () => {
  /** What the pop-up says, read off its own tree at the faked clock. */
  const drawn = (p: InviteProgress) => {
    const ui = renderIsland(InviteProgressDialog, { progress: p, round: 1, onClose: () => undefined });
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
    const at = { fixtureId: "f7", boardNo: 7 };
    const d = drawn(progress({
      delayed: true,
      problems: [
        { kind: "bounced", ...at, player: "Asha Rao" },
        { kind: "not_delivered", ...at, player: "Noor Aziz" },
        { kind: "lichess_unlinked", ...at, player: null },
        { kind: "lichess_reconnect", ...at, player: null },
      ],
    }));
    expect(d.problems.map((e) => [propsOf(e).title, propsOf(e).children])).toEqual([
      [P("delayed"), undefined],
      [P("problem.bounced", { board: 7, player: "Asha Rao" }), P("problem.bouncedTodo")],
      [P("problem.notDelivered", { board: 7, player: "Noor Aziz" }), P("problem.notDeliveredTodo")],
      [P("problem.lichess", { board: 7 }), P("problem.lichessLinkTodo")],
      [P("problem.lichess", { board: 7 }), P("problem.lichessReconnectTodo")],
    ]);
  });

  it("a screen reader hears the total at each quarter and at the end, not at every email", () => {
    const ui = renderIsland(InviteProgressDialog, { progress: progress({ sent: 33, left: 95 }), round: 1, onClose: () => undefined });
    const said = () => textOf(ui.tree().find((e) => propsOf(e).role === "status")!);
    const heard = [33, 40, 63, 64, 90, 128].map((sent) => {
      ui.rerender({ progress: progress({ sent, left: 128 - sent }), round: 1, onClose: () => undefined });
      return said();
    });
    const of = (sent: number) => pl("matchDay.progress.sent", 128, { sent });
    expect(heard).toEqual([of(33), of(33), of(33), of(64), of(64), pl("matchDay.progress.allSent", 128)]);
  });
});

describe("the round panel's line and the open's answer, beside the pop-up", () => {
  const html = (node: ReactNode) => renderToStaticMarkup(<DictProvider dict={enUi as unknown as Dict} locale="en">{node}</DictProvider>);

  it("the line stands while an email is left, and says when sending has stopped", () => {
    expect(html(<InviteProgressLine progress={progress()} onShow={() => undefined} />)).toContain(`>${P("line", { sent: 57, total: 128 })}<`);
    expect(html(<InviteProgressLine progress={progress({ dailyLimit: true })} onShow={() => undefined} />)).toContain(`>${P("lineStopped", { sent: 57, total: 128 })}<`);
    expect(html(<InviteProgressLine progress={progress({ sent: 128, left: 0 })} onShow={() => undefined} />)).toBe("");
  });

  it("the open's answer leaves the counting to the line, then counts what was sent; a board skipped is named throughout", () => {
    const answer = { kind: "answered" as const, result: { opened: true as const, invited: 17, retrying: 111, skipped: [{ fixtureId: "f1", reason: "lichess_unlinked" as const }], payment: null } };
    const say = (live: { sent: number; left: number } | null) => openNoticeText(answer, VIEW, t as never, pl as never, live);
    const [skipped] = say(progress());
    expect(say(progress())).toHaveLength(1);
    expect(skipped).toContain(en["externalPlay.openRound.skipped.lichessUnlinked"]);
    expect(say(progress({ sent: 128, left: 0 }))).toEqual([pl("externalPlay.openRound.invited", 128), skipped]);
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
      popup: () => { const e = find(InviteProgressDialog); return e === undefined ? null : (propsOf(e) as unknown as { progress: InviteProgress; onClose(): void }); },
      line: () => { const e = (propsOf(find(CheckinHero)!).invites || null) as { props: { progress: InviteProgress; onShow(): void } } | null; return e === null ? null : e.props; },
    };
  };
  const READ = "/api/v1/stages/stage-1/open-round?roundNo=3";
  const reads = () => net.calls.filter((c) => c.url === READ);
  const answerRead = async (p: InviteProgress) => { reads().at(-1)!.resolve(p); await vi.advanceTimersByTimeAsync(0); };

  beforeEach(() => onChanged.mockReset());

  it("stands up while the open is still sending, survives Close and Show progress, and stops reading once every email is out and it is closed", async () => {
    const m = mount(paired);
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
    expect(m.line()?.progress.left).toBe(125);
    m.line()!.onShow();
    expect(m.popup()).not.toBeNull();

    await vi.advanceTimersByTimeAsync(3_000);
    await answerRead(progress({ sent: 128, left: 0 }));
    expect(m.popup()?.progress.left, "it stays up to say so").toBe(0);
    m.popup()!.onClose();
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
    await answerRead(progress({ ageMs: 300, total: 2, sent: 0, failed: 2, left: 0, problems: [{ kind: "not_delivered", fixtureId: "f1", boardNo: 1, player: "White 1" }] }));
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
});
