// P1 public pages Task 4 (#141, #238): `sponsors.show_until`. A sponsor shows through the WHOLE of that date in its
// organisation's timezone (`coalesce(timezone,'UTC')`); empty = no end. The filter runs in SQL, before the name dedupe, in
// every reader of the archive rule (spec 2026-11-11 sponsor-archive D27): `resolveSponsors`, `activeSponsorCards`, the two
// `/s/` redirect arms and `recordClick`.
//
// State transitions, listed before the cases (TEST-STRATEGY):
//   no date (the empty case)    -> shows everywhere, stored NULL (an existing sponsor is untouched)
//   date = tomorrow / today     -> shows                date = yesterday -> hidden from every public reader
//   hidden  -- PATCH null       -> shows again          -- PATCH a later date -> shows again
//   PATCH naming only `name`    -> the date is left alone
//   a hidden row never hides a current row of the same name (filter before dedupe)
//   a sponsor a live deal holds -> still takes a date (D9 locks tier/scope/stream/status, not this)
//
// Dates are typed from the calendar (Intl over the real clock in the org's own zone), never read back from the SQL under
// test. The org zones are picked so a midnight during the run cannot flip a case: a fixed-offset zone where it is now about
// noon, and the pair Kiritimati (UTC+14) / Pago Pago (UTC-11), 25 hours apart, whose local dates always differ.
// Sport-agnostic: no sport sweep (a sponsor's visibility reads no sport; the fixture is only an id here).
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase-storage")>();
  return { ...actual, signedReadUrls: vi.fn(async (_orgId: string, paths: readonly string[]) => paths.map(() => null)) };
});

import { sql } from "@/lib/db";
import { cleanUp, rigOrg, uniq, type RigOrg } from "@/server/sponsors/__tests__/_invoice-rig";
import {
  CreateSponsorInput,
  PatchSponsorInput,
  createSponsor,
  listSponsorRows,
  patchSponsor,
  resolveSponsors,
} from "../sponsors";
import { orgBranding } from "../exports";
import { activeSponsorCards, sponsorsTableCardSource } from "@/server/sponsors/card-source";
import { recordClick, resolveSponsorLink } from "@/server/sponsors/clicks";
import { mintShortCode } from "@/server/sponsors/short-codes";
import { CreateSponsor, PatchSponsor, Sponsor } from "@/server/api-v1/schemas";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (HAS_DB) await cleanUp();
});

/** YYYY-MM-DD of today, plus `plusDays`, on the calendar of `zone`. */
function dayIn(zone: string, plusDays = 0): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + plusDays)).toISOString().slice(0, 10);
}

/** A fixed-offset zone where it is about noon now (`Etc/GMT-3` is UTC+3: the sign is inverted by the tz database). */
function noonZone(): string {
  const offset = 12 - new Date().getUTCHours();
  return offset === 0 ? "Etc/GMT" : offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}

const URL_OF = "https://showuntil.example/offer";

/** Insert a sponsor row directly, with the date the case needs (the usecase writes are proved separately below). */
async function sponsorWith(
  o: RigOrg,
  name: string,
  showUntil: string | null,
  over: { competitionId?: string | null; onStream?: boolean } = {},
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into sponsors (org_id, competition_id, name, url, tier, status, on_stream, show_until)
    values (${o.orgId}, ${over.competitionId ?? null}, ${name}, ${URL_OF}, 'partner', 'active', ${over.onStream ?? true},
            ${showUntil})
    returning id`;
  return row!.id;
}

const stored = async (id: string): Promise<string | null> =>
  (await sql<{ show_until: string | null }[]>`select show_until::text as show_until from sponsors where id = ${id}`)[0]!.show_until;

interface Rig {
  o: RigOrg;
  compId: string;
  fixtureId: string;
}
/** An org in `timezone`, with a public competition and one fixture. */
async function rig(timezone: string | null = noonZone()): Promise<Rig> {
  const o = await rigOrg({ plan: "pro", timezone });
  const s = uniq();
  await sql`insert into sports (key, name, module_version, position_catalog) values ('generic', 'Generic', '1.0.0', '{}') on conflict (key) do nothing`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, visibility, status)
    values (${o.orgId}, ${`Show Cup ${s}`}, ${`show-cup-${s}`}, 'public', 'live') returning id`;
  const config = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };
  const [{ id: divisionId }] = await sql<{ id: string }[]>`
    insert into divisions (org_id, competition_id, name, slug, sport_key, variant_key, status, config, module_version)
    values (${o.orgId}, ${compId}, 'Open', ${`open-${s}`}, 'generic', 'score', 'active', ${sql.json(config)}, '1.0.0')
    returning id`;
  const [{ id: stageId }] = await sql<{ id: string }[]>`
    insert into stages (org_id, division_id, kind, name, seq) values (${o.orgId}, ${divisionId}, 'league', 'League', 1) returning id`;
  const [{ id: fixtureId }] = await sql<{ id: string }[]>`
    insert into fixtures (org_id, division_id, stage_id, fixture_no, round_no, seq_in_round)
    values (${o.orgId}, ${divisionId}, ${stageId}, 1, 1, 1) returning id`;
  return { o, compId, fixtureId };
}

const ids = async (p: Promise<{ id: string | null }[]>): Promise<string[]> => (await p).map((s) => s.id!).sort();

describe.skipIf(!HAS_DB)("sponsors.show_until: the column", () => {
  it("is a nullable date with no default (existing sponsors stay empty)", async () => {
    const [col] = await sql<{ data_type: string; is_nullable: string; column_default: string | null }[]>`
      select data_type, is_nullable, column_default from information_schema.columns
       where table_schema = current_schema() and table_name = 'sponsors' and column_name = 'show_until'`;
    expect(col).toEqual({ data_type: "date", is_nullable: "YES", column_default: null });
    const r = await rig();
    const [row] = await sql<{ id: string; show_until: string | null }[]>`
      insert into sponsors (org_id, name) values (${r.o.orgId}, ${`Bare ${uniq()}`}) returning id, show_until`;
    expect(row!.show_until, "a row that names no date is empty").toBeNull();
  });
});

describe.skipIf(!HAS_DB)("resolveSponsors and the other public readers: a sponsor shows through its date", () => {
  it("empty, today and tomorrow show; yesterday does not — on the page and on the stream", async () => {
    const zone = noonZone();
    const r = await rig(zone);
    const none = await sponsorWith(r.o, `None ${uniq()}`, null);
    const today = await sponsorWith(r.o, `Today ${uniq()}`, dayIn(zone));
    const tomorrow = await sponsorWith(r.o, `Tomorrow ${uniq()}`, dayIn(zone, 1));
    const yesterday = await sponsorWith(r.o, `Yesterday ${uniq()}`, dayIn(zone, -1));
    const want = [none, today, tomorrow].sort();

    const all = await ids(resolveSponsors(r.o.orgId, r.compId));
    expect(all, "page reader").toEqual(want);
    expect(all).not.toContain(yesterday);
    const strip = await ids(resolveSponsors(r.o.orgId, r.compId, { tiered: false }));
    expect(strip, "un-tiered strip (embeds, slideshows)").toEqual(want);
    const onStream = await ids(resolveSponsors(r.o.orgId, r.compId, { onStream: true }));
    expect(onStream, "stream reader").toEqual(want);
    const cards = (await sponsorsTableCardSource.cardsFor(r.o.orgId, { competitionId: r.compId })).map((c) => c.sponsorId).sort();
    expect(cards, "the rotation's card source").toEqual(want);
    const branded = (await orgBranding(r.o.orgId, r.o.name, r.compId))?.sponsors?.length;
    expect(branded, "a branded export").toBe(3);
  });

  it("the club's own timezone decides: the same date is current in Pago Pago and over in Kiritimati", async () => {
    const west = await rig("Pacific/Pago_Pago");
    const east = await rig("Pacific/Kiritimati");
    const date = dayIn("Pacific/Pago_Pago");
    expect(dayIn("Pacific/Kiritimati") > date, "premise: Kiritimati is a later date").toBe(true);
    const inWest = await sponsorWith(west.o, `West ${uniq()}`, date);
    const inEast = await sponsorWith(east.o, `East ${uniq()}`, date);

    expect(await ids(resolveSponsors(west.o.orgId, west.compId))).toEqual([inWest]);
    expect(await ids(resolveSponsors(east.o.orgId, east.compId))).toEqual([]);
    // Positive pair: the Kiritimati club's own today still shows, so the empty read above is the date and not a broken rig.
    await sql`update sponsors set show_until = ${dayIn("Pacific/Kiritimati")} where id = ${inEast}`;
    expect(await ids(resolveSponsors(east.o.orgId, east.compId))).toEqual([inEast]);
  });

  it("no organisation timezone reads as UTC: today's UTC date shows, yesterday's does not", async () => {
    const r = await rig(null);
    const today = await sponsorWith(r.o, `UTC today ${uniq()}`, dayIn("UTC"));
    const yesterday = await sponsorWith(r.o, `UTC yesterday ${uniq()}`, dayIn("UTC", -1));
    const got = await ids(resolveSponsors(r.o.orgId, r.compId));
    expect(got).toEqual([today]);
    expect(got).not.toContain(yesterday);
  });

  it("an ended row never hides a current row of the same name (filtered before the dedupe)", async () => {
    const zone = noonZone();
    const r = await rig(zone);
    const name = `Acme ${uniq()}`;
    // Competition-scoped, so the resolver orders it FIRST and its name dedupe would keep it over the org-wide row.
    const old = await sponsorWith(r.o, name, dayIn(zone, -1), { competitionId: r.compId });
    const current = await sponsorWith(r.o, name, null);
    expect(await ids(resolveSponsors(r.o.orgId, r.compId)), "the current Acme resolves").toEqual([current]);
    await sql`update sponsors set show_until = null where id = ${old}`;
    expect(await ids(resolveSponsors(r.o.orgId, r.compId)), "premise: undated, the competition row wins the dedupe").toEqual([old]);
  });

  it("an assigned break of an ended sponsor airs nothing", async () => {
    const zone = noonZone();
    const r = await rig(zone);
    const gone = await sponsorWith(r.o, `Gone ${uniq()}`, dayIn(zone, -1));
    const kept = await sponsorWith(r.o, `Kept ${uniq()}`, dayIn(zone));
    const cards = async () => (await activeSponsorCards(sql, r.o.orgId, [gone, kept], true)).map((c) => c.sponsorId).sort();
    expect(await cards()).toEqual([kept]);
    await sql`update sponsors set show_until = null where id = ${gone}`;
    expect(await cards(), "premise: with no date both have cards").toEqual([gone, kept].sort());
  });

  it("the /s/ redirect (uuid and short code) and its click stop with the date, and return when it is cleared", async () => {
    const zone = noonZone();
    const r = await rig(zone);
    const s = await sponsorWith(r.o, `Linked ${uniq()}`, null);
    const code = await mintShortCode({ orgId: r.o.orgId, sponsorId: s, fixtureId: r.fixtureId });
    expect(code, "premise: a short code").toEqual(expect.any(String));
    const query = new URLSearchParams();
    const clicks = async () =>
      (await sql<{ n: number; c: number }[]>`
        select (select count(*)::int from sponsor_clicks where sponsor_id = ${s}) as n, click_count as c from sponsors where id = ${s}`)[0]!;
    const tag = { fixtureId: r.fixtureId, source: "match" as const };

    expect(await resolveSponsorLink(s, query), "premise: the uuid link redirects").toMatchObject({ url: URL_OF });
    expect(await resolveSponsorLink(code!, query), "premise: the code redirects").toMatchObject({ url: URL_OF });
    await recordClick(s, tag);
    expect(await clicks(), "premise: a click counts").toEqual({ n: 1, c: 1 });

    await sql`update sponsors set show_until = ${dayIn(zone, -1)} where id = ${s}`;
    expect(await resolveSponsorLink(s, query), "ended: the uuid link is a 404").toBeNull();
    expect(await resolveSponsorLink(code!, query), "ended: the code is a 404").toBeNull();
    await recordClick(s, tag);
    expect(await clicks(), "ended: no click row, count unchanged").toEqual({ n: 1, c: 1 });

    await sql`update sponsors set show_until = ${dayIn(zone)} where id = ${s}`;
    expect(await resolveSponsorLink(s, query), "today again: redirects").toMatchObject({ url: URL_OF });
    await recordClick(s, tag);
    expect(await clicks()).toEqual({ n: 2, c: 2 });
  });
});

describe.skipIf(!HAS_DB)("writing show_until: create, PATCH, and the answers", () => {
  it("create stores the date and answers it as YYYY-MM-DD; a create without one is empty", async () => {
    const r = await rig();
    const dated = await createSponsor(r.o.auth, CreateSponsorInput.parse({ name: `Dated ${uniq()}`, show_until: "2030-06-01" }));
    expect(dated.show_until).toBe("2030-06-01");
    expect(await stored(dated.id)).toBe("2030-06-01");
    const bare = await createSponsor(r.o.auth, CreateSponsorInput.parse({ name: `Bare ${uniq()}` }));
    expect(bare.show_until).toBeNull();
    const rows = await listSponsorRows(r.o.orgId);
    expect(rows.find((s) => s.id === dated.id)?.show_until, "the console's read").toBe("2030-06-01");
    expect(rows.find((s) => s.id === bare.id)?.show_until).toBeNull();
    // What the route sends: the row through JSON (a timestamp is a string on the wire).
    const wire = Sponsor.safeParse(JSON.parse(JSON.stringify(rows.find((s) => s.id === dated.id))));
    expect(wire.success, `the documented response shape: ${wire.error?.message ?? ""}`).toBe(true);
  });

  it("PATCH sets, leaves it on a name-only PATCH, and clears with null", async () => {
    const r = await rig();
    const s = await createSponsor(r.o.auth, CreateSponsorInput.parse({ name: `Patched ${uniq()}` }));
    const set = await patchSponsor(r.o.auth, s.id, PatchSponsorInput.parse({ show_until: "2030-06-01" }));
    expect(set.show_until).toBe("2030-06-01");

    const renamed = await patchSponsor(r.o.auth, s.id, PatchSponsorInput.parse({ name: `Renamed ${uniq()}` }));
    expect(renamed.show_until, "a name-only PATCH leaves the date").toBe("2030-06-01");
    expect(await stored(s.id)).toBe("2030-06-01");

    const cleared = await patchSponsor(r.o.auth, s.id, PatchSponsorInput.parse({ show_until: null }));
    expect(cleared.show_until).toBeNull();
    expect(await stored(s.id)).toBeNull();
  });

  it("a sponsor with a live deal still takes a date (D9 locks tier, scope, stream and status, not this)", async () => {
    const r = await rig();
    const s = await createSponsor(r.o.auth, CreateSponsorInput.parse({ name: `Held ${uniq()}` }));
    const [pkg] = await sql<{ id: string }[]>`
      insert into sponsor_packages (org_id, name, price_cents, currency, tier) values (${r.o.orgId}, 'Partner', 1000, 'gbp', 'partner') returning id`;
    await sql`
      insert into sponsor_orders (org_id, package_id, sponsor_id, sponsor_name, amount_cents, currency, status, deal_status,
                                  payment_method, go_live, tier, includes_on_stream, package_name, paid_at, live_at)
      values (${r.o.orgId}, ${pkg!.id}, ${s.id}, 'Held', 1000, 'gbp', 'paid', 'live', 'offline', 'immediate', 'partner', false,
              'Partner', now(), now())`;
    await expect(patchSponsor(r.o.auth, s.id, PatchSponsorInput.parse({ status: "inactive" })), "premise: the deal locks status").rejects.toMatchObject({ status: 409, code: "sponsor_locked_by_deal" });
    const set = await patchSponsor(r.o.auth, s.id, PatchSponsorInput.parse({ show_until: "2030-06-01" }));
    expect(set.show_until).toBe("2030-06-01");
  });

  it("only a real calendar date (or null) is accepted, by the route's schema and the documented one", () => {
    const bad = ["2030-13-01", "2030-02-30", "01/06/2030", "2030-6-1", "tomorrow", "", 20300601];
    let checked = 0;
    for (const [name, schema] of [
      ["route create", CreateSponsorInput],
      ["route patch", PatchSponsorInput],
      ["documented create", CreateSponsor],
      ["documented patch", PatchSponsor],
    ] as const) {
      const base = name.includes("create") ? { name: "A" } : {};
      for (const value of bad) {
        expect(schema.safeParse({ ...base, show_until: value }).success, `${name}: ${JSON.stringify(value)}`).toBe(false);
        checked++;
      }
      expect(schema.safeParse({ ...base, show_until: "2030-06-01" }).success, `${name}: a date`).toBe(true);
      expect(schema.safeParse({ ...base, show_until: null }).success, `${name}: null`).toBe(true);
      expect(Object.keys(schema.parse(base)), `${name}: omitted stays omitted`).not.toContain("show_until");
      checked += 3;
    }
    expect(checked).toBe(4 * (bad.length + 3));
  });
});
