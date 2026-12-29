"use client";

// The match's own screen on the phone pad: which match this is and one way in. Before it starts that is Start, then the questions the
// sport asks first (a toss, a first server), each over the whole screen. After that it is where the pad's Back leads, and the way in
// returns to the pad. The page owns the match and the writes; `start` (start-match-control.tsx) decides which questions come and what
// an answer sends.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MessageKey } from "@/lib/messages";
import { sportThemeAttr, sportThemeStyle } from "../sport-theme";
import { tossQuestion, type StartWithToss, type TossSide } from "../start-match-control";
import { PLATE_CLASS } from "./halves-board";
import { matchPlace } from "./match-facts";
import { PhoneShell } from "./phone-shell";
import { TapGuard, useFreshGuard } from "./tap-guard";

export interface PhoneStartProps {
  /** Where the scorer came from. Null: nowhere to go back to. */
  onBack: (() => void) | null;
  /** `over`: with `result`, how it ended. */
  stage: "before" | "live" | "over";
  result: string | null;
  /** To the pad, once the match has started. */
  onEnter: () => void;
  /** Whose board colours to wear. */
  sportKey: string;
  /** Where the match belongs, a line each (`matchPlaceOf`), over the two names. */
  place: readonly string[];
  /** What the page knows of the match, under the two names. Drawn on the board, so in its ink. */
  card: ReactNode;
  /** What went wrong with the last write, and corrected match rules. */
  notice: ReactNode;
  /** The pad's own word on what it has not sent, or why a tap was refused. */
  unsent?: string | null;
  home: TossSide;
  away: TossSide;
  /** What each side has before the match starts, opposite its name: White or Black (`phoneStartPlates`). */
  plates?: Readonly<Record<"home" | "away", string>> | null;
  start: StartWithToss;
  busy: boolean;
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

const FOOT_CLASS = "flex shrink-0 gap-2 px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-3";
const IN_CLASS =
  "min-h-16 w-full rounded-xl bg-phone-led px-4 font-phone text-2xl font-bold text-phone-ground transition-[filter] active:enabled:brightness-90 disabled:opacity-40";
const FOOT_BUTTON_CLASS =
  "min-h-12 min-w-0 flex-1 break-words rounded-xl border-[1.5px] border-phone-line px-2 font-phone text-lg font-semibold leading-tight transition-colors active:enabled:bg-phone-press disabled:opacity-40";

export function PhoneStart({ onBack, stage, result, onEnter, sportKey, place, card, notice, unsent = null, home, away, plates = null, start, busy, msg }: PhoneStartProps): ReactNode {
  const t = (key: string, vars?: Record<string, string | number>) => msg(key as MessageKey, vars);
  const question = stage === "before" && start.asking ? tossQuestion(start, home, away, t) : null;
  const step = question?.step ?? "match";
  const guard = useFreshGuard(step);
  /** The answer on its way, so a slow network does not look like a tap that was missed. */
  const [answered, setAnswered] = useState<string | null>(null);
  const waiting = busy || start.sending;
  // Start can end in a question of the page's own, about the division, so only the hook knows whether it went out. What else makes
  // the page busy is not its doing.
  const sending = step === "match" ? start.sending : waiting && answered !== null;
  // An answer is over when another question is up, and when Start is back.
  const [was, setWas] = useState(step);
  if (was !== step) {
    setWas(step);
    setAnswered(null);
  }

  // The button that opened a question goes away with its screen, and a disabled one lets go of the focus: both would take it away
  // from a keyboard or a screen reader. A question gets it on its heading; Start gets it back after Cancel and after a refusal.
  const heading = useRef<HTMLHeadingElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const owesFocus = useRef(false);
  useEffect(() => {
    if (step !== "match") {
      heading.current?.focus();
      owesFocus.current = true;
    } else if (sending) {
      owesFocus.current = true;
    } else if (owesFocus.current && !waiting) {
      startButton.current?.focus();
      owesFocus.current = false;
    }
  }, [step, sending, waiting]);

  const name = (side: "home" | "away") => {
    const text = <span className="wrap-anywhere">{(side === "home" ? home : away).name}</span>;
    if (stage !== "before" || plates === null) return text;
    return (
      <span className="flex min-w-0 items-center justify-between gap-3">
        {text}
        <span data-role="phone-start-plate" className={PLATE_CLASS}>
          {plates[side]}
        </span>
      </span>
    );
  };

  return (
    <div className="contents" style={sportThemeStyle(sportKey)} data-sport-theme={sportThemeAttr(sportKey)}>
      <PhoneShell onBack={onBack} status={null}>
        <div className="phone-night contents" onClickCapture={guard}>
          {question === null ? (
            <>
              <div role="group" aria-label={msg("device.scan.match")} tabIndex={0} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-phone-led">
                {/* `my-auto`, not `justify-center`: a card taller than the screen would lose its top. */}
                <div className="my-auto flex min-w-0 flex-col gap-5 [@media(max-height:600px)]:gap-4">
                  {matchPlace(place)}
                  <h1 className="flex min-w-0 flex-col gap-1 font-phone text-[clamp(28px,9vw,36px)] font-bold leading-[1.2]">
                    {name("home")}
                    <span className="font-sans text-base font-normal text-phone-line">{msg("schedule.vs")}</span>
                    {name("away")}
                  </h1>
                  {stage === "over" && result !== null && (
                    <p data-role="phone-start-result" className="break-words rounded-xl bg-phone-led px-3.5 py-2.5 font-phone text-[21px] font-bold leading-[1.15] text-phone-ground">
                      {result}
                    </p>
                  )}
                  {card}
                </div>
              </div>
              {(notice !== null || unsent !== null) && (
                <div className="flex shrink-0 flex-col gap-2 px-3 pt-3">
                  {notice}
                  {unsent !== null && (
                    <p data-role="phone-unsent" role="status" className="break-words rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                      {unsent}
                    </p>
                  )}
                </div>
              )}
              <div className={FOOT_CLASS}>
                {stage === "before" ? (
                  <button ref={startButton} type="button" data-role="phone-start-match" disabled={waiting} onClick={start.press} className={IN_CLASS}>
                    {msg(sending ? "score.starting" : "score.startMatch")}
                  </button>
                ) : (
                  <button type="button" data-role="phone-enter" onClick={onEnter} className={IN_CLASS}>
                    {msg(stage === "live" ? "quickMatch.home.continue" : "me.off.view")}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="shrink-0 px-3 pb-3 pt-3">
                {question.about !== null && (
                  <p data-role="phone-start-about" className="line-clamp-2 text-base leading-snug text-phone-ink-2 wrap-anywhere">
                    {question.about}
                  </p>
                )}
                <h1 ref={heading} key={step} tabIndex={-1} className="break-words font-phone text-[32px] font-bold leading-[1.2] outline-none">
                  {question.spec.title}
                </h1>
                <p data-role="phone-start-sending" aria-live="polite" className="min-h-5 text-sm text-phone-ink-2">
                  {sending ? msg("score.starting") : ""}
                </p>
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3">
                {question.spec.chips.map((chip) => {
                  const chosen = sending && answered === `${step} ${chip.id}`;
                  return (
                    <button
                      key={chip.id}
                      type="button"
                      data-role="phone-start-answer"
                      aria-pressed={chosen}
                      disabled={waiting}
                      onClick={() => {
                        setAnswered(`${step} ${chip.id}`);
                        start.choose(chip);
                      }}
                      className={`flex min-h-20 w-full min-w-0 flex-1 items-center justify-center rounded-xl border-[1.5px] border-phone-led px-3.5 text-center font-phone text-[30px] font-bold leading-[1.2] transition-colors ${chosen ? "bg-phone-led text-phone-ground" : "active:enabled:bg-phone-press disabled:opacity-40"}`}
                    >
                      <span className="line-clamp-3 min-w-0 wrap-anywhere">{chip.labelText ?? t(chip.phoneLabel ?? chip.label)}</span>
                    </button>
                  );
                })}
              </div>
              <div className={FOOT_CLASS}>
                <button type="button" data-role="phone-start-cancel" disabled={waiting} onClick={start.cancel} className={FOOT_BUTTON_CLASS}>
                  {msg("pad.dock.choice.cancel")}
                </button>
                {start.skip !== null && (
                  <button
                    type="button"
                    data-role="phone-start-skip"
                    disabled={waiting}
                    onClick={() => {
                      setAnswered("skip");
                      start.skip?.();
                    }}
                    className={FOOT_BUTTON_CLASS}
                  >
                    {msg("pad.phone.start.skipToss")}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        {/* Once the match has started this comes up under the pad's Back, with its own Back in the same place. */}
        <TapGuard key={step} overDialog={stage !== "before"} />
      </PhoneShell>
    </div>
  );
}
