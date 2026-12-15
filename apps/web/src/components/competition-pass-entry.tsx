"use client";
// Event Pass discovery inside a competition (spec D3, task 19).
//
// Until now `routes.competitionUpgrade` had exactly ONE inbound link — the
// paywall in <UpgradeGate>. The pass was therefore only findable by an
// organiser who had already been blocked, which is the worst moment to meet a
// price. This is the same offer, in the competition's own chrome, before the
// refusal.
//
// It reads `usePassGateState()` rather than re-deriving anything: the
// competition layout (and, for the pass's own row, the page that mounts this) already resolved BOTH facts (pass row present, org on a
// paid plan) once per request, and there must stay exactly one definition of
// which upsell is honest here.
//
//   paid_plan → nothing. The flag means "the plan already covers everything a
//               pass could add to this competition" (the competition layout's
//               `covered`: a paid plan AND no rung left to sell). A paid org whose
//               plan a rung still beats is NOT here: it gets the offer below. An
//               invitation to buy a pass over a plan that holds as much sells a
//               DOWNGRADE. This is the defect fixed in the gate by f70b8e52; a
//               new surface must not reintroduce it.
//   ended     → the org bought this competition's pass and it has STOPPED
//               applying: its window is over. Three things are true
//               at once and the card has to hold all three: the pass is not
//               lifting anything any more, the row is never deleted, and it can
//               never be re-bought (pass-checkout refuses on an existing row,
//               and `competition_passes` is keyed on competition_id alone). So
//               this state is neither "held" — saying "Event Pass M active" over
//               a pass the resolver stopped honouring was the literal v17 gap
//               #301 P1 defect — nor "none", which would put the buy link on a
//               purchase the API will refuse. It is its own card, and it points
//               at the two things that CAN still help: next season, and a plan.
//   closed    → the competition is over and NEVER held a pass (#376).
//               Not `ended` (that card reports a purchase stopping, and there
//               was no purchase) and not `none` (that one offers a sale the
//               route answers with 410 Gone). One link, chosen by reason:
//               next season.
//   held      → the "on" signal, never a buy link. Presence is ROW EXISTENCE:
//               a staff-granted pass has a null `stripe_payment_intent` and is
//               fully active, so it must read as active here too (spec D1). The
//               signal NAMES the rung (v17 #294) — nothing else in this
//               competition's chrome says whether the $29 or the $59 pass is
//               the one running — and carries ONE line under it: the pass's
//               dates (plan C2b). Finished on the server in the viewer's
//               language and the organisation's zone, so this client island
//               only draws it and the two renders cannot differ.
//   none      → the offer.
//
// Outside a competition there is no provider and the hook answers "none", so
// this component must never be mounted where `href` cannot name a competition.
import Link from "@/components/ui/console-link";
import { Ticket } from "lucide-react";
import {
  usePassGateState,
  usePassLine,
  usePassLockReason,
  usePassRung,
} from "@/components/competition-pass-provider";
import type { PassKey } from "@/lib/currency";
import { onSale } from "@/lib/on-sale";
import { PassLineView } from "@/components/pass-line";
import { passLineText } from "@/lib/event-pass-dates";

/** The entry, or null when it has nothing to say. A hook (it reads the pass context), called unconditionally by the exported
 *  wrapper below, which is what lets the wrapper decide whether it has anything to wrap. */
function usePassEntryNode({
  href,
  buyLabel,
  activeLabels,
  endedLabel,
  nextEditionHref,
  nextEditionLabel,
  goProHref,
  goProLabel,
  canBuy,
}: {
  /** routes.competitionUpgrade(orgSlug, compSlug). */
  href: string;
  /** "Event Pass — $29 one-time" (`pass.entry.buy`), priced on the server
   *  (currency is a cookie) at the ladder's lowest rung — the choice of rung,
   *  if there is ever more than one, lives on the page this links to. */
  buyLabel: string;
  /**
   * The held signal for EVERY rung — `passActiveLabels(dict)`.
   *
   * Every rung, because the page holds the dictionary and this island holds the rung:
   * only the server read `competition_passes` (the layout, and the page that mounts this), and only it knows
   * which pass is running. A `Record<PassKey, string>` rather than one string
   * plus a rung so a third rung is a compile error at the page, not a card that
   * silently keeps saying "M".
   */
  activeLabels: Record<PassKey, string>;
  /** "Event Pass ended" — `pass.entry.ended`. Deliberately NOT rung-named: it is
   *  reused verbatim by the paywall, the upgrade page and the billing purchase
   *  list, and the rung is not resolvable on all of them. */
  endedLabel: string;
  /** routes.competitionNew(orgSlug) — the blank new-competition form. Never a
   *  copy of this one: no copy-competition feature exists, so a link promising a
   *  duplicate would be a promise the product cannot keep. The ONE link of the
   *  `closed` state too: a competition that is finished or archived and never
   *  held a pass has next season and nothing else to offer. */
  nextEditionHref: string;
  nextEditionLabel: string;
  /** routes.billing(orgSlug). The pass cannot come back for THIS competition, so
   *  a plan is the only thing that still lifts it — the one honest upsell here. */
  goProHref: string;
  goProLabel: string;
  /**
   * Can this viewer act on the offer? Editors get the link; everyone else gets
   * nothing rather than a price they cannot pay. The ACTIVE and ENDED signals
   * are not gated — they are facts about the competition, not invitations. (Both
   * links inside the ended card lead to pages that gate themselves.)
   */
  canBuy: boolean;
}) {
  const gate = usePassGateState();
  const rung = usePassRung();
  const lockReason = usePassLockReason();
  // The state above and this line are one read: the page that mounts the entry restates both from its own read of the pass's row
  // (`CompetitionPassRowScope`), so they cannot say "active" over "ended".
  const line = usePassLine();

  if (gate === "paid_plan") return null;

  if (gate === "closed") {
    // Editor-gated, unlike the ended card. The ended card shows to everyone
    // because it is a FACT about the competition; this state's entire content
    // is an action link, and a lone link shown to someone who cannot create a
    // competition or edit its dates is noise, not information.
    //
    // `lockReason` cannot be null here (usePassGateState returns "closed" only
    // when it is set); the guard is what keeps the attribute below honest.
    if (!canBuy || lockReason === null) return null;
    return (
      <p data-pass-closed data-pass-closed-reason={lockReason} className="mb-1">
        <Link
          href={nextEditionHref}
          data-pass-closed-link
          // min-h-11 is the 44px touch target; the negative margin keeps the
          // chip's optical position while the tappable box grows on mobile.
          className="-my-1 inline-flex min-h-11 items-center text-xs font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500"
        >
          {nextEditionLabel} →
        </Link>
      </p>
    );
  }

  if (gate === "ended") {
    // The same ticket, torn. Deliberately built from the buy pill's parts with
    // the floodlight off — Ticket icon, one line of label, the console's slate —
    // rather than as a new kind of banner: an organiser has to read this as the
    // thing that used to be lit, not as a warning about something else.
    //
    // The sentence is the pass's own ended line (plan C2b): it says that nothing is deleted, the day the pass ended and that the plan's
    // limits apply again. It is OMITTED rather than defaulted when none was supplied (a viewer the dates are not sent to): an "Event Pass
    // ended" with no reason is thin, but a reason written here from nothing could be false.
    return (
      <div
        data-pass-ended
        className="mb-1 max-w-md rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"
      >
        <p className="flex items-center gap-1.5 font-semibold text-slate-700">
          <Ticket className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={2} aria-hidden />
          {endedLabel}
        </p>
        {line && (
          <p data-pass-line data-pass-line-phase={line.phase} className="mt-1">
            {passLineText(line)}
          </p>
        )}
        {/* Wrapping, and gapped in both axes: at 375px these two labels do not
            fit on one line in any locale, and fr/nl run longer still. */}
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
          <Link
            href={nextEditionHref}
            data-pass-ended-next
            className="font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500"
          >
            {nextEditionLabel}
          </Link>
          <Link
            href={goProHref}
            data-pass-ended-pro
            className="font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500"
          >
            {goProLabel}
          </Link>
        </div>
      </div>
    );
  }

  if (gate === "held") {
    // The console's floodlit "this is on" device (globals.css .app-eyebrow:
    // condensed caps, lime tick) — the same treatment task 17 gave the
    // pass-owned paywall, so one pass reads identically wherever it surfaces.
    //
    // `gate === "held"` is derived from the rung being non-null, so the
    // fallback cannot be reached; it is here so no rung is ever invented.
    //
    // The dates sit directly under it (plan C2b, the owner's design A): slate text, the date or the first sentence in ink and, in the last
    // PASS_ENDING_SOON_DAYS, the date in amber. `max-w-sm` keeps a long sentence to a column in the header's tool row at desktop widths.
    return (
      <div className="mb-1 max-w-sm">
        <p data-pass-held data-pass-held-rung={rung ?? undefined} className="app-eyebrow">
          {activeLabels[rung ?? "event_pass"]}
        </p>
        {line && <PassLineView line={line} className="mt-0.5" />}
      </div>
    );
  }

  // `none` is the one state that SELLS, so it is the one the sale switch turns off (A3). The held / ended / closed cards above
  // are facts about a competition and stay, off sale or not.
  if (!canBuy || !onSale("event_pass")) return null;

  // Deliberately NOT `data-pass-cta` — that selector belongs to the paywall's
  // button and an e2e assertion counts it to prove the gate stopped re-selling
  // a held pass. A discovery link answering to it would break that proof.
  return (
    <Link
      href={href}
      data-pass-entry
      // `max-sm:min-h-11` (review 7): at 26px tall this was the shortest
      // tappable thing on the phone competition page, 18px under the floor —
      // and the closed branch above already earned that same fix.
      className="mb-1 inline-flex items-center gap-1.5 rounded-full border border-lime-300 bg-lime-50 px-2.5 py-1 text-xs font-semibold text-lime-900 transition hover:border-lime-400 hover:bg-lime-100 max-sm:min-h-11"
    >
      <Ticket className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
      {buyLabel}
    </Link>
  );
}

/**
 * The pass entry, optionally in a layout wrapper that exists ONLY while the entry does.
 *
 * `wrapperClassName` is for a caller that places the entry with a class of its own (the competition header's `max-md:order-5`).
 * A wrapper the page rendered itself stayed in the DOM as an empty flex item whenever the entry said nothing — a paid plan, a
 * viewer who cannot buy, and (A3) a pass that is off sale — and an empty flex item still takes a `gap` on either side of it.
 */
export function CompetitionPassEntry({
  wrapperClassName,
  ...props
}: Parameters<typeof usePassEntryNode>[0] & { wrapperClassName?: string }) {
  const node = usePassEntryNode(props);
  if (node === null || wrapperClassName === undefined) return node;
  return <div className={wrapperClassName}>{node}</div>;
}
