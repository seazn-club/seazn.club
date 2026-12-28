// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): the open page at
// `/watch/<code>`, driven through the no-DOM `renderIsland` harness with a fake clock and a fake server, and read as the markup it draws. The
// link is often opened BEFORE the stream starts, so most of this is what an open page does by itself.
//
// Expected words are the owner's brief and the English dictionary's, typed here. The player is a stand-in; its own behaviour is the video
// island's. Sport: not applicable (names and ids).
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import enPublic from "@/dictionaries/en/public.json";
import { SEAZN_RECORDING_SHOWN_BY_MS } from "@/components/public-site/match-centre/seazn-video-hold";
import { seaznVideoLabels } from "@/components/public-site/match-centre/seazn-video-labels";
import type { WatchedStream } from "@/lib/quick-match-watch";

const player = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("next/dynamic", () => ({
  default: () => function Player(props: Record<string, unknown>) {
    player.props.push(props);
    return <div data-testid="the-player" data-fixture={String(props.fixtureId)} />;
  },
}));
import { QuickMatchWatch, type QuickMatchWatchProps } from "../watch-view";

const CODE = "Ab3-_xYz0123456789QrSt";
const BASE = `/watch/${CODE}/stream` as const;
const REPORT = `mailto:help@seazn.example?subject=Video%20report%3A%20https%3A%2F%2Fseazn.example%2Fwatch%2F${CODE}`;
const SEC = 1000;
const MIN = 60 * SEC;
const M1 = { fixtureId: "00000000-0000-4000-8000-000000000001", home: "Ravi", away: "Bartholomew-Featherstonehaugh" };
const M2 = { fixtureId: "00000000-0000-4000-8000-000000000002", home: "Mia", away: "Noor" };
const WAITING: WatchedStream = { step: "waiting", match: null, earlier: false, replays: [] };
const at = (step: WatchedStream["step"], match: WatchedStream["match"] = M1, earlier = false): WatchedStream => ({ step, match, earlier, replays: [] });

type Refusal = { status: number; code?: string; headers?: Record<string, string>; html?: boolean };
let server: WatchedStream | Refusal | "offline";
let asked: { url: string; at: number }[];
let page: EventTarget & { hidden: boolean; activeElement: object | null };
let focused: number;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-28T10:00:00.000Z") });
  page = Object.assign(new EventTarget(), { hidden: false, activeElement: null });
  focused = 0;
  vi.stubGlobal("document", page);
  player.props.length = 0;
  asked = [];
  server = WAITING;
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push({ url, at: Date.now() });
    if (server === "offline") throw new TypeError(`Failed to fetch ${url}`);
    if ("step" in server) return new Response(JSON.stringify({ ok: true, data: server }));
    if (server.html) return new Response("<html>not found</html>", { status: server.status });
    return new Response(JSON.stringify({ ok: false, error: "x", ...(server.code ? { code: server.code } : {}) }), { status: server.status, headers: server.headers });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

type View = ReturnType<typeof renderIsland<QuickMatchWatchProps>>;
const open = (initial: WatchedStream = WAITING): View =>
  renderIsland<QuickMatchWatchProps>(QuickMatchWatch, { base: BASE, initial, reportHref: REPORT, videoLabels: seaznVideoLabels(enPublic) }, undefined, { clientMount: true });
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const html = (v: View): string => renderToStaticMarkup(v.tree()[0] ?? null);
const said = (v: View): string => html(v).replace(/<p role="status"[^>]*>[^<]*<\/p>/, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const announced = (v: View): string => /<p role="status"[^>]*>([^<]*)<\/p>/.exec(html(v))![1]!;
const heading = (v: View): string[] => [...html(v).matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
const plays = (v: View): boolean => html(v).includes('data-testid="the-player"');
const show = (on: boolean) => {
  page.hidden = !on;
  page.dispatchEvent(new Event("visibilitychange"));
};

describe("replays of several matches", () => {
  it("a button for each, the newest first and playing; the same two sides are told apart by a number; a tap plays that one", async () => {
    const again = { ...M1, fixtureId: "00000000-0000-4000-8000-00000000000a" };
    const v = open({ ...at("replay", again), replays: [again, M1] });
    const names = `Ravi v ${M1.away}`;
    const pills = () => [...html(v).matchAll(/aria-pressed="(true|false)"[^>]*>([^<]+)</g)].map((m) => [m[2], m[1]]);
    expect(pills()).toEqual([[`${names} (2)`, "true"], [`${names} (1)`, "false"]]);
    const older = v.tree().find((el) => (el.props as Record<string, unknown>)["aria-pressed"] === false)!;
    (older.props as { onClick: () => void }).onClick();
    await pass(0);
    expect(pills()).toEqual([[`${names} (2)`, "false"], [`${names} (1)`, "true"]]);
    expect(player.props.at(-1)).toMatchObject({ fixtureId: M1.fixtureId });
    v.unmount();
  });

  it("a chosen replay holds until the next stream, and then the newest one plays", async () => {
    const other = { ...M1, fixtureId: "00000000-0000-4000-8000-00000000000a" };
    const over = { ...at("replay", other), replays: [other, M1] };
    const v = open(over);
    const older = v.tree().find((el) => (el.props as Record<string, unknown>)["aria-pressed"] === false)!;
    (older.props as { onClick: () => void }).onClick();
    await pass(0);
    html(v);
    expect(player.props.at(-1), "PREMISE: the older one plays").toMatchObject({ fixtureId: M1.fixtureId });
    server = { ...at("live", other), replays: [other, M1] };
    await pass(16_000);
    server = over;
    await pass(16_000);
    expect(html(v)).toContain('data-step="replay"');
    html(v);
    expect(player.props.at(-1)).toMatchObject({ fixtureId: other.fixtureId });
    v.unmount();
  });
});

describe("each thing the link can show, in words a friend understands", () => {
  const ROWS: [WatchedStream, words: string[], heading: string, plays: boolean][] = [
    [WAITING, ["The stream has not started yet", "Keep this page open. The video starts here by itself."], "The stream has not started yet", false],
    [at("starting"), ["The stream is starting", "The video comes up here in a moment.", `Ravi v ${M1.away}`], "The stream is starting", false],
    [at("live"), ["Live now", `Ravi v ${M1.away}`, "Report this video"], `Ravi v ${M1.away}`, true],
    [at("preparing"), ["The replay is on its way", "It appears here when it is ready.", `Ravi v ${M1.away}`, "Report this video"], `Ravi v ${M1.away}`, true],
    [at("preparing", M1, true), ["The replay is on its way", "This video is from the earlier stream. The new one appears here when it is ready."], `Ravi v ${M1.away}`, true],
    [at("replay"), ["Replay", `Ravi v ${M1.away}`, "Report this video"], `Ravi v ${M1.away}`, true],
    [at("over", null), ["There is no video to watch", "The stream has ended and left no replay."], "There is no video to watch", false],
    [at("live", { ...M1, away: null }), ["Live now"], "Live now", true],
  ];
  it("one heading each, the names only where there is a match with two sides, the report link only where there is a video (counted)", () => {
    let checked = 0;
    for (const [state, words, title, hasPlayer] of ROWS) {
      const v = open(state);
      for (const w of words) expect(said(v), state.step).toContain(w);
      expect(heading(v), state.step).toEqual([title]);
      expect(plays(v), state.step).toBe(hasPlayer);
      expect(html(v).includes("Report this video"), state.step).toBe(hasPlayer);
      if (state.match?.away == null) expect(said(v)).not.toContain(" v ");
      expect(announced(v), "nothing is read out over the page's own words").toBe("");
      expect(html(v), "no scoring, no stopping, no way to the quick match, and nothing that turns for hours").not.toMatch(/<button|\/q\/|animate-|Score|Stop/);
      v.unmount();
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("the player is the quick match page's own, on this link's address: the newest replay first, a live picture expected only on air", () => {
    const seen: Record<string, unknown>[] = [];
    for (const step of ["live", "preparing", "replay"] as const) {
      player.props.length = 0;
      const v = open(at(step));
      html(v);
      expect(player.props, step).toHaveLength(1);
      seen.push(player.props[0]!);
      v.unmount();
    }
    expect(seen.map((p) => [p.fixtureId, p.endpoint, p.startOnNewest, p.cfPlayer, p.reserve, p.liveExpected, p.holdUntil !== null])).toEqual([
      [M1.fixtureId, BASE, true, true, true, true, false],
      [M1.fixtureId, BASE, true, true, true, false, true],
      [M1.fixtureId, BASE, true, true, true, false, false],
    ]);
  });
});

describe("a page opened before the stream starts", () => {
  it("turns into the video by itself, then into the replay, saying each once and whose match it is; it never takes the focus", async () => {
    page.activeElement = { id: "somewhere" };
    const v = open();
    const trail: [string, string, boolean][] = [];
    for (const next of [WAITING, at("starting"), at("live"), at("preparing"), at("replay"), at("replay", M2), at("over", null), at("live", { ...M1, away: null })]) {
      server = next;
      await pass(15 * SEC);
      trail.push([announced(v), heading(v)[0]!, plays(v)]);
    }
    expect(trail).toEqual([
      ["", "The stream has not started yet", false],
      [`The stream is starting. Ravi v ${M1.away}`, "The stream is starting", false],
      [`Live now. Ravi v ${M1.away}`, `Ravi v ${M1.away}`, true],
      [`The replay is on its way. Ravi v ${M1.away}`, `Ravi v ${M1.away}`, true],
      [`Replay. Ravi v ${M1.away}`, `Ravi v ${M1.away}`, true],
      ["Replay. Mia v Noor", "Mia v Noor", true],
      ["There is no video to watch", "There is no video to watch", false],
      ["Live now", "Live now", true],
    ]);
    expect(asked.map((a) => a.url), "one address, this link's own").toEqual(Array(8).fill(BASE));
    expect(focused).toBe(0);
    v.unmount();
    await pass(10 * MIN);
    expect(asked, "a page that is gone asks nothing").toHaveLength(8);
  });

  it("the wait for a replay is counted from when it begins on this page, however long the page was open, and is the same until it ends", async () => {
    const v = open();
    show(false);
    await pass(60 * MIN);
    const waits: unknown[] = [];
    for (const match of [M1, M1, M2]) {
      server = at("preparing", match);
      if (page.hidden) show(true);
      await pass(waits.length === 0 ? 0 : 15 * SEC);
      html(v);
      const { fixtureId, holdUntil } = player.props.at(-1)!;
      expect(fixtureId).toBe(match.fixtureId);
      waits.push(Date.parse(String(holdUntil)));
    }
    const back = Date.now() - 30 * SEC;
    expect(waits, "the whole wait, not started again by a look, and the next match's own").toEqual([back + SEAZN_RECORDING_SHOWN_BY_MS, back + SEAZN_RECORDING_SHOWN_BY_MS, back + 30 * SEC + SEAZN_RECORDING_SHOWN_BY_MS]);
    v.unmount();
  });

  it("left open for hours with nothing on it slows down, and is as quick as at first once somebody comes back to it", async () => {
    const v = open();
    await pass(10 * MIN);
    const first = asked.length;
    expect(first, "every 15 seconds for ten minutes").toBe(40);
    await pass(50 * MIN);
    const hour = asked.length - first;
    expect(hour, "then every 30 seconds").toBe(100);
    await pass(5 * 60 * MIN);
    expect(asked.length - first - hour, "then once a minute").toBe(300);
    show(false);
    const hidden = asked.length;
    await pass(60 * MIN);
    expect(asked.length, "hidden: nothing").toBe(hidden);
    show(true);
    await pass(0);
    expect(asked.length, "shown again: at once").toBe(hidden + 1);
    await pass(MIN);
    expect(asked.length, "and every 15 seconds").toBe(hidden + 5);
    v.unmount();
  });

  it("a change starts the pace again", async () => {
    server = at("replay");
    const v = open(at("replay"));
    await pass(2 * 60 * MIN);
    const slow = asked.length;
    server = at("replay", M2);
    await pass(MIN);
    expect([asked.length - slow, heading(v)[0]]).toEqual([1, "Mia v Noor"]);
    await pass(MIN);
    expect(asked.length - slow, "15 seconds apart again").toBe(5);
    v.unmount();
  });

  it("told to wait, it waits as long as it was told", async () => {
    server = { status: 429, headers: { "retry-after": "120" } };
    const v = open();
    await pass(15 * SEC);
    expect(asked).toHaveLength(1);
    await pass(119 * SEC);
    expect(asked, "one second early").toHaveLength(1);
    server = at("live");
    await pass(SEC);
    expect(asked).toHaveLength(2);
    expect(heading(v)).toEqual([`Ravi v ${M1.away}`]);
    v.unmount();
  });
});

describe("when it cannot be read, and when it is gone", () => {
  it("no answer, a fault, an answer that is not one, and another server's 404 leave the screen as it was, and it keeps asking", async () => {
    const v = open(at("live"));
    let kept = 0;
    for (const bad of ["offline", { status: 503, code: "stream_unavailable" }, { status: 502, html: true }, { status: 404, html: true }, { status: 404 }, { step: "paused" } as unknown as WatchedStream] as const) {
      server = bad;
      await pass(15 * SEC);
      expect(plays(v), JSON.stringify(bad)).toBe(true);
      expect(announced(v)).toBe("");
      kept++;
    }
    expect(kept).toBe(6);
    expect(asked).toHaveLength(6);
    v.unmount();
  });

  it("the match is deleted while somebody watches: the video goes, the page says so, and asks no more", async () => {
    const v = open(at("live"));
    server = { status: 404, code: "not_available" };
    await pass(15 * SEC);
    expect(plays(v)).toBe(false);
    expect(heading(v)).toEqual(["This video is not available"]);
    expect(said(v)).toBe("This video is not available Check that you have the whole link. The match and its video may have been deleted.");
    expect(announced(v)).toBe("This video is not available");
    await pass(60 * MIN);
    show(false);
    show(true);
    await pass(60 * MIN);
    expect(asked).toHaveLength(1);
    v.unmount();
  });
});

describe("Report this video", () => {
  it("is the mail it was handed, and is kept out of a session recording: it carries the link", () => {
    const v = open(at("live"));
    const link = v.tree().find((el: ReactElement) => propsOf(el)["data-testid"] === "qm-watch-report")!;
    expect(propsOf(link).href).toBe(REPORT);
    expect(String(propsOf(link).className).split(" ")).toContain("ph-no-capture");
    const drawn = html(v);
    expect(drawn.split(CODE).length - 1, "the code is painted there and nowhere else").toBe(1);
    v.unmount();
  });
});
