// Online knockout extra games (spec docs/superpowers/specs/2026-12-22-online-knockout-tiebreak-games-design.md): what the room says between
// two games of a drawn match, above the board of the next one, and once it is decided. Real dictionaries, the real Screen and reducer state;
// the sentences expected here are the owner-approved ones, typed out. The flow (the press, the camera, the time limit) is
// room-shell-flow.test.tsx's; what a browser paints at 320, 768 and 1280 is the walkthrough's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { DictProvider, usePlural, useT } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import { t as translate } from "@/lib/i18n-runtime";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { ExtraGameCard } from "../extra-game-card";
import { extraHeadline } from "../game-over";
import { Screen } from "../room-shell";
import { initialRoomState, type RoomState } from "../room-state";
import { roomScreen } from "../room-screen";
import type { RoomT } from "../room-copy";
import type { RoomGame, RoomResult, RoomSnapshot } from "../room-snapshot";

const LOCALES = { en, es, fr, nl } as const;
type Locale = keyof typeof LOCALES;
type Extra = NonNullable<RoomSnapshot["extra"]>;
const T0 = Date.parse("2026-12-22T19:00:00.000Z");
const tOf = (locale: Locale): RoomT => (key, vars) => translate(LOCALES[locale] as unknown as Dict, key, vars);
const tEn = tOf("en");
/** What a person reads: the tags gone, the entities back. */
const words = (html: string) => html.replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
const tagOf = (html: string, id: string) => new RegExp(`<[^>]*data-testid="${id}"[^>]*>`).exec(html)?.[0] ?? null;
const orderOf = (html: string, id: string) => Number(/(?:^|[\s"])order-(\d+)(?=[\s"])/.exec(tagOf(html, id) ?? "")?.[1] ?? NaN);

const DRAW1 = { no: 1, clock: "10+5", outcome: "draw" as const };
const DRAW2 = { no: 2, clock: "5+3", outcome: "draw" as const };
const DRAW3 = { no: 3, clock: "3+2", outcome: "draw" as const };
const extra = (over: Partial<Extra> = {}): Extra => ({
  gameNo: 2,
  of: 2,
  clock: { limitSeconds: 300, incrementSeconds: 3 },
  yourColour: "black",
  readyBy: new Date(T0 + 5 * 60_000).toISOString(),
  youReady: false,
  opponentReady: false,
  state: "waiting",
  decidedBy: null,
  games: [DRAW1],
  ...over,
});
const GAME: RoomGame = {
  gameId: "g2",
  moves: ["e2e4", "e7e5"],
  fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
  lastMove: ["e7", "e5"],
  turn: "white",
  whiteMs: 282_000,
  blackMs: 297_000,
  clockAsOf: new Date(T0).toISOString(),
  clockRunning: true,
  drawOfferBy: null,
  over: false,
};
function snap(over: Partial<RoomSnapshot> = {}): RoomSnapshot {
  return {
    gameNo: 2,
    extra: extra(),
    fixtureId: "f1",
    serverNow: new Date(T0).toISOString(),
    phase: "closed",
    scheduledAt: null,
    roundOpenedAt: null,
    opensAt: null,
    deadline: null,
    links: { fixture: "/fx", standings: "/st" },
    meta: { divisionName: "Open Rapid", roundNo: 3, boardNo: 2, limitSeconds: 300, incrementSeconds: 3 },
    orgSlug: "org",
    you: { colour: "black", name: "Meena Rao", checkedIn: true },
    opponent: { colour: "white", name: "Ravi Shah", checkedIn: true },
    cameraPolicy: "off",
    opponentCamera: null,
    ownParticipantId: null,
    frozen: null,
    canAct: false,
    otherAccount: null,
    account: { state: "ok" },
    onlineChessOff: false,
    boardClosed: false,
    creation: null,
    game: null,
    held: false,
    result: null,
    watchUrl: null,
    heldUntil: null,
    realtime: null,
    ...over,
  };
}

const WON: RoomResult = { outcome: "won", method: null, score: "1–0" };

type CardProps = Parameters<typeof ExtraGameCard>[0];
const card = (over: Partial<CardProps> = {}, locale: Locale = "en") =>
  renderToStaticMarkup(
    <ExtraGameCard
      extra={extra()}
      you="Meena Rao"
      opponent="Ravi Shah"
      leftMs={272_000}
      pressed={false}
      refusal={null}
      checking={false}
      failed={false}
      seatWaitS={null}
      onReady={() => {}}
      onReload={() => {}}
      t={tOf(locale)}
      {...over}
    />,
  );

describe("the card between two games", () => {
  it("before the press: what happened, the clock, the colour, the button, and the time left to press it", () => {
    const html = card();
    const text = words(html);
    expect(text).toContain("It's a draw. You both play an extra game.");
    expect(text).toContain("A knockout needs a winner. Stay here, there is no new check-in.");
    expect(text).toContain("Clock 5+3");
    expect(text).toContain("You play Black");
    expect(text).toContain("Press it within 4:32. If only one of you is ready by then, that player wins the match.");
    expect(tagOf(html, "room-extra-ready")).not.toContain("disabled=");
    expect(tagOf(html, "room-extra-ready")).toMatch(/\bw-full\b/);
    expect(tagOf(html, "room-extra-ready")).toMatch(/\bmin-h-1[1-9]\b/); // 44px or more
  });

  it("the next draw says so, and the other colour is the other colour", () => {
    const text = words(card({ extra: extra({ gameNo: 3, yourColour: "white", clock: { limitSeconds: 180, incrementSeconds: 2 } }) }));
    expect(text).toContain("Another draw. You both play one more game.");
    expect(text).toContain("Clock 3+2");
    expect(text).toContain("You play White");
  });

  it("before the page has a clock of its own no time is promised", () => {
    expect(words(card({ leftMs: null }))).not.toContain("Press it within");
  });

  it("pressed: who is ready, what happens next, and no button left to press", () => {
    const html = card({ extra: extra({ youReady: true }), leftMs: 185_000, pressed: true });
    const text = words(html);
    expect(text).toContain("You're ready. Waiting for Ravi.");
    expect(text).toContain("The game starts as soon as Ravi is ready. If Ravi isn't ready in 3:05, you win the match.");
    expect(tagOf(html, "room-extra-you")).toContain('data-ready="true"');
    expect(tagOf(html, "room-extra-opponent")).toContain('data-ready="false"');
    expect(text).toMatch(/Meena \(you\)Ready.*RaviNot ready yet/);
    expect(tagOf(html, "room-extra-ready")).toBeNull();
  });

  it("the other player ready first: the player sees that, and still has the button", () => {
    const html = card({ extra: extra({ opponentReady: true }) });
    expect(tagOf(html, "room-extra-opponent")).toContain('data-ready="true"');
    expect(tagOf(html, "room-extra-you")).toContain('data-ready="false"');
    expect(tagOf(html, "room-extra-ready")).not.toBeNull();
  });

  it("the time is up: one moment, for both; the button stays only for a press that came in time and is still being checked", () => {
    const never = card({ leftMs: 0 });
    expect(words(never)).toContain("Time is up. One moment.");
    expect(words(never)).not.toContain("Press it within");
    expect(tagOf(never, "room-extra-ready")).toBeNull();
    expect(words(card({ leftMs: -3_000, extra: extra({ youReady: true }) }))).toContain("Time is up. One moment.");
    expect(tagOf(card({ leftMs: -3_000, pressed: true, refusal: "camera" }), "room-extra-ready")).not.toBeNull();
  });

  it("why a press was not taken, beside the button that stays: each in words that name no check-in", () => {
    const said = {
      camera: "This division plays with cameras on. Allow camera access in your browser, then try again.",
      cameraBlocked: "Your browser is blocking your camera",
      videoDown: "Video is unavailable right now",
      other: "That didn't go through. Try again.",
    } as const;
    for (const [refusal, sentence] of Object.entries(said)) {
      const html = card({ refusal: refusal as keyof typeof said, pressed: true });
      expect(words(html), refusal).toContain(sentence);
      expect(tagOf(html, "room-extra-refusal"), refusal).toContain(`data-reason="${refusal}"`);
      expect(tagOf(html, "room-extra-ready"), refusal).not.toContain("disabled=");
      expect(tagOf(html, "room-extra-reload") !== null, `${refusal}: only a reload cures a blocked camera`).toBe(refusal === "cameraBlocked");
    }
    expect(words(card({ failed: true, pressed: true }))).toContain("That didn't go through. Try again.");
    expect(words(card({ checking: true, pressed: true }))).toContain("Checking your camera…");
  });

  it("asked too often: the button is never shut, because a tap counts from its arrival; how long the page waits is said once the player has pressed", () => {
    const html = card({ seatWaitS: 12, pressed: true, failed: true });
    expect(tagOf(html, "room-extra-ready")).not.toContain("disabled");
    expect(words(html)).toContain("Try again in 12 s");
    expect(words(html)).not.toContain("That didn't go through");
    expect(words(card({ seatWaitS: 12 })), "a wait of the page's own camera calls is not the player's").not.toContain("Try again in 12 s");
  });
});

/** The real screen decision and the real Screen over a state the reducer can hold. */
function ScreenAs({ state }: { state: RoomState }) {
  const t = useT();
  const plural = usePlural();
  return <Screen {...screenProps(state)} t={t as never} plural={plural as never} />;
}
const noop = async () => null;
const screenProps = (state: RoomState) => ({
  screen: roomScreen(state),
  state,
  room: { state, refresh: noop, claim: noop, ready: () => {}, act: noop, clockZero: noop, subscribed: false, seatWaitS: null } as never,
  camera: { status: "live" as const, stream: null, enable: () => undefined },
  busy: false,
  tryAgain: () => {},
  relinkHref: "/x",
  locale: "en",
});
const paint = (state: RoomState, locale: Locale = "en") =>
  renderToStaticMarkup(
    <DictProvider dict={LOCALES[locale] as unknown as Dict} locale={locale}>
      <ScreenAs state={state} />
    </DictProvider>,
  );
const at = (over: Partial<RoomSnapshot> = {}, patch: Partial<RoomState> = {}): RoomState => ({ ...initialRoomState(snap(over), T0), ...patch });
const LAST = { game: { ...GAME, gameId: "g1", over: true }, you: "white" as const };

describe("the room between two games", () => {
  it("on a phone the card is above the board, which keeps the drawn game's last position; the camera and its notice are under it", () => {
    const html = paint(at({ cameraPolicy: "required" }, { last: LAST }));
    expect([orderOf(html, "room-extra-card"), orderOf(html, "room-board"), orderOf(html, "room-tile-strip")]).toEqual([2, 3, 6]);
    expect(tagOf(html, "room-board")).toContain('data-game="last"');
    expect(html).toContain('data-testid="room-camera-notice"');
    // From md the board is the wide column and the card the side one.
    expect(tagOf(html, "room-extra")).toContain("md:grid-cols-[minmax(0,1fr)_288px]");
  });

  it("a press is never met with silence: the camera is being looked at, or the room has stopped asking and says so", () => {
    const starting = { seated: false as const, reason: "camera_starting" as const, participant: null };
    const state = at({ cameraPolicy: "required" }, { seat: starting, press: { gameNo: 2, state: "answered" } });
    const as = (over: { checkingCamera?: boolean; startBudgetSpent?: boolean }) =>
      words(renderToStaticMarkup(<Screen {...screenProps(state)} {...over} t={tEn} plural={((k: string) => k) as never} />));
    expect(as({ checkingCamera: true })).toContain("Checking your camera…");
    expect(as({ startBudgetSpent: true })).toContain("That didn't go through. Try again.");
  });

  it("a press answered with a seat and no 'ready' (its check took too long) is said to have failed, while the player can still press", async () => {
    vi.useFakeTimers();
    const shown = async (state: RoomState, at: number) => {
      vi.setSystemTime(at);
      const island = renderIsland(Screen, { ...screenProps(state), t: tEn, plural: ((k: string) => k) as never });
      await vi.advanceTimersByTimeAsync(0);
      const props = propsOf(walk(island.tree()).find((e) => e.type === ExtraGameCard)!) as unknown as CardProps;
      island.unmount();
      return words(renderToStaticMarkup(<ExtraGameCard {...props} />));
    };
    const seat = { seated: true as const, participant: null };
    const answered = at({}, { seat, press: { gameNo: 2, state: "answered" } });
    expect(await shown(answered, T0 + 60_000)).toContain("That didn't go through. Try again.");
    expect(await shown(answered, T0 + 5 * 60_000), "past the limit another press cannot help").not.toContain("Try again");
    expect(await shown(at({}, { seat, press: { gameNo: 2, state: "sent" } }), T0 + 60_000), "still out: no answer to speak of").not.toContain("Try again");
    vi.useRealTimers();
  });

  it("opened between the games there is no board to show, and the card stands alone", () => {
    const html = paint(at());
    expect(tagOf(html, "room-extra-card")).not.toBeNull();
    expect(tagOf(html, "room-board")).toBeNull();
    expect(tagOf(html, "room-extra")).not.toContain("md:grid-cols");
  });

  it("both ready: the 'Creating' card as it is", () => {
    const html = paint(at({ extra: extra({ youReady: true, opponentReady: true, state: "creating" }) }, { last: LAST }));
    expect(words(html)).toContain("You're both in");
    expect(words(html)).toContain("Setting up your game on Lichess.");
    expect(tagOf(html, "room-extra-card")).toBeNull();
  });

  it("the extra game on the board: which one it is and what it decides, above the board", () => {
    const playing = (gameNo: number, games: Extra["games"]) =>
      paint(at({ gameNo, game: GAME, canAct: true, extra: extra({ gameNo, youReady: true, opponentReady: true, state: "playing", games }) }));
    const first = playing(2, [DRAW1]);
    expect(words(first)).toContain("Extra game 1 of 2");
    expect(words(first)).toContain("Game 1 was a draw. Win this one and you win the match.");
    expect(orderOf(first, "room-extra-playing")).toBeLessThan(orderOf(first, "room-board"));
    const second = playing(3, [DRAW1, DRAW2]);
    expect(words(second)).toContain("Extra game 2 of 2");
    expect(words(second)).toContain("The games so far were drawn. Win this one and you win the match.");
    // A match on its main game says nothing of the kind.
    expect(tagOf(paint(at({ gameNo: 1, extra: null, game: GAME, canAct: true })), "room-extra-playing")).toBeNull();
  });
});

describe("the time left, on the page", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 28_000);
  });
  afterEach(() => vi.useRealTimers());

  it("counts down on the SERVER's clock from the snapshot's own limit, whenever the page was opened and however wrong the phone's clock is", async () => {
    // The phone is ten minutes fast; the server composed this snapshot 28 seconds into the five minutes.
    vi.setSystemTime(T0 + 28_000 + 600_000);
    const state = initialRoomState(snap({ serverNow: new Date(T0 + 28_000).toISOString() }), Date.now());
    const island = renderIsland(Screen, { ...screenProps(state), t: tEn, plural: ((k: string) => k) as never });
    await vi.advanceTimersByTimeAsync(0);
    const shown = () => propsOf(walk(island.tree()).find((e) => e.type === ExtraGameCard)!) as unknown as CardProps;
    expect(words(renderToStaticMarkup(<ExtraGameCard {...shown()} />))).toContain("Press it within 4:32.");
    await vi.advanceTimersByTimeAsync(2_000);
    expect(words(renderToStaticMarkup(<ExtraGameCard {...shown()} />))).toContain("Press it within 4:30.");
    island.unmount();
  });
});

describe("the match decided, or not", () => {
  const LOST: RoomResult = { outcome: "lost", method: null, score: "0–1" };
  /** Six minutes after the draw unless a case says otherwise: past the players' five. */
  const headline = (result: RoomResult | null, over: Partial<Extra>, minutes = 6) =>
    extraHeadline(
      snap({
        result,
        serverNow: new Date(T0 + minutes * 60_000).toISOString(),
        extra: extra({ state: result === null ? "organiser" : "decided", ...over }),
      }),
      tEn,
    );

  it("the headline says who won the match, and how", () => {
    expect(headline(WON, { decidedBy: "game" })).toBe("You won the tie-break.");
    expect(headline(LOST, { decidedBy: "game" })).toBe("Ravi won the tie-break.");
    expect(headline(WON, { decidedBy: "ready" })).toBe("Ravi wasn't ready in time. You win the match.");
    expect(headline(LOST, { decidedBy: "ready" })).toBe("You weren't ready in time. Ravi wins the match.");
    expect(headline(WON, { decidedBy: "organiser" })).toBe("You won");
    expect(headline(LOST, { decidedBy: "organiser" })).toBe("You lost");
    // A drawn match the organiser settled carries who, on a result that is still the draw.
    expect(headline({ outcome: "draw", method: null, score: "½–½", through: "me" }, { decidedBy: "organiser" })).toBe("You won");
    expect(headline({ outcome: "draw", method: null, score: "½–½", through: "opponent" }, { decidedBy: "organiser" })).toBe("You lost");
    expect(headline({ outcome: "no_result", method: null, score: "" }, { decidedBy: "organiser" })).toBe("No result");
  });

  it("with the organiser: why, when the page can tell", () => {
    expect(headline(null, { gameNo: 3, games: [DRAW1, DRAW2, DRAW3] })).toBe("All the games were drawn. The organiser decides who wins the match.");
    expect(headline(null, { of: 1, games: [DRAW1, DRAW3] })).toBe("All the games were drawn. The organiser decides who wins the match.");
    expect(headline(null, { games: [DRAW1] })).toBe("Nobody was ready in time. The organiser decides who wins the match.");
    // One player was ready, or a game was stopped: neither sentence is true.
    expect(headline(null, { games: [DRAW1], youReady: true })).toBe("This game is on hold");
    expect(headline(null, { games: [DRAW1, { ...DRAW2, outcome: "stopped" }], youReady: true, opponentReady: true })).toBe("This game is on hold");
  });

  it("nobody was ready is only said once the time was up: a board held before that is on hold", () => {
    expect(headline(null, {}, 1)).toBe("This game is on hold");
    expect(headline(null, {}, 5)).toBe("Nobody was ready in time. The organiser decides who wins the match.");
  });

  it("the last game over and its result not in yet: game over, nothing claimed", () => {
    expect(headline(null, { gameNo: 3, state: "playing", games: [DRAW1, DRAW2] })).toBe("Game over");
  });

  it("the card lists the games in order, each with its clock and how it went for the player", () => {
    const html = paint(
      at({
        gameNo: 3,
        game: { ...GAME, over: true },
        result: WON,
        extra: extra({ gameNo: 3, state: "decided", decidedBy: "game", games: [DRAW1, DRAW2, { no: 3, clock: "3+2", outcome: "won" }] }),
      }),
    );
    expect(tagOf(html, "room-result")).toContain('data-outcome="won"');
    const list = words(html.slice(html.indexOf('data-testid="room-extra-games"'), html.indexOf("</ol>")).replace(/^[^>]*>/, "").replace(/<\/(span|small)>/g, "|"));
    expect(list.replace(/\|+/g, "|")).toBe("Game 1|10+5|Draw|Extra game 1|5+3|Draw|Extra game 2|3+2|You won|");
  });

  it("nobody ready in time: the drawn game's position stays, with the sentence and the way back", () => {
    const html = paint(at({ held: true, serverNow: new Date(T0 + 6 * 60_000).toISOString(), extra: extra({ state: "organiser" }) }, { last: LAST }));
    expect(tagOf(html, "room-result")).toContain('data-outcome="pending"');
    expect(words(html)).toContain("Nobody was ready in time. The organiser decides who wins the match.");
    expect(tagOf(html, "room-board")).toContain('data-game="last"');
    expect(tagOf(html, "room-back-to-fixture")).not.toBeNull();
  });
});

describe("in every language", () => {
  it("no state paints a raw key, and none says who 'goes through': the room does not name the next round", () => {
    const states: RoomState[] = [
      at({}, { last: LAST }),
      at({ extra: extra({ youReady: true }) }),
      at({ extra: extra({ gameNo: 3 }) }),
      at({ extra: extra({ state: "creating" }) }),
      at({ game: GAME, canAct: true, extra: extra({ state: "playing" }) }),
      at({ held: true, extra: extra({ state: "organiser" }) }),
      at({ held: true, gameNo: 3, game: { ...GAME, over: true }, extra: extra({ gameNo: 3, state: "organiser", games: [DRAW1, DRAW2, DRAW3] }) }),
      ...(["game", "ready", "organiser"] as const).flatMap((decidedBy) => [
        at({ result: WON, extra: extra({ state: "decided", decidedBy }) }),
        at({ result: { outcome: "draw", method: null, score: "½–½", through: "opponent" }, extra: extra({ state: "decided", decidedBy }) }),
      ]),
    ];
    const through = Object.entries(LOCALES).map(([l, d]) => [l, (d as Record<string, string>)["externalPlay.room.over.throughMe"]!] as const);
    let checked = 0;
    for (const [locale, phrase] of through) {
      for (const s of states) {
        const text = words(paint(s, locale as Locale));
        expect(text, locale).not.toContain("externalPlay.");
        expect(text, `${locale}: ${text.slice(0, 80)}`).not.toContain(phrase);
        checked += 1;
      }
    }
    expect(checked).toBe(4 * states.length);
  });
});
