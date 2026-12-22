"use client";

// The start of a match on the phone pad: which match this is and one Start, then the questions the sport asks before it can start
// (a toss, a first server), each over the whole screen. The page owns the match and the writes; `start` (start-match-control.tsx)
// decides which questions come and what an answer sends.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { MessageKey } from "@/lib/messages";
import { sportThemeAttr, sportThemeStyle } from "../sport-theme";
import { tossQuestion, type StartWithToss, type TossSide } from "../start-match-control";
import { PhoneShell, type PhoneHostProps } from "./phone-shell";
import { TapGuard } from "./tap-guard";

export interface PhoneStartProps {
  exit: PhoneHostProps["exit"];
  /** Whose board colours to wear. */
  sportKey: string;
  /** In the bar: which match this is, in a few words. */
  title: string;
  /** What the page knows of the match, under the two names. Drawn on the board, so in its ink. */
  card: ReactNode;
  /** What went wrong with the last write, and corrected match rules. */
  notice: ReactNode;
  home: TossSide;
  away: TossSide;
  start: StartWithToss;
  busy: boolean;
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string;
}

const FOOT_CLASS = "flex shrink-0 gap-2 px-3 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-3";
const FOOT_BUTTON_CLASS =
  "min-h-12 min-w-0 flex-1 break-words rounded-xl border-[1.5px] border-phone-line px-2 font-phone text-lg font-semibold leading-tight transition-colors active:enabled:bg-phone-press disabled:opacity-40";

export function PhoneStart({ exit, sportKey, title, card, notice, home, away, start, busy, msg }: PhoneStartProps): ReactNode {
  const t = (key: string, vars?: Record<string, string | number>) => msg(key as MessageKey, vars);
  const question = start.asking ? tossQuestion(start, home, away, t) : null;
  const step = question?.step ?? "match";
  /** The tap on its way, so a slow network does not look like one that was missed. */
  const [answered, setAnswered] = useState<string | null>(null);
  const waiting = busy || start.sending;
  const sending = waiting && answered !== null;
  // A tap is over when another question is up, and when Start is back. What makes the page busy after that is not its doing.
  const [was, setWas] = useState({ step, sending });
  if (was.step !== step || was.sending !== sending) {
    setWas({ step, sending });
    if (was.step !== step || (step === "match" && !sending)) setAnswered(null);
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

  return (
    <div className="contents" style={sportThemeStyle(sportKey)} data-sport-theme={sportThemeAttr(sportKey)}>
      <PhoneShell exit={exit} status={<p className="truncate font-phone text-base font-semibold text-phone-ink-2">{title}</p>}>
        <div className="phone-night contents">
          {question === null ? (
            <>
              <div role="group" aria-label={title} tabIndex={0} className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 py-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-phone-led">
                {/* `my-auto`, not `justify-center`: a card taller than the screen would lose its top. */}
                <div className="my-auto flex min-w-0 flex-col gap-5">
                  <h1 className="flex min-w-0 flex-col gap-1 font-phone text-[clamp(28px,9vw,36px)] font-bold leading-[1.2]">
                    <span className="wrap-anywhere">{home.name}</span>
                    <span className="font-sans text-base font-normal text-phone-line">{msg("schedule.vs")}</span>
                    <span className="wrap-anywhere">{away.name}</span>
                  </h1>
                  {card}
                </div>
              </div>
              {notice !== null && <div className="shrink-0 px-3 pt-3">{notice}</div>}
              <div className={FOOT_CLASS}>
                <button
                  ref={startButton}
                  type="button"
                  data-role="phone-start-match"
                  disabled={waiting}
                  onClick={() => {
                    setAnswered("start");
                    start.press();
                  }}
                  className="min-h-16 w-full rounded-xl bg-phone-led px-4 font-phone text-2xl font-bold text-phone-ground transition-[filter] active:enabled:brightness-90 disabled:opacity-40"
                >
                  {msg(sending ? "score.starting" : "score.startMatch")}
                </button>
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
        <TapGuard key={step} />
      </PhoneShell>
    </div>
  );
}
