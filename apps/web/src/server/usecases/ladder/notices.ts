import "server-only";
// The emails a ladder challenge owes (W7b PR 2 Task 4). Each write that tells somebody something calls here INSIDE its own transaction, so a mail is
// queued if and only if the write stands, and at most once per account. The outbox's worker sends them.
//
// A player's mail goes to whoever may act for that side (ladder-selfserve/acting.ts), so a side with no linked account gets none: its organiser acts.
// It names the other side as the public page does (a youth division's names are masked). The organiser's mail has the names as they are.
import type postgres from "postgres";
import { ladderChallengedEmail, ladderDeadlineNearEmail, ladderResultDisputedEmail, ladderResultReportedEmail, type EmailContent } from "@/lib/email";
import type { Locale } from "@/lib/i18n-constants";
import { REPORT_STANDS_AFTER_HOURS } from "@/lib/ladder/self-serve";
import { resolveVenueTz } from "@/lib/tz";
import { enqueueEmailOnce, expiryWithin, onceKey, recipientLocale, type OutboxKind } from "@/server/email-outbox";
import type { ReportedResult } from "../ladder-selfserve/challenge-row";

/** What happened to a challenge, by its match. Everything a notice says is on the challenge's row, already written when this is called. */
export interface LadderNotice {
  /** `challenged`: sent, whoever sent it - for the player challenged. `reported`: a result waits for the other side. `disputed`: for the organiser.
   *  `reply_due`, `play_due`: a date is near - for the player challenged, for both sides. */
  kind: "challenged" | "reported" | "disputed" | "reply_due" | "play_due";
  fixtureId: string;
  /** `reported`: the score replaces one the same side had sent. */
  changed?: boolean;
}

interface NoticeRow {
  org_id: string;
  challenger: string;
  defender: string;
  reply_due_at: Date;
  play_due_at: Date | null;
  reported_result: ReportedResult | null;
  reported_by: string | null;
  reported_at: Date | null;
  dispute_note: string | null;
  org_name: string;
  org_slug: string;
  tz: string | null;
  default_locale: string | null;
  competition_name: string;
  competition_slug: string;
  division_name: string;
  division_slug: string;
  youth: boolean;
  player_name_display: string | null;
}

/** One mail to write: its kind, what makes it unlike the challenge's other mails of that kind, and when it is worth nothing. */
interface Mail {
  kind: OutboxKind;
  key: string;
  until: Date | null;
  render: (locale: Locale) => Promise<EmailContent>;
}

/** Queue what `notice` owes; returns how many mails that was. The first one that tells the player challenged what a late reply costs is kept on the
 *  challenge (`told_at`, V609): without it no date takes the match from them (challenge-row.ts `walkoverHeld`). */
export async function noticeLadder(tx: postgres.TransactionSql, { kind, fixtureId, changed = false }: LadderNotice): Promise<number> {
  const [row] = await tx<NoticeRow[]>`
    select c.org_id, c.challenger_entrant_id as challenger, c.defender_entrant_id as defender, c.reply_due_at, c.play_due_at, c.reported_result,
           c.reported_by_entrant_id as reported_by, c.reported_at, c.dispute_note, o.name as org_name, o.slug as org_slug, o.timezone as tz,
           o.default_locale, comp.name as competition_name, comp.slug as competition_slug, d.name as division_name, d.slug as division_slug, d.youth,
           d.player_name_display
      from ladder_challenges c
      join fixtures f on f.id = c.fixture_id
      join divisions d on d.id = f.division_id
      join competitions comp on comp.id = d.competition_id
      join organizations o on o.id = c.org_id
     where c.fixture_id = ${fixtureId}`;
  const c = row!;
  const sides = await tx<{ id: string; kind: string; display_name: string }[]>`
    select id, kind, display_name from entrants where id in (${c.challenger}, ${c.defender})`;
  const stored = new Map(sides.map((s) => [s.id, s.display_name]));
  const where = { orgName: c.org_name, competitionName: c.competition_name, divisionName: c.division_name, tz: resolveVenueTz(c.tz) };
  const other = (side: string) => (side === c.challenger ? c.defender : c.challenger);
  const queue = async (userId: string, mail: Mail): Promise<number> => {
    const [account] = await tx<{ email: string | null }[]>`select email from users where id = ${userId} and deleted_at is null`;
    if (!account?.email) return 0;
    const content = await mail.render(await recipientLocale(tx, { pick: null, userId, orgDefault: c.default_locale }));
    const id = await enqueueEmailOnce(tx, {
      kind: mail.kind,
      refType: "ladder_challenge",
      refId: fixtureId,
      dedupeKey: onceKey(mail.kind, "ladder_challenge", fixtureId, `${mail.key}:${userId}`),
      orgId: c.org_id,
      to: account.email,
      recipientUserId: userId,
      ...content,
      transactional: true,
      expiresAt: expiryWithin(mail.until),
    });
    return id === null ? 0 : 1;
  };
  const result = (nameOf: ReadonlyMap<string, string>) => ({
    reporter: nameOf.get(c.reported_by!)!,
    headline: c.reported_result!.headline,
    winner: c.reported_result!.winner === null ? null : nameOf.get(c.reported_result!.winner)!,
  });
  const pair = (nameOf: ReadonlyMap<string, string>) => ({ challenger: nameOf.get(c.challenger)!, opponent: nameOf.get(c.defender)! });

  let queued = 0;
  if (kind === "disputed") {
    const args = {
      ...where, ...pair(stored), ...result(stored), disputer: stored.get(other(c.reported_by!))!, note: c.dispute_note,
      orgSlug: c.org_slug, competitionSlug: c.competition_slug, divisionSlug: c.division_slug,
    };
    const organisers = await tx<{ user_id: string }[]>`select user_id from org_members where org_id = ${c.org_id} and role in ('owner', 'admin') order by user_id`;
    for (const { user_id } of organisers) {
      queued += await queue(user_id, {
        kind: "ladder_result_disputed", key: c.reported_at!.toISOString(), until: null, render: (locale) => ladderResultDisputedEmail(args, locale),
      });
    }
    return queued;
  }

  // At the call, never at module load: both read through the scoring files, which import this folder.
  const { ladderActorsOf } = await import("../ladder-selfserve/acting");
  const { maskPublicEntrantNames } = await import("@/server/public-site/data");
  const shown = new Map((await maskPublicEntrantNames(sides, c, tx)).map((s) => [s.id, s.display_name]));
  const told = kind === "reported" ? [other(c.reported_by!)] : kind === "play_due" ? [c.challenger, c.defender] : [c.defender];
  const actors = await ladderActorsOf(tx, told);
  for (const side of told) {
    const nameOf = new Map(shown).set(side, stored.get(side)!);
    const match = { ...where, ...pair(nameOf) };
    const mail = ((): Mail => {
      switch (kind) {
        case "challenged":
          return {
            kind: "ladder_challenged", key: "sent", until: c.reply_due_at,
            render: (locale) => ladderChallengedEmail({ ...match, replyDue: c.reply_due_at.toISOString() }, locale),
          };
        case "reported": {
          const countsAt = new Date(c.reported_at!.getTime() + REPORT_STANDS_AFTER_HOURS * 3_600_000);
          const args = { ...match, ...result(nameOf), changed, hours: REPORT_STANDS_AFTER_HOURS, countsAt: countsAt.toISOString() };
          return { kind: "ladder_result_reported", key: c.reported_at!.toISOString(), until: countsAt, render: (locale) => ladderResultReportedEmail(args, locale) };
        }
        case "reply_due":
          return {
            kind: "ladder_deadline_near", key: "reply", until: c.reply_due_at,
            render: (locale) => ladderDeadlineNearEmail({ ...match, deadline: "reply", due: c.reply_due_at.toISOString() }, locale),
          };
        case "play_due":
          return {
            kind: "ladder_deadline_near", key: "play", until: c.play_due_at,
            render: (locale) => ladderDeadlineNearEmail({ ...match, deadline: "play", rival: nameOf.get(other(side))!, due: c.play_due_at!.toISOString() }, locale),
          };
      }
    })();
    for (const userId of actors.get(side) ?? []) queued += await queue(userId, mail);
  }
  if (queued > 0 && (kind === "challenged" || kind === "reply_due")) {
    await tx`update ladder_challenges set told_at = coalesce(told_at, now()) where fixture_id = ${fixtureId}`;
  }
  return queued;
}
