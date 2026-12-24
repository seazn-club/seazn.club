// The extra games of a drawn knockout on Match Day's board panel (board-tiebreak.tsx): who is ready, the games so far, and what each one is
// now. The words are typed here as the approved mockup has them, never read back from the component's own keys. What the panel around it offers
// (stop, pick) is board-focus.test.tsx's.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import enUi from "@/dictionaries/en/ui.json";
import type { ArbiterBoard } from "@/lib/arbiter-view";
import type { Dict } from "@/lib/i18n-constants";
import type { MatchDayBoardRow } from "@/lib/match-day/types";
import { useFmt } from "../../arbiter-flag-cards";
import { BoardTiebreak } from "../board-tiebreak";
import { extraGames, held, live, NOW, present, waitingExtra, withState } from "./_online-fixtures";

const dict = enUi as unknown as Dict;
const row = (b: ArbiterBoard): MatchDayBoardRow => ({ ...b, stage_id: "s", round_no: 2 });

function Block({ b, word, nowMs }: { b: ArbiterBoard; word: string; nowMs: number | null }) {
  const f = useFmt(nowMs, "UTC");
  return <BoardTiebreak board={row(b)} extra={b.extra!} word={word} nowMs={nowMs} f={f} dict={dict} className="" />;
}
const html = (b: ArbiterBoard, { word = "Tie-break", nowMs = NOW }: { word?: string; nowMs?: number | null } = {}) =>
  renderToStaticMarkup(
    <DictProvider dict={dict} locale="en">
      <Block b={b} word={word} nowMs={nowMs} />
    </DictProvider>,
  );
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
/** The text of each list item with this test id, in the order drawn. */
const items = (h: string, testid: string) => [...h.matchAll(new RegExp(`<li[^>]*data-testid="${testid}"[^>]*>([\\s\\S]*?)</li>`, "g"))].map((m) => text(m[1]!));

const RAVI = { name: "Ravi Kumar", personId: null };
const MEENA = { name: "Meena Iyer", personId: null };
/** Ravi (away) has White in the first extra game; Meena (home) had White in the main game. */
const onExtra = (b: ArbiterBoard): ArbiterBoard => ({ ...b, white: RAVI, black: MEENA, whiteSide: "away" });
const CLOCK = { whiteMs: 300_000, blackMs: 300_000, asOf: null, running: false, turn: "white" as const };

describe("BoardTiebreak: a board between two games", () => {
  it("one row per player, White first: ready, or not ready yet with the time left", () => {
    const h = html(waitingExtra());
    expect(text(h)).toContain("Tie-break Extra game 1 of 2");
    // 185 s left on the page's clock.
    expect(items(h, "md-tiebreak-player")).toEqual(["White Ravi Kumar Not ready yet, 3:05 left", "Black Meena Iyer Ready"]);
  });

  it("the time counts down on the page's clock, and is left out before that clock starts and once it has run out", () => {
    const white = (nowMs: number | null) => items(html(waitingExtra(), { nowMs }), "md-tiebreak-player")[0];
    expect(white(NOW + 60_000)).toBe("White Ravi Kumar Not ready yet, 2:05 left");
    expect(white(null)).toBe("White Ravi Kumar Not ready yet");
    expect(white(NOW + 185_000)).toBe("White Ravi Kumar Not ready yet");
  });

  it("the games in order: whose White it was, its clock and its score, and the waiting one not started", () => {
    expect(items(html(waitingExtra()), "md-tiebreak-game")).toEqual(["Game 1 10+5, Meena Iyer White ½–½", "Extra game 1 5+3, Ravi Kumar White Not started"]);
  });

  it("keeps each player's camera mark: the seat cards give way to this block", () => {
    const h = html(waitingExtra({}, { cameraPolicy: "required", sides: { home: present("live"), away: present("off") } }));
    expect([...h.matchAll(/data-mark="([a-z]+)"/g)].map((m) => m[1])).toEqual(["off", "here"]);
  });
});

describe("BoardTiebreak: the other states of a match on its extra games", () => {
  it("being played: which extra game it is, nobody's Ready, and the game carries the board's own state word", () => {
    const h = html(onExtra(live(12, { clock: CLOCK, extra: extraGames({ awayReady: true }) })), { word: "Live · move 12" });
    expect(text(h)).toContain("Extra game 1 of 2");
    expect(items(h, "md-tiebreak-player")).toEqual([]);
    expect(items(h, "md-tiebreak-game")[1]).toBe("Extra game 1 5+3, Ravi Kumar White Live · move 12");
  });

  it("all of them drawn: three games with their scores, and no game named as the one being played", () => {
    const games = [...extraGames().games.map((g) => ({ ...g, score: "½–½" })), { no: 3, clock: "3+2", whiteSide: "home" as const, score: "½–½" }];
    const h = html(held(0, { clock: CLOCK, white: MEENA, black: RAVI, whiteSide: "home", extra: extraGames({ gameNo: 3, readyBy: null, owed: "all_drawn", games }) }));
    expect(items(h, "md-tiebreak-game")).toEqual(["Game 1 10+5, Meena Iyer White ½–½", "Extra game 1 5+3, Ravi Kumar White ½–½", "Extra game 2 3+2, Meena Iyer White ½–½"]);
    expect(text(h)).not.toContain("of 2");
    expect(items(h, "md-tiebreak-player")).toEqual([]);
  });

  it("nobody was ready: the game that never was says so, while the organiser is asked and after the pick", () => {
    const extra = extraGames({ homeReady: false, owed: "none_ready" });
    const picked = withState({ kind: "result", score: "½–½", noResult: false, wonBy: "black", decidedBy: "organiser" }, { extra });
    for (const b of [held(0, { extra }), picked]) {
      expect(items(html(onExtra(b)), "md-tiebreak-game")[1], b.state.kind).toBe("Extra game 1 5+3, Ravi Kumar White Nobody was ready in time");
    }
  });

  it("won because the other player was not ready: the game that never was says who was not", () => {
    const over = onExtra(withState({ kind: "result", score: "½–½", noResult: false, wonBy: "black", decidedBy: "ready" }, { extra: extraGames() }));
    expect(items(html(over, { word: "½–½" }), "md-tiebreak-game")).toEqual(["Game 1 10+5, Meena Iyer White ½–½", "Extra game 1 5+3, Ravi Kumar White Ravi Kumar wasn't ready in time"]);
  });

  it("over: the games stay, and one the organiser stopped has no result, being played or not started yet", () => {
    for (const clock of [CLOCK, null]) {
      const over = onExtra(withState({ kind: "result", score: "½–½", noResult: false, wonBy: "black", decidedBy: "organiser" }, { clock, extra: extraGames() }));
      expect(items(html(over, { word: "½–½" }), "md-tiebreak-game")).toEqual(["Game 1 10+5, Meena Iyer White ½–½", "Extra game 1 5+3, Ravi Kumar White No result"]);
    }
  });

  it("over, won in a game the match's history missed: that game had a result, so none is denied", () => {
    const over = onExtra(withState({ kind: "result", score: "½–½", noResult: false, wonBy: "white", decidedBy: "game" }, { clock: CLOCK, extra: extraGames() }));
    expect(items(html(over, { word: "½–½" }), "md-tiebreak-game")[1]).toBe("Extra game 1 5+3, Ravi Kumar White");
  });
});
