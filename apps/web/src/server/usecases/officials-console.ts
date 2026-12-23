import "server-only";
// The Directory's officials: one page of an organisation's officials, searched and filtered in the database, what is done to several of them
// at once, and the page of one. Not `listOfficials` and `listOfficialsForConsole`: those answer everybody at once, for the public API and the schedule.
import type postgres from "postgres";
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n-constants";
import { inviteWordOf } from "@/lib/invite-status";
import { likePattern } from "@/lib/like-pattern";
import { msgFor } from "@/lib/messages-i18n";
import { OFFICIALS_INVITE_MAX, OFFICIALS_ROLES_MAX, usableOfficialRoles } from "@/lib/official-roles";
import { resolveSlotLabel, type SlotLabel, type SlotLabelLookup } from "@/lib/slot-label";
import { resolveVenueTz } from "@/lib/tz";
import { zonedDateInput } from "@/lib/zoned-datetime";
import { assertUuid, type AuthCtx } from "@/server/api-v1/auth";
import { dispatchNow, latestEmailStatus, type AttemptOutcome } from "@/server/email-outbox";
import { log } from "@/server/logger";
import type { ConsoleListPage, ConsoleListQuery } from "./clubs-teams-list";
import { inviteOfficial, type OfficialConsoleRow } from "./officials";
import { requireSessionEditor } from "./person-claims";
import { getPersonForConsole, type PersonRow } from "./persons";

type Tx = postgres.TransactionSql;

/** The person's open invite: sent, and neither accepted, revoked nor run out. For a query over `officials o`. */
const openClaim = (tx: Tx) => tx`
  person_claims pc where pc.person_id = o.person_id and pc.claimed_at is null and pc.revoked_at is null and pc.expires_at > now()`;
const openInvite = (tx: Tx) => tx`exists (select 1 from ${openClaim(tx)})`;

/** What the console shows of an official. For a query over `officials o left join persons p`. */
const consoleRow = (tx: Tx) => tx`
  o.id, o.person_id, o.entrant_id, o.display_name, o.email, o.role_keys, o.home_pool_id, o.max_per_day, o.created_at,
  (p.user_id is not null) as claimed, ${openInvite(tx)} as invite_pending`;

/** THE rule for a match an official still has to do. It is to come until it is played, even when its time has passed (the rule of the
 *  official's own list, `me-officiating.ts`); one they declined is not theirs. For a query over `fixture_officials fo` and `fixtures f`. */
const stillToDo = (tx: Tx) => tx`
  fo.response in ('accepted', 'pending') and f.status in ('scheduled', 'in_play', 'needs_decision')`;

const timeZoneOf = async (tx: Tx, orgId: string): Promise<string> => {
  const [org] = await tx<{ timezone: string | null }[]>`select timezone from organizations where id = ${orgId}`;
  return resolveVenueTz(org?.timezone);
};

/** An official who can still take a match on `day`: it is not blocked, and there are fewer matches on it than their daily limit. A match
 *  counts once however many roles they have in it, and not when they declined it or it was called off. The day is the organisation's. */
const freeOn = (tx: Tx, day: string, tz: string) => tx`
  not exists (select 1 from official_availability a where a.official_id = o.id and a.date = ${day}::date)
  and (o.max_per_day is null or o.max_per_day > (
    select count(distinct f.id)
      from fixture_officials fo join fixtures f on f.id = fo.fixture_id
     where fo.official_id = o.id and fo.response in ('accepted', 'pending') and f.status <> 'cancelled'
       and f.scheduled_at >= (${day}::date::timestamp at time zone ${tz})
       and f.scheduled_at < ((${day}::date + 1)::timestamp at time zone ${tz})))`;

/** Who is on the Officials list. */
export interface OfficialsWanted {
  /** Part of a name, any capitalisation, matched literally. Blank is no filter. */
  q: string;
  /** A role key they have, whichever others they have too. */
  role: string | null;
  /** Only officials with no login: "no" is the ones without an open invite, whether or not an email is saved for them, "open" the ones who
   *  have one. */
  invited: "no" | "open" | null;
  /** YYYY-MM-DD, a day of the calendar (`officialsQueryOf` lets nothing else through). */
  freeOn: string | null;
}

/** Counts them, and hands `read` the total with the condition they are picked by: over `officials o left join persons p`. */
function amongOfficials<T>(
  auth: AuthCtx,
  query: OfficialsWanted,
  read: (tx: Tx, total: number, matching: postgres.PendingQuery<postgres.Row[]>) => Promise<T>,
): Promise<T> {
  const text = query.q.trim();
  return withTenant(auth.orgId, async (tx) => {
    const free = query.freeOn === null ? tx`` : tx`and ${freeOn(tx, query.freeOn, await timeZoneOf(tx, auth.orgId))}`;
    const matching = tx`
      o.org_id = ${auth.orgId}
      ${text ? tx`and o.display_name ilike ${likePattern(text)} escape '\\'` : tx``}
      ${query.role === null ? tx`` : tx`and o.role_keys ? ${query.role}`}
      ${query.invited === null ? tx`` : tx`and p.user_id is null and ${query.invited === "no" ? tx`not` : tx``} ${openInvite(tx)}`}
      ${free}`;
    const [{ total }] = await tx<[{ total: number }]>`
      select count(*)::int as total from officials o left join persons p on p.id = o.person_id where ${matching}`;
    return read(tx, total, matching);
  });
}

/** How many the list has. */
export const officialsTotal = (auth: AuthCtx, query: OfficialsWanted): Promise<number> => amongOfficials(auth, query, async (_tx, total) => total);

export function listOfficialsPage(auth: AuthCtx, query: ConsoleListQuery & OfficialsWanted): Promise<ConsoleListPage<OfficialConsoleRow>> {
  // Counted first, so that a page past the end can show the last one.
  return amongOfficials(auth, query, async (tx, total, matching) => {
    const pages = Math.max(1, Math.ceil(total / query.per));
    const page = Math.min(query.page, pages);
    const items = await tx<OfficialConsoleRow[]>`
      select ${consoleRow(tx)}
      from officials o left join persons p on p.id = o.person_id
      where ${matching}
      order by lower(o.display_name), o.id
      limit ${query.per} offset ${(page - 1) * query.per}`;
    return { items, total, page, pages };
  });
}

/** What an official's row says beside who they are. Days are of the organisation's calendar, YYYY-MM-DD. */
export interface OfficialUpNext {
  /** The next day they blocked, today included. */
  blockedOn: string | null;
  /** The day their open invite was sent. */
  invitedOn: string | null;
  /** The competition of their next match, and how many matches they still have in it. */
  next: { matches: number; competition: string } | null;
}

/** The above for a page of officials, by official id, in one query. */
export async function officialsUpNext(auth: AuthCtx, officialIds: readonly string[]): Promise<Map<string, OfficialUpNext>> {
  if (officialIds.length === 0) return new Map();
  return withTenant(auth.orgId, async (tx) => {
    const tz = await timeZoneOf(tx, auth.orgId);
    const rows = await tx<(OfficialUpNext & { id: string })[]>`
      select o.id,
        (select to_char(min(a.date), 'YYYY-MM-DD') from official_availability a
          where a.official_id = o.id and a.date >= ${zonedDateInput(new Date(), tz)}::date) as "blockedOn",
        (select to_char(max(pc.created_at) at time zone ${tz}, 'YYYY-MM-DD') from ${openClaim(tx)}) as "invitedOn",
        (select jsonb_build_object('matches', count(*) over (partition by m.competition_id), 'competition', m.competition)
           from (select distinct f.id, f.scheduled_at, c.id as competition_id, c.name as competition
                   from fixture_officials fo
                   join fixtures f on f.id = fo.fixture_id
                   join divisions d on d.id = f.division_id
                   join competitions c on c.id = d.competition_id
                  where fo.official_id = o.id and ${stillToDo(tx)}) m
          order by m.scheduled_at nulls last, m.id
          limit 1) as next
      from officials o
      where o.org_id = ${auth.orgId} and o.id in ${tx([...officialIds])}`;
    return new Map(rows.map(({ id, ...upNext }) => [id, upNext]));
  });
}

/** A match an official still has to do. */
export interface OfficialAssignment {
  fixtureId: string;
  /** Both sides, in the reader's language. */
  title: string;
  /** Everything they do in it, in the order of the role keys, and whether they said yes to it. */
  roles: { key: string; accepted: boolean }[];
  scheduledAt: string | null;
  /** The day it is on, by the organisation's calendar: YYYY-MM-DD. */
  day: string | null;
  competitionSlug: string;
  competitionName: string;
  divisionSlug: string;
  divisionName: string;
  /** They blocked that day. */
  onBlockedDate: boolean;
}

export interface OfficialPage {
  official: OfficialConsoleRow;
  /** The record behind them: whoever has their login or their invite. */
  person: PersonRow | null;
  /** Today, by the organisation's calendar. */
  today: string;
  /** The days they blocked, soonest first: from today on, and a day gone by while a match on it is still to do. */
  blackouts: { date: string; note: string | null }[];
  /** Everything they still have to do, in every competition, soonest first. */
  assignments: OfficialAssignment[];
  /** Their open invite: the day it was sent, and whether its email is known not to have arrived, now that nothing tries it again. */
  invite: { on: string; notDelivered: boolean } | null;
}

/** One official's own page in the Directory. */
export async function officialPage(auth: AuthCtx, officialId: string, locale: Locale = DEFAULT_LOCALE): Promise<OfficialPage> {
  assertUuid(officialId, "official");
  const word: SlotLabelLookup = (key, vars) => msgFor(locale, key, vars);
  type Side = { home: string | null; away: string | null; homeSlot: SlotLabel | null; awaySlot: SlotLabel | null };
  const { invite, sentTo, ...read } = await withTenant(auth.orgId, async (tx) => {
    const [official] = await tx<OfficialConsoleRow[]>`
      select ${consoleRow(tx)}
      from officials o left join persons p on p.id = o.person_id
      where o.id = ${officialId} and o.org_id = ${auth.orgId}`;
    if (!official) throw new HttpError(404, "official not found");
    const tz = await timeZoneOf(tx, auth.orgId);
    const matches = await tx<(Omit<OfficialAssignment, "title" | "scheduledAt" | "onBlockedDate"> & Side & { at: Date | null })[]>`
      select f.id as "fixtureId", f.scheduled_at as at, to_char(f.scheduled_at at time zone ${tz}, 'YYYY-MM-DD') as day,
             c.slug as "competitionSlug", c.name as "competitionName", d.slug as "divisionSlug", d.name as "divisionName",
             h.display_name as home, a.display_name as away, f.home_slot_label as "homeSlot", f.away_slot_label as "awaySlot", mine.roles
      from (select fo.fixture_id, jsonb_agg(jsonb_build_object('key', fo.role_key, 'accepted', fo.response = 'accepted') order by fo.role_key) as roles
              from fixture_officials fo join fixtures f on f.id = fo.fixture_id
             where fo.official_id = ${officialId} and fo.org_id = ${auth.orgId} and ${stillToDo(tx)}
             group by fo.fixture_id) mine
      join fixtures f on f.id = mine.fixture_id
      join divisions d on d.id = f.division_id
      join competitions c on c.id = d.competition_id
      left join entrants h on h.id = f.home_entrant_id
      left join entrants a on a.id = f.away_entrant_id
      order by f.scheduled_at nulls last, f.id`;
    const blocked = await tx<OfficialPage["blackouts"]>`
      select date::text as date, note from official_availability
      where official_id = ${officialId} and org_id = ${auth.orgId} order by date`;
    const [open] = await tx<{ on: string; sentAt: Date }[]>`
      select to_char(pc.created_at at time zone ${tz}, 'YYYY-MM-DD') as on, pc.created_at as "sentAt"
      from officials o, ${openClaim(tx)} and o.id = ${officialId}`;
    // One person can be two officials here, and either can have been invited for both.
    const entries = open ? await tx<{ id: string }[]>`
      select id from officials where person_id = ${official.person_id} and org_id = ${auth.orgId}` : [];

    const today = zonedDateInput(new Date(), tz);
    const blockedDays = new Set(blocked.map((b) => b.date));
    const assignments = matches.map(({ home, away, homeSlot, awaySlot, at, ...match }): OfficialAssignment => ({
      ...match,
      title: `${home ?? resolveSlotLabel(homeSlot, word, "schedule.tbd")} ${word("schedule.vs")} ${away ?? resolveSlotLabel(awaySlot, word, "schedule.tbd")}`,
      scheduledAt: at?.toISOString() ?? null,
      onBlockedDate: match.day !== null && blockedDays.has(match.day),
    }));
    const blackouts = blocked.filter((b) => b.date >= today || assignments.some((a) => a.day === b.date));
    return { official, today, blackouts, assignments, invite: open, sentTo: entries.map((e) => e.id) };
  });
  // Both have connections of their own, so neither is asked for inside the transaction above.
  const personId = read.official.person_id;
  const [person, notDelivered] = await Promise.all([
    personId === null ? null : getPersonForConsole(auth, personId),
    invite !== undefined && personId !== null && inviteLost(auth.orgId, personId, sentTo, invite.sentAt),
  ]);
  return { ...read, person, invite: invite === undefined ? null : { on: invite.on, notDelivered } };
}

/** Whether the email of the invite made at `sentAt` ended without arriving. It can have been sent from the person's record or from any
 *  official's of theirs, and is queued in the transaction that makes the invite, so an older one belongs to an invite that has ended. */
async function inviteLost(orgId: string, personId: string, officialIds: string[], sentAt: Date): Promise<boolean> {
  const emails = (await Promise.all([
    latestEmailStatus(orgId, "official", officialIds, "official_invite"),
    latestEmailStatus(orgId, "person", [personId], "claim_invite"),
  ])).flat().filter((email) => email.queuedAt >= sentAt);
  const word = emails[0] === undefined ? null : inviteWordOf(emails[0].status);
  return word === "bounced" || word === "not_delivered";
}

/** Every role at least one official has, in alphabetical order. */
export async function listOfficialRolesInUse(auth: AuthCtx): Promise<string[]> {
  return withTenant(auth.orgId, (tx) => rolesInUse(tx, auth.orgId));
}

async function rolesInUse(tx: Tx, orgId: string): Promise<string[]> {
  const rows = await tx<{ role: string }[]>`
    select distinct jsonb_array_elements_text(role_keys) as role from officials where org_id = ${orgId} order by role`;
  return rows.map((row) => row.role);
}

/** The ticked officials, each once, written the way the database answers them. Refuses a request for nobody, and one for more than `max`. */
function distinctIds(officialIds: readonly string[], max: number): string[] {
  const ids = [...new Set(officialIds.map((id) => id.toLowerCase()))];
  if (ids.length === 0 || ids.length > max) throw new HttpError(422, `choose 1 to ${max} officials`);
  return ids;
}

/**
 * Gives every one of these officials these roles: `add` beside the ones they have, `replace` instead of them. Answers with how many officials
 * that was. All of them or none: one the organisation does not have (another organisation's is the same) refuses the whole request, and so
 * does a role it cannot use. The one place a plan check on several roles per official goes.
 */
export async function setOfficialsRoles(
  auth: AuthCtx,
  officialIds: string[],
  roleKeys: string[],
  mode: "add" | "replace",
): Promise<number> {
  const ids = distinctIds(officialIds, OFFICIALS_ROLES_MAX);
  const roles = [...new Set(roleKeys)];
  if (roles.length === 0) throw new HttpError(422, "choose at least one role");
  return withTenant(auth.orgId, async (tx) => {
    // Locked in one order, so that two of these at once wait for each other instead of for ever.
    const found = await tx`select id from officials where org_id = ${auth.orgId} and id in ${tx(ids)} order by id for update`;
    if (found.length !== ids.length) throw new HttpError(404, "official not found");
    const usable = usableOfficialRoles(await rolesInUse(tx, auth.orgId));
    const unknown = roles.find((role) => !usable.includes(role));
    if (unknown !== undefined) throw new HttpError(422, `unknown role: ${unknown}`);
    const given = tx`${tx.json(roles)}::jsonb`;
    const { count } = await tx`
      update officials o set role_keys = ${mode === "replace" ? given : tx`(
        select jsonb_agg(role order by place) from (
          select role, min(place) as place from jsonb_array_elements_text(o.role_keys || ${given}) with ordinality as r (role, place) group by role
        ) once)`}
      where o.org_id = ${auth.orgId} and o.id in ${tx(ids)}`;
    return count;
  });
}

export type InviteSkip = "no_email" | "linked" | "pending";

export interface OfficialsInvited {
  /** Their email went out, or is still queued: behind the others, or to be tried again after a first attempt that did not get through. */
  sent: string[];
  skipped: { id: string; reason: InviteSkip }[];
  /** Their email did not go out and is not tried again. They have no invite from this request, so they can be invited again. */
  failed: string[];
}

/**
 * Invites each of these officials at their saved email, with the single invite's own code (`inviteOfficial`) and so its mail. Officials without
 * an email, with a login, or with an invite still open are left out and named. One whose invite fails does not stop the others.
 */
export async function inviteOfficials(auth: AuthCtx, officialIds: string[], origin: string): Promise<OfficialsInvited> {
  // The single invite's own rule, asked before anything is read.
  requireSessionEditor(auth);
  const ids = distinctIds(officialIds, OFFICIALS_INVITE_MAX);
  type Asked = { id: string; person_id: string | null; email: string | null; claimed: boolean; invite_pending: boolean };
  const rows = await withTenant(auth.orgId, (tx) => tx<Asked[]>`
    select o.id, o.person_id, o.email, (p.user_id is not null) as claimed, ${openInvite(tx)} as invite_pending
    from officials o left join persons p on p.id = o.person_id
    where o.org_id = ${auth.orgId} and o.id in ${tx(ids)}`);
  if (rows.length !== ids.length) throw new HttpError(404, "official not found");
  const byId = new Map(rows.map((row) => [row.id, row]));

  const result: OfficialsInvited = { sent: [], skipped: [], failed: [] };
  const made: { id: string; claimId: string; outboxId: string | null }[] = [];
  /** Who was invited for a person: two entries can be one person, whose second invite would end the first. */
  const invitedAs = new Map<string, string>();
  const twins: { id: string; of: string }[] = [];
  for (const id of ids) {
    const { person_id, email, claimed, invite_pending } = byId.get(id)!;
    const reason: InviteSkip | null = claimed ? "linked" : invite_pending ? "pending" : null;
    const twin = reason === null && person_id ? invitedAs.get(person_id) : undefined;
    if (twin !== undefined) {
      twins.push({ id, of: twin });
      continue;
    }
    if (reason || !email) {
      result.skipped.push({ id, reason: reason ?? "no_email" });
      continue;
    }
    try {
      const { claim, outboxId } = await inviteOfficial(auth, id, email, origin);
      if (person_id) invitedAs.set(person_id, id);
      made.push({ id, claimId: claim.id, outboxId });
    } catch (err) {
      // They accepted an invite since the read above.
      if (err instanceof HttpError && err.code === "ALREADY_CLAIMED") result.skipped.push({ id, reason: "linked" });
      else {
        log.error({ err, orgId: auth.orgId, officialId: id }, "officials: an invite of several failed");
        result.failed.push(id);
      }
    }
  }

  // Every invite is committed. The first attempts are spaced out and share one time budget, so the last of a long list stay queued for the
  // outbox's worker ("deferred"), as does one to be tried again ("retrying"). Three answers are final: that email never goes out.
  const outcomes = await dispatchNow(made.flatMap((m) => m.outboxId ?? []));
  const never = new Set<AttemptOutcome | undefined>(["dead", "suppressed", "expired"]);
  const lost = made.filter((m) => m.outboxId === null || never.has(outcomes.get(m.outboxId)));
  result.sent = made.filter((m) => !lost.includes(m)).map((m) => m.id);
  result.failed.push(...lost.map((m) => m.id));
  for (const { id, of } of twins) {
    if (!result.failed.includes(of)) result.skipped.push({ id, reason: "pending" });
    else if (byId.get(id)!.email) result.failed.push(id);
    else result.skipped.push({ id, reason: "no_email" });
  }
  await takeBack(auth, lost.map((m) => m.claimId));
  return result;
}

/** Ends invites nobody received: these ones by id, and not whatever is open for the person, which can be somebody else's newer invite. */
async function takeBack(auth: AuthCtx, claimIds: string[]): Promise<void> {
  if (claimIds.length === 0) return;
  try {
    await withTenant(auth.orgId, (tx) => tx`
      update person_claims set revoked_at = now() where id in ${tx(claimIds)} and claimed_at is null and revoked_at is null`);
  } catch (err) {
    // The other emails have left, and the answer has to say so: these stay open, and a new invite replaces them.
    log.error({ err, orgId: auth.orgId, claims: claimIds.length }, "officials: invites whose email failed could not be taken back");
  }
}
