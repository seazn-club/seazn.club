// S2-7 (TN-TS-1, engine 8.0.0) — "Start match" with the tennis toss, shared by the console (`fixture-console.tsx`) and
// the remote pad (`device-score-pad.tsx`). Each page keeps its OWN Start button (its markup and test ids are the page's);
// this hook decides what a press does, and `StartTossQuestion` is what the page shows instead of the button while the
// question is open.
//
// For every sport but tennis a press is the plain Start it always was. For tennis it first asks "Who serves first?" —
// the tennis skin's required question (`startTossQuestion`), in the pad's own `ChoiceDock` — and the answer sends the
// toss and then the Start (`runTossThenStart`, through `onTossThenStart`). A match whose toss is already held
// (`startNeedsToss`) only starts. Cancel puts the button back and sends nothing.
//
// Quick match cricket (decision log 2026-11-13): on a quick match's remote pad only (`quickMatchToss`), a cricket Start
// asks "Who won the toss?" and then "Bat or bowl?" (`skins/cricket-start-toss.ts`, which says why at Start), and the second
// answer sends the toss and then the Start the same way. Cancel at either question puts the button back, and the next
// Start asks from the first question again. Carrom likewise asks "Who breaks first?" (whole review m6,
// `skins/carrom-start-toss.ts`). Without the flag both sports' Start is the plain one, as before.
//
// The phone pad (2026-12-21) asks the cricket toss on an ordinary link too (`cricketToss`), where it can be skipped
// (`skip`). It draws the same questions full screen (`phone/phone-start.tsx`), from the same `tossQuestion`. Carrom's is asked there on every link too
// (2026-12-29): the phone board has no Toss key, and the engine takes no toss after the Start. It has no skip: one side does break first.
//
// Double taps: the dock's own claim (`choiceController`) takes the first chip only, and the question stays up, its answer
// marked, until the two writes have settled, so the button cannot come back mid-sequence and start the match twice. The
// cricket questions are two docks, keyed apart, so each has its own single claim. A question comes up where the Start button, or the question before
// it, was: the second tap of a double on that answers nothing (`FreshPanel`).
"use client";

import { useRef, useState } from "react";
import type { MessageKey } from "@/lib/messages";
import { ChoiceDock } from "./detail-dock";
import { FreshPanel } from "./phone/tap-guard";
import { carromTossEvent, carromTossOpen, carromTossQuestion } from "./skins/carrom-start-toss";
import {
  cricketTossElectedQuestion,
  cricketTossEvent,
  cricketTossOpen,
  cricketTossWonQuestion,
} from "./skins/cricket-start-toss";
import { startAsksServer, startServerPick, startServerQuestion } from "./skins/serve-pick";
import { startNeedsToss, startTossQuestion, tossEventFor, type TossSide } from "./skins/tennis";
import type { DockChip, DockSpec } from "./types";

export type { TossSide };

export interface StartWithTossInput {
  sportKey: string;
  /** The server's stored fold (`/state`'s `state`): null until the ledger holds an event. */
  state: unknown;
  /** The plain Start, as before. A promise it returns holds back a second one until it has settled. `seq`: the ledger's last,
   *  when `catchUp` has just read it. */
  onStart: (seq?: number) => unknown;
  /** The toss, then the Start; resolves once both writes have settled, whatever their answer. */
  onTossThenStart: (toss: { type: string; payload: Record<string, unknown> }) => Promise<unknown>;
  /** Quick match: a cricket Start (decision log 2026-11-13) and a carrom Start (whole review m6) ask the toss first, the
   *  toss the remote pad's Toss tile can never offer (it mounts after the Start). Only a quick match's remote pad sets it. */
  quickMatchToss?: boolean;
  /** Phone mode: a cricket Start asks the toss on any match, because the engine refuses one after the Start. A carrom Start does too. In
   *  table tennis and volleyball it asks who serves first: no entry says that before the first point, so it is handed to the pad (`picks`). */
  cricketToss?: boolean;
  /** Set while the page may be behind its own ledger: something was saved, and the read after it was lost. A press then reads the
   *  match again before it decides what to ask, so a toss that is in is not asked for twice. */
  catchUp?: CatchUp | null;
}

export interface CatchUp {
  /** The match as it is now, or null when there is nothing left to start. Rejects when it could not be read. */
  read: () => Promise<{ state: unknown; seq: number } | null>;
  /** It could not be read, and a question would be asked on an old state, so the press ends here. The page says so. */
  failed: () => void;
}

/** A read that fails is tried again after these waits, as a Start that fails on its way is: a blip must not cost a press. */
const READ_AGAIN_AFTER_MS = [800, 1_600, 2_400];
/** A read that ran into its time limit has kept the scorer waiting long enough. */
const READ_AGAIN_WITHIN_MS = 8_000;

async function readInTime(read: CatchUp["read"]): ReturnType<CatchUp["read"]> {
  const began = Date.now();
  for (const wait of READ_AGAIN_AFTER_MS) {
    try {
      return await read();
    } catch (err) {
      if (Date.now() - began > READ_AGAIN_WITHIN_MS) throw err;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return read();
}

export interface StartWithToss {
  /** True while a toss question is on screen (and until the writes its answer started have settled). */
  asking: boolean;
  /** True while a press or an answer is being carried out, reads included. A tap does nothing until then. */
  sending: boolean;
  /** Which toss this Start asks: tennis's one question, cricket's two, carrom's one, who serves first (`serve`), or none. */
  kind: "tennis" | "cricket" | "carrom" | "serve" | null;
  /** Cricket's first answer (the entrant who won the toss), null until given: the second question is then on screen. */
  wonBy: string | null;
  /** The Start button's own press. */
  press: () => void;
  choose: (chip: DockChip) => void;
  cancel: () => void;
  /** For the phone pad (`PhoneHostProps.picks`): what was answered and no entry holds. Undefined until then. */
  picks?: Readonly<Record<string, string>>;
  /** Start without the toss. `null` where it must be answered, and where none is owed. */
  skip: (() => void) | null;
}

/** The toss a press owes, if any: tennis's whenever its toss is open; cricket's and carrom's on a quick match pad and in phone mode (`cricketToss`). */
function tossKindOf(input: StartWithTossInput): StartWithToss["kind"] {
  if (startNeedsToss(input.sportKey, input.state)) return "tennis";
  const asks = input.quickMatchToss === true || input.cricketToss === true;
  if (input.sportKey === "cricket" && asks && cricketTossOpen(input.state)) return "cricket";
  if (input.sportKey === "carrom" && asks && carromTossOpen(input.state)) return "carrom";
  if (input.cricketToss === true && startAsksServer(input.sportKey, input.state)) return "serve";
  return null;
}

export function useStartWithToss(input: StartWithTossInput): StartWithToss {
  const [asking, setAsking] = useState(false);
  const [wonBy, setWonBy] = useState<string | null>(null);
  const [picks, setPicks] = useState<StartWithToss["picks"]>();
  // Whole review I-1: the kind is FROZEN at the press. The page resyncs `/state` once the toss write lands, before the
  // Start settles, and a kind read off that fold owes no toss any more: the question on screen fell through to tennis's
  // "Who serves first?", a fresh dock whose tap posted a tennis toss to a cricket match. While asking, the question is the
  // one the scorer was asked; between presses the live reading decides.
  const [asked, setAsked] = useState<StartWithToss["kind"]>(null);
  const kind = asking ? asked : tossKindOf(input);
  const done = () => {
    setAsking(false);
    setWonBy(null);
    setAsked(null);
  };
  const ask = (owed: StartWithToss["kind"]) => {
    setAsked(owed);
    setAsking(true);
  };
  // One request at a time: the second tap of a quick double can come before the page has drawn its buttons disabled.
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const once = (write: () => unknown, settled: () => void = () => {}) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    void Promise.resolve(write()).finally(() => {
      inFlight.current = false;
      setSending(false);
      settled();
    });
  };
  return {
    asking,
    sending,
    kind,
    wonBy,
    picks,
    press: () => {
      const { catchUp } = input;
      if (catchUp) {
        return once(async () => {
          let now: Awaited<ReturnType<CatchUp["read"]>>;
          try {
            now = await readInTime(catchUp.read);
          } catch {
            // The server refuses a second Start by itself, so one that asks nothing goes out unread, as it does without a `catchUp`.
            return kind === null ? input.onStart() : catchUp.failed();
          }
          if (now === null) return;
          const owed = tossKindOf({ ...input, state: now.state });
          if (owed === null) await input.onStart(now.seq);
          else ask(owed);
        });
      }
      if (kind === null) return once(() => input.onStart());
      ask(kind);
    },
    choose: (chip) => {
      if (kind === "cricket" && wonBy === null) {
        // The first question's answer only: nothing is sent until the second.
        setWonBy(String(chip.mutate({}).wonBy));
        return;
      }
      if (kind === "serve") {
        setPicks(startServerPick(chip));
        return once(() => input.onStart(), done);
      }
      const toss =
        kind === "cricket"
          ? cricketTossEvent(wonBy!, String(chip.mutate({}).elected))
          : kind === "carrom"
            ? carromTossEvent(chip)
            : tossEventFor(chip);
      once(() => input.onTossThenStart(toss), done);
    },
    cancel: done,
    skip: kind === "cricket" && input.quickMatchToss !== true ? () => once(() => input.onStart(), done) : null,
  };
}

export interface TossQuestion {
  /** Tells one question from the next. */
  step: "cricket-won" | "cricket-elected" | "carrom" | "serve" | "tennis";
  spec: DockSpec;
  /** Whom the question is about, when an earlier answer named them: the team that won the toss. */
  about: string | null;
}

type TFn = (key: string, vars?: Record<string, string | number>) => string;

/** The question on screen while `start.asking`. */
export function tossQuestion(start: Pick<StartWithToss, "kind" | "wonBy">, home: TossSide, away: TossSide, t: TFn): TossQuestion {
  if (start.kind === "cricket") {
    if (start.wonBy === null) return { step: "cricket-won", spec: cricketTossWonQuestion(home, away, t), about: null };
    const winner = [home, away].find(({ id }) => id === start.wonBy);
    return { step: "cricket-elected", spec: cricketTossElectedQuestion(t), about: winner?.name ?? null };
  }
  if (start.kind === "carrom") return { step: "carrom", spec: carromTossQuestion(home, away, t), about: null };
  if (start.kind === "serve") return { step: "serve", spec: startServerQuestion(home.name, away.name, t), about: null };
  return { step: "tennis", spec: startTossQuestion(home, away, t), about: null };
}

export interface StartTossQuestionProps {
  home: TossSide;
  away: TossSide;
  /** The page's own `useMsg()`; the dock's loose `t` is built from it, as the pad host builds its own. */
  msg: (key: MessageKey, vars?: Record<string, string | number>) => string;
  start: StartWithToss;
}

/** The toss question — "Who serves first?", cricket's "Who won the toss?" then "Bat or bowl?", or carrom's "Who breaks
 *  first?" — shown by the page in place of its Start button while `start.asking`. */
export function StartTossQuestion({ home, away, msg, start }: StartTossQuestionProps) {
  const t = (key: string, vars?: Record<string, string | number>) => msg(key as MessageKey, vars);
  const { step, spec } = tossQuestion(start, home, away, t);
  return (
    <div data-testid="score-start-toss" className="w-full">
      <FreshPanel shown={step}>
        <ChoiceDock key={step} spec={spec} t={t} onChoose={start.choose} onCancel={start.cancel} />
      </FreshPanel>
    </div>
  );
}
