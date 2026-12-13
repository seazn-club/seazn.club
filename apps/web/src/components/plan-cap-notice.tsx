"use client";
// What the ORGANISER's desk says about a division's entrant limit (plan limits PR 2, task B4): a quiet strip above the add form when the
// division is close to the limit that judges it, what raising it would do, and who is waiting. The words and the figures are decided
// in `lib/plan-cap-notice.ts` (pure, from facts `server/usecases/plan-cap-notice.ts` read once); this file only draws them.
//
// ORGANISER SCREENS ONLY. A player never meets the plan's name or what an upgrade would do: the public register page says "Full - join the
// waiting list" and nothing else (`lib/player-plan-copy.ts` is the scanner that holds that line), so this component is mounted on the desk
// and the registration hub and never on a public route.
//
// ONE OFFER. At the plan's own limit the strip hands over to `UpgradeGate` (compact), the component the product already uses wherever a
// plan limit bites: it knows about the Event Pass, the plan the viewer already holds and a competition whose pass has ended, so this file
// writes no second offer of its own.
import type { ReactNode } from "react";
import Link from "@/components/ui/console-link";
import { UpgradeGate } from "@/components/upgrade-gate";
import { useLimitStep } from "@/components/competition-pass-provider";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { planCapNoticeText, type PlanCapNotice } from "@/lib/plan-cap-notice";
import type { ViewerPlan } from "@/lib/viewer-plan";

interface Props {
  notice: PlanCapNotice;
  viewerPlan: ViewerPlan;
  /** The Registrants list filtered to this division's waiting list: where the room line points (the existing Promote control lives
   *  there). Absent: the line is the sentence alone. */
  waitingHref?: string | null;
}

/** How a limit line is dressed: `soon` is the near band, `full` the limit itself, `over` a field Start will refuse, `info` anything that
 *  is not a limit at all (people waiting where there is room). */
type Tone = "soon" | "full" | "over" | "info";

const TONE_CLASS: Record<Tone, string> = {
  soon: "border-amber-200 bg-amber-50 text-amber-900",
  full: "border-amber-300 bg-amber-100/70 text-amber-950",
  over: "border-red-200 bg-red-50 text-red-800",
  info: "border-purple-200 bg-purple-50 text-purple-900",
};

function toneOf(kind: PlanCapNotice["limit"]["kind"]): Tone {
  if (kind === "formatOver") return "over";
  return kind.endsWith("At") || kind === "at" ? "full" : "soon";
}

/** The sentence with its one stressed figure (the card fee's saving) in bold; a sentence with none is returned whole. */
function withEmphasis(text: string, emphasis: string | null): ReactNode {
  if (emphasis === null) return text;
  const at = text.indexOf(emphasis);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <strong className="font-semibold">{emphasis}</strong>
      {text.slice(at + emphasis.length)}
    </>
  );
}

export function PlanCapNotice({ notice, viewerPlan, waitingHref = null }: Props) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const step = useLimitStep(viewerPlan);
  const text = planCapNoticeText(notice, { msg, plural, locale });
  if (text.limit === null && text.room === null) return null;
  // A limit that is not Community's own figure carries no offer of the plan - but an organisation that already holds Pro and is at ITS
  // limit (64) is still sold the Event Pass, which holds more (D8 fix 1). The gate below decides what is offered; this asks only whether
  // it has anything to say, by the same step every plain-text refusal at this limit reads. A held pass, a plan above Pro and nothing on
  // sale stay quiet, as does a limit staff set.
  const offer = text.offer || (notice.limit.kind === "specialAt" && step === "pass");
  const tone = toneOf(notice.limit.kind);
  return (
    <div data-testid="plan-cap-notice" data-limit-kind={notice.limit.kind} data-waiting-kind={notice.waiting.kind} className="space-y-2">
      {text.limit !== null && (
        <div data-testid="plan-cap-limit" data-tone={tone} className={`min-w-0 rounded-lg border border-l-4 px-3 py-2 text-sm ${TONE_CLASS[tone]}`}>
          <p className="break-words">
            {withEmphasis(text.limit, text.emphasis)}
            {text.limitWaiting !== null && (
              <>
                {" "}
                <span data-testid="plan-cap-waiting">{text.limitWaiting}</span>
              </>
            )}
          </p>
          {offer && (
            <div data-testid="plan-cap-offer" className="mt-2 flex">
              <UpgradeGate feature="entrants.per_division.max" compact reason={msg("planCap.raise")} viewerPlan={viewerPlan} />
            </div>
          )}
        </div>
      )}
      {text.room !== null && (
        <p data-testid="plan-cap-room" data-tone="info" className={`min-w-0 break-words rounded-lg border border-l-4 px-3 py-2 text-sm ${TONE_CLASS.info}`}>
          {text.room}
          {text.roomAction !== null && (
            <>
              {" "}
              {waitingHref !== null ? (
                <Link href={waitingHref} data-testid="plan-cap-waiting-link" className="font-medium underline underline-offset-2">
                  {text.roomAction}
                </Link>
              ) : (
                text.roomAction
              )}
            </>
          )}
        </p>
      )}
    </div>
  );
}
