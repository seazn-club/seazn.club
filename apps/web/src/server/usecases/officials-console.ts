import "server-only";
// The Directory's Officials list: one page of an organisation's officials, searched and filtered in the database, and what is done to several
// of them at once. Not `listOfficials` and `listOfficialsForConsole`: those answer everybody at once, for the public API and the schedule.
import type postgres from "postgres";
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { likePattern } from "@/lib/like-pattern";
import { OFFICIALS_INVITE_MAX, OFFICIALS_ROLES_MAX, usableOfficialRoles } from "@/lib/official-roles";
import { resolveVenueTz } from "@/lib/tz";
import { zonedDateInput } from "@/lib/zoned-datetime";
import type { AuthCtx } from "@/server/api-v1/auth";
import { dispatchNow, type AttemptOutcome } from "@/server/email-outbox";
import { log } from "@/server/logger";
import type { ConsoleListPage, ConsoleListQuery } from "./clubs-teams-list";
import { inviteOfficial, type OfficialConsoleRow } from "./officials";
import { requireSessionEditor } from "./person-claims";

type Tx = postgres.TransactionSql;

/** The person's open invite: sent, and neither accepted, revoked nor run out. For a query over `officials o`. */
const openClaim = (tx: Tx) => tx`
  person_claims pc where pc.person_id = o.person_id and pc.claimed_at is null and pc.revoked_at is null and pc.expires_at > now()`;
const openInvite = (tx: Tx) => tx`exists (select 1 from ${openClaim(tx)})`;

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

export async function listOfficialsPage(
  auth: AuthCtx,
  query: ConsoleListQuery & {
    /** A role key they have, whichever others they have too. */
    role: string | null;
    /** Only officials with no login and no open invite, whether or not an email is saved for them. */
    notInvited: boolean;
    /** YYYY-MM-DD, a day of the calendar (`officialsQueryOf` lets nothing else through). */
    freeOn: string | null;
  },
): Promise<ConsoleListPage<OfficialConsoleRow>> {
  const text = query.q.trim();
  return withTenant(auth.orgId, async (tx) => {
    const free = query.freeOn === null ? tx`` : tx`and ${freeOn(tx, query.freeOn, await timeZoneOf(tx, auth.orgId))}`;
    const matching = tx`
      o.org_id = ${auth.orgId}
      ${text ? tx`and o.display_name ilike ${likePattern(text)} escape '\\'` : tx``}
      ${query.role === null ? tx`` : tx`and o.role_keys ? ${query.role}`}
      ${query.notInvited ? tx`and p.user_id is null and not ${openInvite(tx)}` : tx``}
      ${free}`;
    // Counted first, so that a page past the end can show the last one.
    const [{ total }] = await tx<[{ total: number }]>`
      select count(*)::int as total from officials o left join persons p on p.id = o.person_id where ${matching}`;
    const pages = Math.max(1, Math.ceil(total / query.per));
    const page = Math.min(query.page, pages);
    const items = await tx<OfficialConsoleRow[]>`
      select o.id, o.person_id, o.entrant_id, o.display_name, o.email, o.role_keys, o.home_pool_id, o.max_per_day, o.created_at,
             (p.user_id is not null) as claimed, ${openInvite(tx)} as invite_pending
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
  /** The competition of their next match, how many matches they still have in it, and the division whose schedule holds the next one. */
  next: { matches: number; competition: string; competitionSlug: string; divisionSlug: string } | null;
}

/** The above for a page of officials, by official id, in one query. A match is still to come until it is played, even when its time has passed
 *  (the rule of the official's own list, `me-officiating.ts`); one they declined is not theirs. */
export async function officialsUpNext(auth: AuthCtx, officialIds: readonly string[]): Promise<Map<string, OfficialUpNext>> {
  if (officialIds.length === 0) return new Map();
  return withTenant(auth.orgId, async (tx) => {
    const tz = await timeZoneOf(tx, auth.orgId);
    const rows = await tx<(OfficialUpNext & { id: string })[]>`
      select o.id,
        (select to_char(min(a.date), 'YYYY-MM-DD') from official_availability a
          where a.official_id = o.id and a.date >= ${zonedDateInput(new Date(), tz)}::date) as "blockedOn",
        (select to_char(max(pc.created_at) at time zone ${tz}, 'YYYY-MM-DD') from ${openClaim(tx)}) as "invitedOn",
        (select jsonb_build_object('matches', count(*) over (partition by m.competition_id), 'competition', m.competition,
                                   'competitionSlug', m.competition_slug, 'divisionSlug', m.division_slug)
           from (select distinct f.id, f.scheduled_at, c.id as competition_id, c.name as competition, c.slug as competition_slug, d.slug as division_slug
                   from fixture_officials fo
                   join fixtures f on f.id = fo.fixture_id
                   join divisions d on d.id = f.division_id
                   join competitions c on c.id = d.competition_id
                  where fo.official_id = o.id and fo.response in ('accepted', 'pending')
                    and f.status in ('scheduled', 'in_play', 'needs_decision')) m
          order by m.scheduled_at nulls last, m.id
          limit 1) as next
      from officials o
      where o.org_id = ${auth.orgId} and o.id in ${tx([...officialIds])}`;
    return new Map(rows.map(({ id, ...upNext }) => [id, upNext]));
  });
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
