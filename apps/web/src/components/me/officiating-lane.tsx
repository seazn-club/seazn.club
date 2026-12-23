"use client";
// The Officiating tab of /me (option B, owner 2026-12-23): the next match first, on the night card the Matches tab uses, then what
// needs an answer, what was accepted, what was declined, the days the person can't do, and what is finished. What goes where is
// officiating-model.ts's. Mounted only for a linked official; an invite still waiting sits above the tabs (`pending-invites.tsx`),
// where somebody with no official record yet sees it too.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Zoned } from "@/components/client-time";
import { BlockedDays } from "@/components/me/blocked-days";
import { publicMatchPage } from "@/components/me/matches-model";
import { FinishedDuties } from "@/components/me/officiating-finished";
import {
  canTakeBack,
  isScoringTime,
  isToday,
  matchesOf,
  officiatingSections,
  rolesThat,
  standingOf,
  withAnswer,
  type DayGroup,
  type OfficiatingMatch,
} from "@/components/me/officiating-model";
import {
  MatchDetails,
  MatchNames,
  OFF_HEADING,
  OFF_ROW,
  RoleAnswers,
  useOfficiatingWords,
} from "@/components/me/officiating-parts";
import { useNow } from "@/components/public-site/match-centre/use-now";
import { apiV1 } from "@/lib/client-v1";
import type { MessageKey } from "@/lib/messages";
import { routes } from "@/lib/routes";
import { scoreStatusLabel } from "@/lib/score-status-label";
import type { MyBlackout, MyOfficiatingAssignment, OfficiatingResponse } from "@/server/usecases/me-officiating";

/** How often the tab re-reads the clock: the next match, "Score this match" and the last moment to take a declined match back all
 *  follow it. Kick-offs are whole minutes, so a minute is as fresh as the rules can be. Read once here, for every card. */
const NOW_TICK_MS = 60_000;

/** A knockout match that ended level: the organiser settles it, so there is nothing to score, only to view (ruling D-H3). */
const HELD_STATUS = "needs_decision";

type Answer = "accepted" | "declined";
/** Sends one answer for each match and says which did not go through; the ones that did stay. */
type SendAnswer = (matches: readonly OfficiatingMatch[], answer: Answer, reason?: string) => Promise<{ match: OfficiatingMatch; error: string }[]>;

/** The section a match stands in, by where its answers stand. */
const SECTION = {
  pending: "me-official-waiting",
  accepted: "me-official-accepted",
  declined: "me-official-declined",
} as const satisfies Record<OfficiatingResponse, string>;

/** What the server sent, changed here at once by an answer, and replaced whenever the page sends it again. */
function useSent<T>(sent: T) {
  const [state, setState] = useState({ sent, value: sent });
  if (state.sent !== sent) setState({ sent, value: sent });
  const change = (to: (value: T) => T) => setState((s) => ({ ...s, value: to(s.value) }));
  return [state.value, change] as const;
}

export function OfficiatingLane({
  assignments,
  completed,
  blackouts,
  myAverage = null,
}: {
  assignments: MyOfficiatingAssignment[];
  completed: MyOfficiatingAssignment[];
  blackouts: MyBlackout[];
  /** The official's own average over every organisation, from three marks on (D4); null below that. */
  myAverage?: { average: number; count: number } | null;
}) {
  const { msg, match, list } = useOfficiatingWords();
  const router = useRouter();
  const now = useNow(NOW_TICK_MS);
  const [rows, changeRows] = useSent(assignments);
  const [days, changeDays] = useSent(blackouts);
  // The matches being answered: until that is done nothing else can answer them, or an "Accept all" would undo a later Decline.
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  // An answered card moves to another section, so what happened is said as well. The pressed button goes with it: focus left on
  // nothing goes to the heading of the section it was in, or to the tab when that section is gone too.
  const [done, setDone] = useState<{ said: string; from: string } | null>(null);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (done === null || document.activeElement !== document.body) return;
    (document.getElementById(done.from) ?? root.current)?.focus({ preventScroll: true });
  }, [done]);

  const send: SendAnswer = async (matches, answer, reason = "") => {
    const failed: { match: OfficiatingMatch; error: string }[] = [];
    const answered: string[] = [];
    const ids = matches.map((m) => m.fixture_id);
    setSending((all) => new Set([...all, ...ids]));
    for (const m of matches) {
      try {
        // Another device can answer in the same moment: what comes back is what is stored.
        const { response } = await apiV1<{ response: OfficiatingResponse }>(`/api/v1/me/fixtures/${m.fixture_id}/officiating-response`, {
          method: "PATCH",
          json: { response: answer, decline_reason: answer === "declined" ? reason.trim() || null : null },
        });
        changeRows((all) => withAnswer(all, m.fixture_id, response));
        if (response === answer) answered.push(match(m));
      } catch (err) {
        failed.push({ match: m, error: err instanceof Error ? err.message : msg("me.off.failed") });
      }
    }
    setSending((all) => new Set([...all].filter((id) => !ids.includes(id))));
    const said = msg(answer === "accepted" ? "me.off.youAccepted" : "me.off.youDeclined", { matches: list(answered) });
    setDone({ said: answered.length > 0 ? said : "", from: SECTION[standingOf(matches[0]!)] });
    router.refresh();
    return failed;
  };

  const { next, waiting, waitingCount, accepted, declined } = officiatingSections(matchesOf(rows), now);
  const shared = { now, blocked: new Set(days.map((d) => d.date)), sending, send };
  return (
    <section ref={root} tabIndex={-1} aria-label={msg("me.off.title")} className="outline-none">
      <p role="status" className="sr-only">
        {done?.said}
      </p>
      {rows.length === 0 && completed.length === 0 && (
        <p className="card mb-8 p-4 text-sm text-slate-500">{msg("me.off.empty")}</p>
      )}
      {next && <NextCard key={next.fixture_id} m={next} {...shared} />}
      <Days id={SECTION.pending} title={msg("me.off.waiting", { count: waitingCount })} groups={waiting} {...shared} />
      <Days id={SECTION.accepted} title={msg("me.off.accepted")} groups={accepted} {...shared} />
      <Days id={SECTION.declined} title={msg("me.off.declined")} groups={declined} {...shared} />
      <BlockedDays days={days} change={changeDays} />
      {completed.length > 0 && <FinishedDuties matches={matchesOf(completed)} average={myAverage} />}
      {/* What is still to come, as a file (`buildMyRotaDoc`): with nothing to come there is no timetable. */}
      {rows.length > 0 && (
        <a
          href="/api/v1/me/rota.pdf"
          className="mb-8 inline-flex min-h-11 items-center text-sm font-medium text-purple-700 underline underline-offset-2 hover:text-purple-800"
        >
          {msg("me.off.rota")}
        </a>
      )}
    </section>
  );
}

interface Shared {
  now: number;
  blocked: ReadonlySet<string>;
  sending: ReadonlySet<string>;
  send: SendAnswer;
}

/** One match that has an accepted role, on the same night card as the Matches tab's next match. */
function NextCard({ m, now, blocked, sending, send }: Shared & { m: OfficiatingMatch }) {
  const { msg, day } = useOfficiatingWords();
  const today = isToday(m, now);
  const live = m.fixture_status === "in_play";
  const link = matchLink(m, now);
  const publicPage = publicMatchPage(m, m.fixture_id);
  const scores = isScoringTime(m, now);
  return (
    <section data-testid="me-official-next" className="app-empty-tile mb-8 rounded-2xl p-5 sm:p-6">
      <div data-testid="me-official-card" data-fixture-id={m.fixture_id}>
        <h2 className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-lime-400">
          {live && <span>{msg("me.off.next.live")}</span>}
          {/* The day is said once: here, unless the match is being played on it. */}
          {m.day !== null && !(live && today) && (
            <span className="first-letter:uppercase">
              {live ? day(m.day) : today ? msg("me.off.next.today") : msg("me.off.next.on", { day: day(m.day) })}
            </span>
          )}
          <HeldBadge m={m} />
        </h2>
        {/* The second, local time is teal for a light page; on this card it takes the card's own ink. */}
        {(m.scheduled_at !== null || m.court_name !== null) && (
          <p className="app-display mt-2 flex min-h-10 flex-wrap items-baseline gap-x-3 text-3xl font-bold leading-tight text-cream [--tz-you:color-mix(in_srgb,var(--color-cream)_75%,transparent)] sm:min-h-12 sm:text-4xl">
            {m.scheduled_at !== null && <VenueTime m={m} className="normal-case" />}
            {m.court_name !== null && (
              <span className="min-w-0 normal-case text-cream/80 [overflow-wrap:anywhere]">{m.court_name}</span>
            )}
          </p>
        )}
        <p className="app-display mt-1 text-2xl font-bold leading-tight text-cream [overflow-wrap:anywhere] sm:text-3xl">
          <MatchNames m={m} vsClassName="text-cream/50" />
        </p>
        <p className="mt-1.5 text-sm text-cream/70 [overflow-wrap:anywhere]">
          <MatchDetails m={m} court={false} />
        </p>
        <RoleAnswers m={m} onDark />
        <BlockedNote m={m} blocked={blocked} />
        <div className="mt-4 flex flex-wrap items-start gap-2">
          {link && (
            <Link
              href={link.href}
              className={`btn min-h-11 max-sm:w-full ${
                scores ? "bg-lime-400 font-semibold text-night hover:bg-lime-300" : "border border-cream/30 text-cream hover:border-cream/60"
              }`}
            >
              {msg(link.label)}
            </Link>
          )}
          {scores && publicPage && (
            <Link href={publicPage} className="btn min-h-11 border border-cream/30 text-cream hover:border-cream/60 max-sm:w-full">
              {msg("me.matchPage")}
            </Link>
          )}
          <AnswerControls m={m} now={now} sending={sending} send={send} onDark />
        </div>
      </div>
    </section>
  );
}

/** A section of matches, a list for each day. One with nothing in it is not on the page. */
function Days({ id, title, groups, ...shared }: Shared & { id: string; title: string; groups: readonly DayGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <section data-testid={id} className="mb-8">
      <h2 id={id} tabIndex={-1} className={`mb-1 ${OFF_HEADING}`}>
        {title}
      </h2>
      {groups.map((group) => (
        <Day key={group.day ?? "no-date"} group={group} {...shared} />
      ))}
    </section>
  );
}

function Day({ group, now, blocked, sending, send }: Shared & { group: DayGroup }) {
  const { msg, day, match, list } = useOfficiatingWords();
  const [failed, setFailed] = useState<string[]>([]);
  const { matches } = group;
  // One that was accepted since, on its own card, is no longer here to name.
  const notAccepted = matches.filter((m) => failed.includes(m.fixture_id));
  // All of a day at once: only where each match waits, and never on a day the person said they can't do.
  const together =
    group.day !== null && !blocked.has(group.day) && matches.length > 1 && matches.every((m) => standingOf(m) === "pending");

  async function acceptAll() {
    setFailed([]);
    setFailed((await send(matches, "accepted")).map((f) => f.match.fixture_id));
  }

  return (
    <div className="mb-4 last:mb-0">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1">
        <h3 className="text-sm text-slate-600 first-letter:uppercase">{group.day === null ? msg("me.off.noDate") : day(group.day)}</h3>
        {together && (
          <button
            type="button"
            data-testid="me-official-accept-all"
            className="btn btn-ghost min-h-11"
            disabled={matches.some((m) => sending.has(m.fixture_id))}
            onClick={() => void acceptAll()}
          >
            {matches.length === 2 ? msg("me.off.acceptBoth") : msg("me.off.acceptAll", { count: matches.length })}
          </button>
        )}
      </div>
      {notAccepted.length > 0 && (
        <p role="alert" className="mb-2 text-sm text-red-600 [overflow-wrap:anywhere]">
          {msg("me.off.notAccepted", { matches: list(notAccepted.map(match)) })}
        </p>
      )}
      <ul className="card overflow-hidden">
        {matches.map((m) => (
          <MatchCard key={m.fixture_id} m={m} now={now} blocked={blocked} sending={sending} send={send} />
        ))}
      </ul>
    </div>
  );
}

function MatchCard({ m, now, blocked, sending, send }: Shared & { m: OfficiatingMatch }) {
  const { msg } = useOfficiatingWords();
  const link = matchLink(m, now);
  return (
    // One card for each match, so its fixture is what names it.
    <li data-testid="me-official-card" data-fixture-id={m.fixture_id} className={OFF_ROW}>
      <p className={`text-[15px] font-semibold text-slate-800 ${m.scheduled_at === null ? "max-md:hidden" : "min-h-6"}`}>
        {m.scheduled_at !== null && <VenueTime m={m} />}
      </p>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="text-[15px] font-semibold text-slate-800">
          <MatchNames m={m} vsClassName="font-normal text-slate-500" />
        </p>
        <p className="mt-0.5 text-[13px] text-slate-500">
          <MatchDetails m={m} />
        </p>
        <RoleAnswers m={m} />
        <HeldBadge m={m} className="mt-1.5" />
        <BlockedNote m={m} blocked={blocked} />
        {link && (
          <Link href={link.href} className="inline-flex min-h-11 items-center text-sm font-medium text-purple-700 hover:underline">
            {msg(link.label)}
          </Link>
        )}
      </div>
      <AnswerControls m={m} now={now} sending={sending} send={send} />
    </li>
  );
}

/** The start on the venue's clock, with the reader's own under it where that differs. Written after hydration, so the line that
 *  holds it keeps its height (`min-h-*`). */
function VenueTime({ m, className = "" }: { m: OfficiatingMatch; className?: string }) {
  return (
    <span className={`tabular-nums ${className}`}>
      <Zoned value={m.scheduled_at} tz={m.venue_tz ?? "UTC"} mode="time" showZone="differs" you="subtitle" />
    </span>
  );
}

function HeldBadge({ m, className = "" }: { m: OfficiatingMatch; className?: string }) {
  const { msg } = useOfficiatingWords();
  if (m.fixture_status !== HELD_STATUS) return null;
  return (
    <span data-held="true" className={`badge bg-amber-100 normal-case text-amber-800 ${className}`}>
      {scoreStatusLabel(msg, m.fixture_status)}
    </span>
  );
}

/** A match on one of the days the person can't do, while it is still theirs or still asked of them. Not "you blocked": an organiser
 *  can mark a day for their own official too, and every club's days are one list here. */
function BlockedNote({ m, blocked }: { m: OfficiatingMatch; blocked: ReadonlySet<string> }) {
  const { msg, day } = useOfficiatingWords();
  const standing = standingOf(m);
  if (m.day === null || !blocked.has(m.day) || standing === "declined") return null;
  return (
    <p data-testid="me-official-blocked" className="mt-2 rounded-lg bg-amber-100 px-3 py-2 text-[13px] text-amber-900 first-letter:uppercase">
      {msg(standing === "pending" ? "me.off.blocked.pending" : "me.off.blocked.accepted", { day: day(m.day) })}
    </p>
  );
}

/** Where a match's link goes and what it says. An accepted official's opens the page they score on, on any day, and says "Score"
 *  only when there is something to score. That page answers 404 to an official who has not accepted (`page-auth.ts`), so until then
 *  the link is the public page, where the competition has one. */
function matchLink(m: OfficiatingMatch, now: number): { href: string; label: MessageKey } | null {
  const page = m.fixture_status === HELD_STATUS ? "me.off.view" : "me.matchPage";
  if (rolesThat(m, "accepted").length === 0) {
    const href = standingOf(m) === "pending" ? publicMatchPage(m, m.fixture_id) : null;
    return href === null ? null : { href, label: page };
  }
  return {
    href: routes.fixture(m.org_slug, m.competition_slug, m.division_slug, m.fixture_no),
    label: isScoringTime(m, now) ? "me.off.score" : page,
  };
}

/** Accept and Decline while a role waits, Accept alone while a declined one can still be taken back, otherwise nothing. */
function AnswerControls({ m, now, sending, send, onDark = false }: Omit<Shared, "blocked"> & { m: OfficiatingMatch; onDark?: boolean }) {
  const { msg } = useOfficiatingWords();
  // null until Decline is pressed, and false once it was cancelled: focus goes back to Decline then, and not on arrival.
  const [declining, setDeclining] = useState<boolean | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const busy = sending.has(m.fixture_id);
  const waiting = standingOf(m) === "pending";
  if (!waiting && !canTakeBack(m, now)) return null;

  async function respond(answer: Answer) {
    setError(null);
    const [failed] = await send([m], answer, reason);
    if (failed) setError(failed.error);
    else setDeclining(null);
  }

  const quiet = onDark ? "btn border border-cream/30 text-cream hover:border-cream/60" : "btn btn-ghost";
  const accept = (className: string) => (
    <button
      type="button"
      data-testid="me-official-accept"
      className={`${className} min-h-11 flex-1 md:flex-none`}
      disabled={busy}
      onClick={() => void respond("accepted")}
    >
      {msg("me.off.accept")}
    </button>
  );
  return (
    <div className={`grid gap-2 ${waiting && declining ? "md:col-span-full" : ""}`}>
      {waiting && declining ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            // `.input` sets its own padding; `py-1.5 text-sm` beside it wins under Tailwind's utilities layer and drops this under
            // the repo's 44px touch floor (S13/#422 W11). `min-h-11` survives it. `basis-52`, not `flex-1`: from a zero basis the
            // two buttons beside it left 28px to type in at 320; now it takes its own line there.
            className="input min-h-11 min-w-0 grow basis-52 py-1.5 text-sm"
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={msg("me.off.reasonPlaceholder")}
            aria-label={msg("me.off.reasonPlaceholder")}
          />
          <button
            type="button"
            data-testid="me-official-decline-confirm"
            className="btn btn-primary min-h-11"
            disabled={busy}
            onClick={() => void respond("declined")}
          >
            {msg("me.off.confirmDecline")}
          </button>
          <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={() => setDeclining(false)}>
            {msg("me.off.cancel")}
          </button>
        </div>
      ) : waiting ? (
        <div className="flex gap-2">
          <button
            type="button"
            data-testid="me-official-decline"
            className={`${quiet} min-h-11 flex-1 md:flex-none`}
            autoFocus={declining === false}
            disabled={busy}
            onClick={() => setDeclining(true)}
          >
            {msg("me.off.decline")}
          </button>
          {accept("btn btn-primary")}
        </div>
      ) : (
        <div className="flex">{accept(quiet)}</div>
      )}
      {error && (
        <p role="alert" className={`text-[13px] ${onDark ? "text-red-300" : "text-red-600"}`}>
          {error}
        </p>
      )}
    </div>
  );
}
