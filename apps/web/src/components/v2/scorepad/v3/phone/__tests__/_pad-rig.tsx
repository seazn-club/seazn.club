// A phone pad under test: the REAL host over a real match, folded by the real engine on the pad and again on the server below (`_ledger.ts`), with a
// finger that goes through the glass first. Each test file mocks what a browser has and Node has not (`vi.mock`), above its own imports: see
// clock-board.test.tsx. A helper, not a suite.
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { resolveModuleClient } from "../../../module-client";
import { deviceLinkTransport } from "../../../transport";
import { ActivityPanel } from "../../activity";
import { DetailDock } from "../../detail-dock";
import { GuidedSheet } from "../../guided-sheet";
import { PadHostV3, type PadHostV3Props } from "../../pad-host";
import { SwapSheet } from "../../swap-sheet";
import { TileGrid } from "../../tile-grid";
import type { SkinDefV3, TileSpec } from "../../types";
import { ClockSheet } from "../clock-sheet";
import { KicksBoard } from "../kicks-board";
import { PhonePad, type PhonePadProps } from "../phone-pad";
import { PhoneSheet } from "../phone-sheet";
import { QuestionSheet } from "../question-sheet";
import { TapGuard } from "../tap-guard";
import { envelopeOf, ledger, type Spec } from "./_ledger";

export const plain = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
/** Every element with this attribute: its opening tag, and its text. Elements of one name do not nest here. */
export const all = (html: string, attribute: string, value: string) =>
  [...html.matchAll(new RegExp(`<(\\w+)([^>]*\\s${attribute}="${value}"[^>]*)>([\\s\\S]*?)</\\1>`, "g"))].map((m) => ({ tag: m[2]!, inside: m[3]!, text: plain(m[3]!) }));
export const one = (html: string, attribute: string, value: string) => {
  const found = all(html, attribute, value);
  expect(found, `one ${value}`).toHaveLength(1);
  return found[0]!;
};
export const keyIn = (html: string, id: string) => {
  const { tag, text, inside } = one(html, "data-key", id);
  return { text, inside, off: tag.includes('disabled=""') };
};
export const classes = (tag: string) => tag.match(/class="([^"]*)"/)![1]!.split(" ");

const DEEP = ["ClockBoard", "Clock", "Column", "SmallKey", "SquaresBoard", "Square", "ChoicesBoard", "Place", "Said", "ClockSheet", "PhoneNotice", "PhoneCard", "FollowUpSheet", "AnswerRow", "QuestionTitle", "KickRow"];
export const deep = (node: ReactNode): ReactElement[] => walk(node).flatMap((e) => (typeof e.type === "function" && DEEP.includes(e.type.name) && e.type !== ClockSheet ? [e, ...deep((e.type as (props: unknown) => ReactNode)(e.props))] : [e]));

/** What a test has to take down after itself, last first (`takeDown`). */
export const undo: (() => void)[] = [];
/** A pad that is taken down sends what it still holds, and needs its page until that is answered. */
export const takeDown = async (): Promise<void> => {
  for (const f of undo.splice(0).reverse()) f();
  if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(1_000);
};

const redraw = new Set<() => void>();
/** So much time goes by, and the page is drawn again. */
export const pass = async (ms: number) => {
  for (const step of [0, ms]) {
    await vi.advanceTimersByTimeAsync(step);
    redraw.forEach((f) => f());
  }
};
let mounts = 0;

export interface Match {
  sport?: string;
  skin: SkinDefV3;
  cfg: unknown;
  lineups: LineupPair;
  names: PadHostV3Props["entrantNames"];
  /** What the pad's own words call each side, and its players. Without them: Home and Away, and nobody has a name. */
  sideWords?: PadHostV3Props["sideWords"];
  personNames?: PadHostV3Props["personNames"];
  opened?: readonly Spec[];
  /** Which of those a player's report wrote, as the page tells the pad. */
  reportedSpan?: PadHostV3Props["reportedSpan"];
  /** The kind of stage it is played in. Without one it is no bracket. */
  stageKind?: PadHostV3Props["stageKind"];
  /** What was answered at Start and no entry holds yet. */
  picks?: Readonly<Record<string, string>>;
}
/** The host over a real match, with the server that folds what it sends. */
export async function mountHost({ sport = "football", skin, cfg, lineups, names, sideWords = {}, personNames, opened = [["core.start"]], reportedSpan, stageKind = null, picks }: Match) {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { event: undefined }));
  vi.stubGlobal("document", Object.assign(new EventTarget(), { activeElement: null, visibilityState: "visible", querySelectorAll: () => [] }));
  vi.stubGlobal("requestAnimationFrame", (draw: (now: number) => void) => setTimeout(() => draw(performance.now()), 16));
  vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  await vi.advanceTimersByTimeAsync(10_000);
  const engine = resolveModuleClient(sport, builtinModules.find((m) => m.key === sport)!.version);
  const server = ledger(engine, cfg, lineups, opened);
  const props: PadHostV3Props = {
    module: engine, cfg, stageKind, canOrganise: false, entrantNames: names, sideWords, personNames, fixtureId: "fx-1", lineups,
    identity: { recordedBy: null, deviceLinkId: "dl-1" }, transport: deviceLinkTransport("dl_secret", { fetchFn: server.fetchFn }), entitlements: {},
    initialEvents: server.rows.map(envelopeOf), queueDbName: `rig-${++mounts}`, skin, auth: { kind: "device_link", token: "dl_secret" },
    phone: { open: true, onBack: () => {}, picks }, reportedSpan,
  };
  let host = renderIsland<PadHostV3Props>(PadHostV3, props);
  undo.push(() => host.unmount());
  /** The page hands the pad the server's list again, as it does when another scorer has recorded something. */
  const refresh = async () => {
    host.rerender({ ...props, initialEvents: server.rows.map(envelopeOf) });
    await pass(0);
  };
  /** The page opens the pad, or closes it. */
  const show = (open: boolean) => host.rerender({ ...props, phone: { ...props.phone!, open } });
  /** The pad goes from the page, and a new one opens on the same queue. */
  const reopen = () => {
    host.unmount();
    return (host = renderIsland<PadHostV3Props>(PadHostV3, { ...props, initialEvents: server.rows.map(envelopeOf) }));
  };
  return { host, server, refresh, show, reopen };
}

/** The phone pad of that host. A press goes through the glass first, and the sheets that hold something between presses are drawn as the page does. */
export async function mount(match: Match) {
  const { server, refresh, show, reopen, ...first } = await mountHost(match);
  let { host } = first;
  const fromHost = () => propsOf(host.tree().find((e) => e.type === PhonePad)!) as unknown as PhonePadProps;
  const opened = () => renderIsland(PhonePad as (p: PhonePadProps) => ReactNode, fromHost());
  let pad = opened();
  const found = (type: unknown) => pad.tree().find((e) => e.type === type);
  const pane = () => renderIsland(TapGuard as (p: object) => ReactNode, {});
  let glass = { key: found(TapGuard)!.key, over: pane() };
  type Island = ReturnType<typeof renderIsland<Record<string, unknown>>>;
  const islandOf = (el: ReactElement): Island => renderIsland(el.type as (p: Record<string, unknown>) => ReactNode, propsOf(el));
  let inner: { name: string; island: Island } | null = null;
  /** The board that holds something between presses: how long its keys rest. */
  let kicks: Island | null = null;
  const cover = () => {
    pad.rerender(fromHost());
    const { key } = found(TapGuard)!;
    if (glass.key !== key) {
      glass.over.unmount();
      glass = { key, over: pane() };
    }
    const board = found(KicksBoard);
    if (board === undefined) kicks = (kicks?.unmount(), null);
    else if (kicks === null) kicks = islandOf(board);
    else kicks.rerender(propsOf(board));
    const el = found(ClockSheet) ?? found(GuidedSheet) ?? found(SwapSheet) ?? found(QuestionSheet) ?? found(DetailDock);
    // The next step of a sheet has a new glass and is the same sheet.
    const { title, of } = (found(PhoneSheet)?.props ?? {}) as { title?: string; of?: string };
    const name = `${title} ${of} ${el?.type === QuestionSheet ? el.key : ""}`;
    if (el !== undefined && inner?.name === name) return inner.island.rerender(propsOf(el));
    inner?.island.unmount();
    inner = el === undefined ? null : { name, island: islandOf(el) };
  };
  cover();
  redraw.add(cover);
  undo.push(() => (redraw.delete(cover), pad.unmount(), glass.over.unmount(), inner?.island.unmount(), kicks?.unmount()));
  await pass(400);
  /** The phone pad is not on the screen while this is done. */
  const without = async (meanwhile: () => Promise<void>) => {
    redraw.delete(cover);
    pad.unmount();
    inner = (inner?.island.unmount(), null);
    kicks = (kicks?.unmount(), null);
    await meanwhile();
    pad = opened();
    cover();
    redraw.add(cover);
    await pass(400);
  };
  /** The scorer goes back to the match page, and opens the pad again after so long. */
  const away = (ms: number) =>
    without(async () => {
      show(false);
      await pass(ms);
      show(true);
    });
  /** The phone is turned to the wide pad, a tile is tapped there, and it is turned back. `turn`: what the file's `usePhonePad` answers from then on. */
  const turned = (turn: (to: "wide" | "phone") => void, action: TileSpec["action"]) =>
    without(async () => {
      turn("wide");
      show(true);
      (propsOf(host.tree().find((e) => e.type === TileGrid)!).onAction as (action: TileSpec["action"]) => void)(action);
      await pass(1_000);
      turn("phone");
      show(true);
    });
  /** The page is loaded again after so long, or another page takes this one's place. */
  const reloaded = (ms: number) =>
    without(async () => {
      host = reopen();
      await pass(ms);
    });
  const elements = () => [...deep(pad.tree()[0]), ...deep(kicks?.tree()[0]), ...(inner?.island.tree() ?? [])];
  const button = (attribute: string, value: string) => elements().find((e) => e.type === "button" && String(propsOf(e)[attribute]) === value);
  const field = (attribute: string, value: string) => elements().find((e) => e.type === "input" && String(propsOf(e)[attribute]) === value)!;
  /** A finger on this button. */
  const tap = async (attribute: string, value: string) => {
    if (glass.over.tree().length === 0) {
      const el = button(attribute, value);
      expect(el, `${value} is on the screen`).toBeDefined();
      if (propsOf(el!).disabled !== true) (propsOf(el!).onClick as () => void)();
    }
    await pass(0);
  };
  const html = () => renderToStaticMarkup(pad.tree()[0]!);
  return {
    server, refresh, away, turned, reloaded, tap, html, fromHost,
    key: (id: string) => tap("data-key", id),
    /** The clock key, and then so many seconds. */
    async clock(seconds: number) {
      await tap("data-key", "clock");
      await pass(seconds * 1000);
    },
    async confirm() {
      await pass(400);
      await tap("data-role", "sheet-confirm");
    },
    /** A tap beside the open sheet. */
    async outside() {
      (propsOf(found(PhoneSheet)!).onDismiss as () => void)();
      await pass(400);
    },
    /** A tap on one of the two buttons of the bar. */
    async bar(name: "onDetails" | "onActivity") {
      (propsOf(elements().find((e) => propsOf(e)[name] !== undefined)!)[name] as () => void)();
      await pass(400);
    },
    /** A tap on the mark of an entry that lacks something, in the open Activity. */
    async amend(id: string) {
      (propsOf(elements().find((e) => e.type === ActivityPanel)!).onAmend as (id: string) => void)(id);
      await pass(400);
    },
    /** Writes this in a field of the open sheet, and reads what is in one. */
    async type(attribute: string, value: string, text: string) {
      (propsOf(field(attribute, value)).onChange as (event: unknown) => void)({ target: { value: text } });
      await pass(0);
    },
    typed: (attribute: string, value: string) => propsOf(field(attribute, value)).value as string,
    /** Who the open sheet offers, from the top. */
    people: () => elements().flatMap((e) => (typeof propsOf(e)["data-candidate-id"] === "string" ? [propsOf(e)["data-candidate-id"] as string] : [])),
    /** This name in the open sheet. */
    option: (person: string) => button("data-candidate-id", person),
    has: (attribute: string, value: string) => button(attribute, value) !== undefined,
    off: (attribute: string, value: string) => propsOf(button(attribute, value)!).disabled === true,
    /** The elements of the board of a shoot-out as they are now, and not as they are first drawn. */
    kicks: () => deep(kicks?.tree()[0]),
    /** The open sheet's title, and whose it is. */
    sheet: () => {
      const open = found(PhoneSheet);
      return open === undefined ? null : [propsOf(open).title, propsOf(open).of].filter((part) => part !== undefined).join(" / ");
    },
    /** What the open sheet holds, as it is drawn. */
    inner: () => renderToStaticMarkup(inner!.island.tree()[0]!),
    face: () => one(html(), "data-role", "phone-clock-digits").text,
    corrected: () => one(renderToStaticMarkup(inner!.island.tree()[0]!), "data-role", "phone-clock-corrected").text,
    /** What the correction says about the steps that are off. */
    saysWhy: () => plain(renderToStaticMarkup(inner!.island.tree()[0]!).match(/<p aria-live="polite"[^>]*>([\s\S]*?)<\/p>/)![1]!),
    /** More's own rows in their order, and the types its forms are for. */
    more: () => ({ rows: elements().flatMap((e) => (typeof propsOf(e)["data-more"] === "string" ? [propsOf(e)["data-more"] as string] : [])), forms: fromHost().moreActions.map(({ type }) => type) }),
    sent: () => server.posts.map(({ type, payload }) => ({ type, payload })),
  };
}
