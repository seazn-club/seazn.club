// The start of a match on the phone pad: the match, Start, and the sport's own question over the whole screen. Which question
// it is comes from the start hook, so tennis's one and cricket's two are both driven here through the same screen.
import { createElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import type { MessageKey } from "@/lib/messages";
import type { StartWithToss } from "../../start-match-control";
import { PhoneShell } from "../phone-shell";
import { PhoneStart, type PhoneStartProps } from "../phone-start";
import { TapGuard } from "../tap-guard";

const LONG = "Kingston upon Thames and Surbiton Wanderers"; // 43 characters
const msg = (key: MessageKey) => (en as Record<string, string>)[key] ?? key;

function startOf(over: Partial<StartWithToss> = {}): StartWithToss {
  return { asking: false, sending: false, kind: "cricket", wonBy: null, press: vi.fn(), choose: vi.fn(), cancel: vi.fn(), skip: vi.fn(), ...over };
}
function draw(over: Partial<PhoneStartProps> = {}) {
  const props: PhoneStartProps = {
    onBack: null,
    stage: "before",
    result: null,
    onEnter: vi.fn(),
    sportKey: "cricket",
    place: ["Autumn Cup", "Open", "Group A · Round 1 · Match 3"],
    card: createElement("dl", null, "Court 2"),
    notice: null,
    home: { id: "H", name: LONG },
    away: { id: "A", name: "Summit" },
    start: startOf(),
    busy: false,
    msg,
    ...over,
  };
  const island = renderIsland(PhoneStart, props);
  const by = (role: string) => island.tree().filter((el) => propsOf(el)["data-role"] === role);
  return { island, props, by, buttons: () => island.tree().filter((el) => el.type === "button"), guardKey: () => island.tree().find((el) => el.type === TapGuard)!.key };
}
const press = (el: ReactElement | undefined) => (propsOf(el!).onClick as () => void)();

describe("once the match has started", () => {
  it.each([["live", en["quickMatch.home.continue"]], ["over", en["me.off.view"]]] as const)("%s: one way in, to the pad, and Back where there is one", (stage, label) => {
    const onBack = vi.fn();
    const result = "Riverside won";
    const page = draw({ stage, result, onBack, busy: true, start: startOf({ asking: true }) });
    expect(page.buttons().map(textOf), "no Start, and no question before one").toEqual([label]);
    expect(propsOf(page.buttons()[0]!).disabled, "a read of the match does not keep the scorer out").not.toBe(true);
    press(page.buttons()[0]);
    expect(page.props.onEnter).toHaveBeenCalledTimes(1);
    expect(page.props.start.press).not.toHaveBeenCalled();
    expect(page.by("phone-start-result").map(textOf)).toEqual(stage === "over" ? [result] : []);
    expect(propsOf(page.island.tree().find((el) => el.type === PhoneShell)!).onBack).toBe(onBack);
  });

  it("the second tap of a double on the pad's Back is not one on this screen's: the guard covers the bar too", () => {
    const over = (stage: "before" | "live") => propsOf(draw({ stage }).island.tree().find((el) => el.type === TapGuard)!).overDialog;
    expect([over("before"), over("live")]).toEqual([false, true]);
  });

  it("says what the pad has not sent", () => {
    expect(draw({ stage: "live", unsent: "2 waiting to send" }).by("phone-unsent").map(textOf)).toEqual(["2 waiting to send"]);
    expect(draw({ stage: "live" }).by("phone-unsent")).toEqual([]);
  });
});

// single-sport: chess alone has something to say about each side before the match.
it("what each side has stands opposite its name until the match starts", () => {
  const plates = { home: "White", away: "Black" };
  const shown = (over: Partial<PhoneStartProps>) => draw({ sportKey: "boardgame", ...over }).by("phone-start-plate").map(textOf);
  expect([shown({ plates }), shown({ plates, stage: "live" }), shown({ plates: null })]).toEqual([["White", "Black"], [], []]);
  expect(textOf(draw({ plates }).island.tree().find((el) => el.type === "h1")!)).toContain(LONG);
});

describe("a double tap on Start, or on the first answer", () => {
  it("answers nothing on the question that comes up, also when a busy page gets round to it late", () => {
    vi.useFakeTimers();
    const page = Object.assign(new EventTarget(), { event: undefined as Event | undefined });
    vi.stubGlobal("window", page);
    try {
      vi.advanceTimersByTime(5_000);
      const screen = draw({ start: startOf({ asking: true }) });
      /** A keyboard's or a screen reader's press, made at `madeAt`: does the screen let it reach its buttons? */
      const lets = (madeAt: number) => {
        page.event = Object.defineProperties(new Event("click"), { timeStamp: { value: madeAt }, detail: { value: 0 } });
        let stopped = false;
        const over = screen.island.tree().find((el) => propsOf(el).onClickCapture !== undefined);
        (propsOf(over!).onClickCapture as (e: object) => void)({ preventDefault() {}, stopPropagation: () => void (stopped = true) });
        return !stopped;
      };
      for (const wonBy of [null, "H"]) {
        screen.island.rerender({ ...screen.props, start: startOf({ asking: true, wonBy }) });
        const up = performance.now();
        vi.advanceTimersByTime(500);
        expect([lets(up + 80), lets(up + 400)], wonBy === null ? "who won the toss" : "bat or bowl").toEqual([false, true]);
      }
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe("before the question", () => {
  it("shows both teams, the page's card, what went wrong, and Start; Start goes to the hook", () => {
    const page = draw({ notice: createElement("p", { role: "alert" }, "Not saved") });
    const words = page.island.tree().map(textOf).join("\n");
    for (const text of [LONG, "Summit", "Court 2", "Not saved"]) expect(words).toContain(text);
    const place = page.by("phone-place")[0]!;
    expect(walk(place).filter((el) => el.type === "p").map(textOf), "a line each, over the names").toEqual(page.props.place);
    expect(page.buttons().map(textOf)).toEqual([en["score.startMatch"]]);
    press(page.buttons()[0]);
    expect(page.props.start.press).toHaveBeenCalledTimes(1);
    expect(propsOf(page.island.tree().find((el) => el.type === PhoneShell)!).onBack).toBeNull();
  });

  it("while a write is out Start is disabled; once pressed it says it is starting, and a re-read of the match says nothing", () => {
    const page = draw({ busy: true });
    expect(propsOf(page.buttons()[0]!).disabled).toBe(true);
    expect(page.buttons().map(textOf)).toEqual([en["score.startMatch"]]);
    page.island.rerender({ ...page.props, busy: false });
    press(page.by("phone-start-match")[0]);
    page.island.rerender({ ...page.props, busy: true });
    expect(page.buttons().map(textOf), "pressed, a question about the division cancelled, then a re-read").toEqual([en["score.startMatch"]]);
    page.island.rerender({ ...page.props, busy: true, start: startOf({ sending: true }) });
    expect(page.buttons().map(textOf)).toEqual([en["score.starting"]]);
    page.island.rerender({ ...page.props, busy: true });
    expect(page.buttons().map(textOf), "refused, then a re-read").toEqual([en["score.startMatch"]]);
  });

  it("Start is disabled for as long as the hook takes no tap, not only while a write is out", () => {
    const page = draw();
    press(page.by("phone-start-match")[0]);
    page.island.rerender({ ...page.props, start: startOf({ sending: true }) });
    expect(propsOf(page.buttons()[0]!).disabled).toBe(true);
    expect(page.buttons().map(textOf)).toEqual([en["score.starting"]]);
  });

  it("the focus comes back to Start after Cancel and after a refusal, and never moves by itself", () => {
    const page = draw();
    const focus = vi.fn();
    const startButton = () => page.by("phone-start-match")[0]!;
    const give = () => void ((propsOf(startButton()).ref as { current: unknown }).current = { focus });
    give();
    page.island.rerender({ ...page.props, busy: true });
    page.island.rerender({ ...page.props, busy: false });
    expect(focus, "nobody pressed anything").not.toHaveBeenCalled();

    page.island.rerender({ ...page.props, start: startOf({ asking: true }) });
    page.island.rerender(page.props);
    expect(focus, "Cancel").toHaveBeenCalledTimes(1);

    press(startButton());
    page.island.rerender({ ...page.props, start: startOf({ sending: true }) });
    expect(focus).toHaveBeenCalledTimes(1);
    page.island.rerender({ ...page.props, busy: false });
    expect(focus, "a Start that was refused").toHaveBeenCalledTimes(2);
  });
});

describe("the question", () => {
  it("is the whole screen: a button per team with its full name, then the winner's two choices, each answering through the hook", () => {
    const won = draw({ start: startOf({ asking: true }) });
    expect(won.by("phone-start-answer").map(textOf)).toEqual([LONG, "Summit"]);
    expect(won.by("phone-start-match"), "the match and its Start are not under it").toHaveLength(0);
    press(won.by("phone-start-answer")[1]);
    expect(won.props.start.choose).toHaveBeenCalledWith(expect.objectContaining({ id: "away" }));

    const elected = draw({ start: startOf({ asking: true, wonBy: "H" }) });
    expect(elected.by("phone-start-about").map(textOf)).toEqual([LONG]);
    expect(elected.by("phone-start-answer").map(textOf)).toEqual(["Bat", "Bowl"]);
    expect(elected.guardKey(), "a quick double on a team must not also choose bat or bowl").not.toBe(won.guardKey());
    expect(won.guardKey()).not.toBe(draw().guardKey());
  });

  it("another sport's question draws the same way, from its own words", () => {
    const tennis = draw({ sportKey: "tennis", start: startOf({ asking: true, kind: "tennis", skip: null }) });
    expect(tennis.by("phone-start-answer")).toHaveLength(2);
    expect(tennis.island.tree().map(textOf).join("\n")).toContain(en["pad.tennis.start.toss.title"]);
  });

  it("Cancel and Skip go to the hook; there is no Skip where the toss must be answered", () => {
    const page = draw({ start: startOf({ asking: true }) });
    press(page.by("phone-start-cancel")[0]);
    press(page.by("phone-start-skip")[0]);
    expect(page.props.start.cancel).toHaveBeenCalledTimes(1);
    expect(page.props.start.skip).toHaveBeenCalledTimes(1);
    expect(draw({ start: startOf({ asking: true, skip: null }) }).by("phone-start-skip")).toHaveLength(0);
  });

  it("once answered every button is disabled, the answer is marked and the screen says it is starting", () => {
    const start = startOf({ asking: true, wonBy: "A" });
    const page = draw({ start });
    press(page.by("phone-start-answer")[0]);
    page.island.rerender({ ...page.props, busy: true });
    expect(page.buttons().map((el) => propsOf(el).disabled)).toEqual([true, true, true, true]);
    expect(page.by("phone-start-answer").map((el) => propsOf(el)["aria-pressed"])).toEqual([true, false]);
    expect(page.by("phone-start-sending").map(textOf)).toEqual([en["score.starting"]]);

    // Refused, so the page is back at Start and asks again. A re-read of the match also makes it busy, and starts nothing.
    page.island.rerender({ ...page.props, start: startOf(), busy: false });
    press(page.by("phone-start-match")[0]);
    page.island.rerender({ ...page.props, busy: true });
    expect(page.by("phone-start-sending").map(textOf)).toEqual([""]);
  });
});
