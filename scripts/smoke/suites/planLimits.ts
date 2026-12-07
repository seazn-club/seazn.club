// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { newSession, call, check, signIn, tag, v1, v1data, smokeDb } from "../harness.ts";

/**
 * The plan's entrant cap (`entrants.per_division.max`), over real HTTP against a Community organisation.
 *
 * The cap counts the places a division HOLDS - live entrants plus sign-ups that hold a place - at every door where an entrant can
 * join, and applies before Start only. Each check below is sized to fail on the ONE behaviour it guards:
 *
 *   1. the cap-th entrant is accepted and the next is refused 402, and the refusal names `entrants.per_division.max`;
 *   2. a division that has started takes a late entrant past the cap;
 *   3. Reinstate on a started division takes a returning entrant past the cap;
 *   4. the same division, not started, refuses its Reinstate at the cap;
 *   5. direct entrants plus sign-ups share the one allowance: with some entered directly, the sign-up that would pass the cap waits.
 *
 * The cap is read from `plan_entitlements` (the table the resolver reads), never typed here, so a re-cut moves the checks with it.
 * Every count that is checked is printed, so a run that checked nothing is visible.
 */
export async function planLimitsSuite(): Promise<void> {
  const db = smokeDb();
  let cap: number;
  try {
    const [row] = await db<{ int_value: number | null }[]>`
      select int_value from plan_entitlements where plan_key = 'community' and feature_key = 'entrants.per_division.max'`;
    if (!row || row.int_value === null) throw new Error("plan limits: community has no finite entrants.per_division.max");
    cap = row.int_value;
  } finally {
    await db.end();
  }
  check("plan limits: premise - the cap leaves room for the direct-plus-sign-up case", cap > 4);

  const owner = newSession();
  const who = await signIn(owner, `delivered+smoke-plan-limits-${tag}@resend.dev`);
  // A brand-new account is on Community: the plan under test. The org is read back rather than assumed.
  const orgs = (await call(owner, "/api/orgs")) as { id: string; slug: string }[];
  const orgSlug = orgs.find((o) => o.id === who.org_id)?.slug ?? "";
  check("plan limits: the org's slug resolves", orgSlug !== "");

  const comp = v1data<{ id: string; slug: string }>(
    await v1(owner, "/api/v1/competitions", "POST", { name: `Plan Limits ${tag}`, ends_on: "2030-12-31", visibility: "public" }),
  );
  const newDivision = async (name: string): Promise<string> =>
    v1data<{ id: string }>(
      await v1(owner, `/api/v1/competitions/${comp.id}/divisions`, "POST", {
        name,
        sport_key: "football",
        variant_key: "11-a-side",
        config: {},
      }),
    ).id;
  const team = (n: string) => ({ kind: "team", display_name: n, members: [] });
  const addTeams = (divisionId: string, label: string, count: number) =>
    v1(owner, `/api/v1/divisions/${divisionId}/entrants`, "POST", Array.from({ length: count }, (_, i) => team(`${label} ${i + 1}`)));
  const listEntrants = async (divisionId: string) =>
    v1data<{ id: string; status: string }[]>(await v1(owner, `/api/v1/divisions/${divisionId}/entrants`));

  // --- 1. create: the cap-th is accepted, the next is refused 402 -----------------------------------------------------------------
  const full = await newDivision("Full Table");
  const filled = await addTeams(full, "Seed", cap);
  check(`plan limits: ${cap} entrants (the cap) are accepted in one batch`, filled.status === 201);
  const over = await addTeams(full, "Over", 1);
  const overErr = (over.json.error as { feature_key?: string } | undefined) ?? {};
  check("plan limits: the next entrant is refused 402", over.status === 402);
  check("plan limits: the refusal names entrants.per_division.max", overErr.feature_key === "entrants.per_division.max");
  const heldAfterRefusal = (await listEntrants(full)).length;
  check("plan limits: the refused entrant was not written", heldAfterRefusal === cap);
  console.log(`plan limits: create - cap ${cap}, entrants after the refused add ${heldAfterRefusal}`);

  // --- 2 + 3. a started division takes a late entry and a Reinstate past the cap ----------------------------------------------------
  const stage = await v1(owner, `/api/v1/divisions/${full}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: { legs: 1 } });
  check("plan limits: a league stage is created over the full field", stage.status === 201);
  const started = await v1(owner, `/api/v1/divisions/${full}/start`, "POST");
  check("plan limits: a division holding the cap starts (Start never asks the plan)", started.status === 200 || started.status === 201);
  const late = await addTeams(full, "Late", 1);
  check("plan limits: late entry into the started division is accepted past the cap", late.status === 201);
  const lateHeld = (await listEntrants(full)).filter((e) => e.status !== "withdrawn").length;
  check("plan limits: the started division holds more than the cap", lateHeld > cap);
  const first = (await listEntrants(full))[0]!;
  const withdrawn = await v1(owner, `/api/v1/entrants/${first.id}`, "PATCH", { status: "withdrawn" });
  check("plan limits: an entrant withdraws from the started division", withdrawn.status === 200);
  const back = await v1(owner, `/api/v1/entrants/${first.id}`, "PATCH", { status: "confirmed" });
  check("plan limits: Reinstate on the started division is accepted past the cap", back.status === 200);
  console.log(`plan limits: started - held after late add ${lateHeld}, cap ${cap}`);

  // --- 4. the same Reinstate, before Start, at the cap -----------------------------------------------------------------------------
  const table = await newDivision("Not Started");
  await addTeams(table, "Row", cap);
  const rows = await listEntrants(table);
  await v1(owner, `/api/v1/entrants/${rows[0]!.id}`, "PATCH", { status: "withdrawn" });
  const refill = await addTeams(table, "Refill", 1);
  check("plan limits: a withdrawn entrant's place is takeable (withdrawn rows hold nothing)", refill.status === 201);
  const refused = await v1(owner, `/api/v1/entrants/${rows[0]!.id}`, "PATCH", { status: "confirmed" });
  check("plan limits: Reinstate before Start into a full division is refused 402", refused.status === 402);

  // --- 5. direct entrants and sign-ups share one allowance -------------------------------------------------------------------------
  const DIRECT = cap - 12;
  const SIGNUPS = 13; // one more than the room left: the last one waits
  const mixed = await newDivision("Mixed Roster");
  await v1(owner, `/api/v1/divisions/${mixed}/registration-settings`, "PUT", {
    enabled: true,
    entrant_kind: "team",
    fee_cents: 0,
    approval: "auto",
    form_fields: [],
    capacity: null,
  });
  await addTeams(mixed, "Direct", DIRECT);
  const statuses: string[] = [];
  for (let n = 1; n <= SIGNUPS; n++) {
    const res = await v1(
      newSession(),
      `/api/v1/public/orgs/${orgSlug}/competitions/${comp.slug}/register`,
      "POST",
      {
        contact: { name: `Rep ${n}`, email: `delivered+smoke-plan-limits-${tag}-${n}@resend.dev` },
        privacy_consent: true,
        entries: [
          { division_id: mixed, entrant_kind: "team", team_name: `Sign-up FC ${n}`, players: [{ full_name: `Captain ${n}` }], answers: {} },
        ],
      },
    );
    statuses.push(v1data<{ entries: { status: string }[] }>(res).entries[0]?.status ?? `http ${res.status}`);
  }
  const letIn = statuses.filter((s) => s !== "waitlisted").length;
  const waiting = statuses.filter((s) => s === "waitlisted").length;
  check(`plan limits: ${DIRECT} direct + ${cap - DIRECT} sign-ups fill the division`, letIn === cap - DIRECT);
  check("plan limits: the sign-up past the cap waits", waiting === SIGNUPS - (cap - DIRECT) && statuses[SIGNUPS - 1] === "waitlisted");
  console.log(`plan limits: mixed roster - direct ${DIRECT}, sign-ups let in ${letIn}, waiting ${waiting}, cap ${cap}`);
}
