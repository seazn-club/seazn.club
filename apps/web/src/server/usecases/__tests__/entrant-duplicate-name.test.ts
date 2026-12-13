// BUG 6 (P0 walkthrough): two entrants of the same name were accepted silently, drawing "Gold Stars vs Gold Stars".
// The organiser's doors (add, bulk, rename, the v1 routes) refuse it unless the request says `allow_duplicate`, the
// CSV planner warns, and the public sign-up refuses a taken TEAM name. A withdrawn namesake never counts.
// Single sport throughout: the name rule reads no sport config (the engine never sees a name).
// Real Postgres required; skipped without DATABASE_URL.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { football } from "@seazn/engine/sports/football";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";

const session = vi.hoisted(() => ({ auth: null as unknown }));
vi.mock("@/server/api-v1/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/api-v1/auth")>()),
  requireResourceAuth: vi.fn(async () => session.auth),
}));

import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { createImport, commitImport } from "../imports";
import { lockEntrantNames } from "../entrant-name";
import { submitRegistrationGroup, type SubmitGroupEntryInput } from "../registration-submit";
import { POST as postEntrants } from "@/app/api/v1/divisions/[id]/entrants/route";
import { PATCH as patchRoute } from "@/app/api/v1/entrants/[id]/route";

const HAS_DB = !!process.env.DATABASE_URL;
const CODE = "DUPLICATE_ENTRANT_NAME";
const ON = { refuseDuplicateName: true } as const;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function seed() {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`dup-${suffix}@test.local`}, 'Owner', true) returning id`;
  const orgSlug = "dup-" + suffix;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by) values (${"Dup " + suffix}, ${orgSlug}, ${ownerId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
  await setOrgPlan(orgId, "pro");
  await invalidateOrgEntitlements(orgId);
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values ('football', 'Football', ${football.version}, ${sql.json(football.positions as never)})
    on conflict (key) do nothing`;
  await sql`
    insert into sport_variants (sport_key, key, name, config, is_system)
    values ('football', 'default', 'Default', ${sql.json({})}, true) on conflict do nothing`;
  const auth: AuthCtx = { orgId, via: "session", userId: ownerId, role: "owner", keyId: null };
  const competition = await createCompetition(auth, {
    name: "Dup Cup " + suffix,
    visibility: "public",
    branding: {},
    starts_on: "2030-09-15",
    ends_on: "2030-09-20",
  });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    slug: "open",
    sport_key: "football",
    variant_key: "default",
    config: {},
  });
  return { auth, orgSlug, competition, division };
}

const team = (display_name: string, extra: Record<string, unknown> = {}) => ({
  kind: "team" as const,
  display_name,
  members: [],
  ...extra,
});
const names = async (divisionId: string) =>
  (await sql<{ display_name: string }[]>`select display_name from entrants where division_id = ${divisionId}`).map((r) => r.display_name);

/** Runs `write` while a second connection holds the division's names lock. True when the write was seen waiting for that
 *  lock in pg_locks, false when it finished without ever asking for it. The lock is released either way. */
async function whileNamesHeld(divisionId: string, write: () => Promise<unknown>): Promise<boolean> {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let taken!: () => void;
  const isTaken = new Promise<void>((r) => (taken = r));
  const holder = sql.begin(async (tx) => {
    await lockEntrantNames(tx, divisionId);
    taken();
    await released;
  });
  await isTaken;
  let done = false;
  const running = write().finally(() => (done = true));
  let waiting = false;
  while (!done && !waiting) {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_locks
      where locktype = 'advisory' and not granted and objid = hashtext(${"entrant-name:" + divisionId})::oid`;
    waiting = n > 0;
    if (!waiting) await new Promise((r) => setTimeout(r, 25));
  }
  release();
  await holder;
  await running;
  return waiting;
}

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("nothing was refused");
}

describe.skipIf(!HAS_DB)("organiser add", () => {
  it("refuses the same name, however it is cased or spaced, and writes nothing", async () => {
    const { auth, division } = await seed();
    await createEntrants(auth, division.id, [team("Gold Stars")], ON);
    for (const typed of ["Gold Stars", "gold stars", "  GOLD    stars "]) {
      const e = await refusal(createEntrants(auth, division.id, [team(typed)], ON));
      expect({ status: e.status, code: e.code }, typed).toEqual({ status: 409, code: CODE });
      expect((e.extra as { name: string }).name.toLowerCase()).toContain("gold");
    }
    expect(await names(division.id)).toEqual(["Gold Stars"]);
  });

  it.each(["withdrawn", "disqualified"] as const)("a %s namesake does not count", async (status) => {
    const { auth, division } = await seed();
    const [first] = await createEntrants(auth, division.id, [team("Gold Stars")], ON);
    await sql`update entrants set status = ${status} where id = ${first!.id}`;
    const [second] = await createEntrants(auth, division.id, [team("gold stars")], ON);
    expect(second!.duplicate_name).toBeUndefined();
    expect(await names(division.id)).toHaveLength(2);
  });

  it("allow_duplicate adds it and says so; a fresh name carries no flag", async () => {
    const { auth, division } = await seed();
    const [first] = await createEntrants(auth, division.id, [team("Gold Stars", { allow_duplicate: true })], ON);
    expect(first!.duplicate_name).toBeUndefined();
    const [twin] = await createEntrants(auth, division.id, [team("Gold Stars", { allow_duplicate: true })], ON);
    expect(twin!.duplicate_name).toBe(true);
    expect(await names(division.id)).toHaveLength(2);
  });

  it("two of one name inside a single batch are refused, and the whole batch is rolled back", async () => {
    const { auth, division } = await seed();
    const e = await refusal(createEntrants(auth, division.id, [team("Alpha"), team("Gold Stars"), team("gold stars")], ON));
    expect(e.code).toBe(CODE);
    expect(await names(division.id)).toEqual([]);
  });

  it("a second click that races the first adds one entrant, not two", async () => {
    const { auth, division } = await seed();
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => createEntrants(auth, division.id, [team("Gold Stars")], ON)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await names(division.id)).toEqual(["Gold Stars"]);
  });

  // The race above only fails without the lock when two transactions really overlap. These two do not leave it to chance:
  // another writer holds the division's names, and each door must be seen waiting on that very lock.
  it("an add waits while another writer holds the division's names", async () => {
    const { auth, division } = await seed();
    const waited = await whileNamesHeld(division.id, () => createEntrants(auth, division.id, [team("Gold Stars")], ON));
    expect(waited).toBe(true);
    expect(await names(division.id)).toEqual(["Gold Stars"]);
  });

  it("a rename waits on the same lock", async () => {
    const { auth, division } = await seed();
    const [row] = await createEntrants(auth, division.id, [team("Alpha")], ON);
    const waited = await whileNamesHeld(division.id, () => patchEntrant(auth, row!.id, { display_name: "Gold Stars" }, ON));
    expect(waited).toBe(true);
    expect(await names(division.id)).toEqual(["Gold Stars"]);
  });

  it("an existing team entered twice still says 'already entered'; a team named like a typed entrant says duplicate", async () => {
    const { auth, division } = await seed();
    const [{ id: teamId }] = await sql<{ id: string }[]>`
      insert into teams (org_id, name) values (${auth.orgId}, 'Gold Stars') returning id`;
    await createEntrants(auth, division.id, [team("x", { team_id: teamId })], ON);
    const again = await refusal(createEntrants(auth, division.id, [team("x", { team_id: teamId })], ON));
    expect(again.code).not.toBe(CODE);
    expect(again.message).toContain("already entered");
    const typed = await refusal(createEntrants(auth, division.id, [team("Gold Stars")], ON));
    expect(typed.code).toBe(CODE);
  });
});

describe.skipIf(!HAS_DB)("organiser rename", () => {
  async function twoTeams() {
    const s = await seed();
    const [a, b] = await createEntrants(s.auth, s.division.id, [team("Gold Stars"), team("Blue Jays")], ON);
    return { ...s, a: a!, b: b! };
  }

  it("refuses renaming onto a name in the field, and leaves it unchanged", async () => {
    const { auth, b, division } = await twoTeams();
    const e = await refusal(patchEntrant(auth, b.id, { display_name: " gold STARS" }, ON));
    expect({ status: e.status, code: e.code }).toEqual({ status: 409, code: CODE });
    expect((await names(division.id)).sort()).toEqual(["Blue Jays", "Gold Stars"]);
  });

  it("a change of case on its own name is not a duplicate", async () => {
    const { auth, a } = await twoTeams();
    expect((await patchEntrant(auth, a.id, { display_name: "GOLD STARS" }, ON)).display_name).toBe("GOLD STARS");
  });

  it("allow_duplicate renames anyway, and never reaches the table as a column", async () => {
    const { auth, b } = await twoTeams();
    expect((await patchEntrant(auth, b.id, { display_name: "Gold Stars", allow_duplicate: true }, ON)).display_name).toBe("Gold Stars");
  });

  it("an allowed twin can still be recased", async () => {
    const { auth, division } = await twoTeams();
    const [twin] = await createEntrants(auth, division.id, [team("Gold Stars", { allow_duplicate: true })], ON);
    expect((await patchEntrant(auth, twin!.id, { display_name: "GOLD STARS" }, ON)).display_name).toBe("GOLD STARS");
  });

  it("a withdrawn namesake is free to take; a seed change on an existing twin is untouched", async () => {
    const { auth, a, b } = await twoTeams();
    await sql`update entrants set status = 'withdrawn' where id = ${a.id}`;
    expect((await patchEntrant(auth, b.id, { display_name: "Gold Stars" }, ON)).display_name).toBe("Gold Stars");
    await sql`update entrants set status = 'registered' where id = ${a.id}`;
    expect((await patchEntrant(auth, b.id, { seed: 3 }, ON)).seed).toBe(3);
  });
});

describe.skipIf(!HAS_DB)("the v1 routes pass the rule on", () => {
  const json = (url: string, method: string, body: unknown) =>
    new Request(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("POST and PATCH answer 409 DUPLICATE_ENTRANT_NAME, and take allow_duplicate", async () => {
    const { auth, division } = await seed();
    session.auth = auth;
    const post = async (body: unknown) => {
      const res = await postEntrants(json("http://t/api", "POST", body), { params: Promise.resolve({ id: division.id }) });
      return { status: res.status, body: (await res.json()) as { data?: { id: string }; error?: { code: string } } };
    };
    expect((await post(team("Gold Stars"))).status).toBe(201);
    const twin = await post(team("gold stars"));
    expect({ status: twin.status, code: twin.body.error?.code }).toEqual({ status: 409, code: CODE });
    expect((await post(team("Gold Stars", { allow_duplicate: true }))).status).toBe(201);

    const other = (await post(team("Blue Jays"))).body.data!.id;
    const patch = async (body: unknown) => {
      const res = await patchRoute(json("http://t/api", "PATCH", body), { params: Promise.resolve({ id: other }) });
      return { status: res.status, body: (await res.json()) as { error?: { code: string } } };
    };
    const refused = await patch({ display_name: "Gold Stars" });
    expect({ status: refused.status, code: refused.body.error?.code }).toEqual({ status: 409, code: CODE });
    expect((await patch({ display_name: "Gold Stars", allow_duplicate: true })).status).toBe(200);
  });
});

describe.skipIf(!HAS_DB)("CSV import warns and still commits", () => {
  const upload = (csv: string) => ({ filename: "t.csv", contentType: "text/csv", buffer: Buffer.from(csv, "utf8") });
  const CSV = ["Team,Player,DOB,Division", "Acme U12,Ada One,2014-01-01,open"].join("\r\n");

  it("flags a team whose name is already in the division, as a warning only", async () => {
    const { auth, division } = await seed();
    await createEntrants(auth, division.id, [team("acme u12")], ON);
    const preview = await createImport(auth, upload(CSV));
    const mine = preview.plan.issues.filter((i) => i.code === CODE);
    expect(mine.map((i) => i.severity)).toEqual(["warn"]);
    expect(mine[0]!.messageArgs).toEqual({ name: "Acme U12" });
    await commitImport(auth, preview.importId, "dup-key");
    expect((await names(division.id)).sort()).toEqual(["Acme U12", "acme u12"]);
  });

  it("says nothing for a name nobody holds", async () => {
    const { auth } = await seed();
    const preview = await createImport(auth, upload(CSV));
    expect(preview.plan.issues.filter((i) => i.code === CODE)).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("public sign-up refuses a taken team name", () => {
  async function open(kind: "team" | "individual" = "team") {
    const s = await seed();
    if (kind === "individual") {
      // Football is team-only; the generic sport takes individual players.
      await sql`insert into sports (key, name, module_version, position_catalog)
        values ('generic', 'Generic', '1.0.0', ${sql.json({ groups: [], lineup: { size: 1, benchMax: 0 } })})
        on conflict (key) do nothing`;
      await sql`insert into sport_variants (sport_key, key, name, config, is_system)
        values ('generic', 'score', 'Score', ${sql.json({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false })}, true)
        on conflict do nothing`;
      s.division = await createDivision(s.auth, s.competition.id, {
        name: "Singles",
        slug: "singles",
        sport_key: "generic",
        variant_key: "score",
        config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
      });
    }
    await sql`
      insert into registration_settings (division_id, enabled, entrant_kind, fee_cents, payment_method, approval, allow_free_agents, form_fields)
      values (${s.division.id}, true, ${kind}, 0, 'offline', 'manual', true, ${sql.json([] as never)})`;
    return s;
  }
  const entry = (s: { division: { id: string } }, over: Partial<SubmitGroupEntryInput> = {}): SubmitGroupEntryInput => ({
    division_id: s.division.id,
    entrant_kind: "team",
    team_name: "Gold Stars",
    players: [{ full_name: "P One" }],
    answers: {},
    ...over,
  });
  const submit = (s: { orgSlug: string; competition: { slug: string } }, entries: SubmitGroupEntryInput[], email = `${randomUUID().slice(0, 8)}@p.test`) =>
    submitRegistrationGroup(
      { orgSlug: s.orgSlug, compSlug: s.competition.slug },
      { contact: { name: "Parent", email }, privacy_consent: true, entries },
    );

  it("an entrant already in the division: 422 DUPLICATE_ENTRANT_NAME, nothing written", async () => {
    const s = await open();
    await createEntrants(s.auth, s.division.id, [team("Gold Stars")], ON);
    const e = await refusal(submit(s, [entry(s, { team_name: "gold  stars" })]));
    expect({ status: e.status, code: e.code }).toEqual({ status: 422, code: CODE });
    expect((e.extra as { name: string }).name).toBe("gold  stars");
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from registrations where division_id = ${s.division.id}`;
    expect(n).toBe(0);
  });

  it.each(["pending", "paid", "confirmed", "waitlisted"] as const)("a %s sign-up of that name holds it", async (status) => {
    const s = await open();
    await submit(s, [entry(s)]);
    await sql`update registrations set status = ${status} where division_id = ${s.division.id}`;
    const e = await refusal(submit(s, [entry(s, { team_name: "GOLD STARS" })]));
    expect(e.code).toBe(CODE);
  });

  it.each(["withdrawn", "expired", "rejected"] as const)("a %s sign-up frees the name", async (status) => {
    const s = await open();
    await submit(s, [entry(s)]);
    await sql`update registrations set status = ${status} where division_id = ${s.division.id}`;
    await expect(submit(s, [entry(s)])).resolves.toBeDefined();
  });

  it("a confirmed sign-up whose entrant was then withdrawn frees the name", async () => {
    const s = await open();
    const [gone] = await createEntrants(s.auth, s.division.id, [team("Other")], ON);
    await submit(s, [entry(s)]);
    await sql`update registrations set status = 'confirmed', entrant_id = ${gone!.id} where division_id = ${s.division.id}`;
    await sql`update entrants set status = 'withdrawn' where id = ${gone!.id}`;
    await expect(submit(s, [entry(s)])).resolves.toBeDefined();
  });

  it("two entries of one name in one cart are refused", async () => {
    const s = await open();
    const e = await refusal(submit(s, [entry(s), entry(s, { team_name: "gold stars", players: [{ full_name: "P Two" }] })]));
    expect(e.code).toBe(CODE);
  });

  it("a withdrawn entrant's name is free, and solo sign-ups and individuals sharing a name are untouched", async () => {
    const s = await open();
    const [gone] = await createEntrants(s.auth, s.division.id, [team("Gold Stars")], ON);
    await sql`update entrants set status = 'withdrawn' where id = ${gone!.id}`;
    await expect(submit(s, [entry(s)])).resolves.toBeDefined();
    const solo = entry(s, { free_agent: true, team_name: null, players: [{ full_name: "Sam Smith" }] });
    await submit(s, [solo]);
    await expect(submit(s, [solo])).resolves.toBeDefined();

    const ind = await open("individual");
    const one = entry(ind, { entrant_kind: "individual", team_name: null, players: [{ full_name: "Sam Smith" }] });
    await submit(ind, [one]);
    await expect(submit(ind, [one])).resolves.toBeDefined();
  });
});
