// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { check, newSession, setPlan, signIn, tag, v1, v1data } from "../harness.ts";
import { effectiveEntrantModel } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { CHESS_SPORT_KEY } from "../../../apps/web/src/lib/chess-individual-only-rule.ts";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE } from "../../../apps/web/src/lib/pair-format-rule.ts";

/**
 * W7a americano and mexicano, app PR A (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook-W7-americano-mexicano-ladder.md)
 * — the app PR's smoke proof, over real HTTP against a live server. One counted check per task that owes one, each beside the state it proves; the
 * rulebook's RB7 rows are cited in the labels.
 *
 * T3 (RB7-R1, S5, R4): the server refuses a pair format where it cannot be played, by name, before the paid gate. A team-only sport (the first the
 * engine's registry declares with no individual kind: football today) answers `POST /divisions/{id}/stages` with an americano stage 422
 * PAIR_FORMAT_NEEDS_INDIVIDUALS and writes no stage; a generic division on its win_loss variant answers 422 PAIR_FORMAT_NEEDS_SCORE. Both
 * sentences say what to choose instead. The owner is put on Community, so a format the product refuses is shown to answer before the
 * `formats.advanced` 402 (the gate it used to meet first).
 *
 * T5 (RB7-R5, R6): the `formats.advanced` denied state. On the same Community owner, a division that CAN play americano (badminton,
 * individuals) answers the americano stage 402 PAYMENT_REQUIRED with `feature_key: "formats.advanced"` (the key the builder's and the panel's
 * paywall reads) and writes no stage.
 *
 * Own fresh owner; keyless; every read and write is a v1 route. Every check is counted, and a run that checked nothing fails.
 * SMOKE_ONLY=w7AmericanoA runs it alone (SELECTABLE_SUITES).
 */
export async function w7AmericanoASuite(): Promise<void> {
  // T3: 2. T5: 1.
  const EXPECTED_CHECKS = 3;
  let checked = 0;
  const w7Check = (label: string, cond: boolean) => {
    checked++;
    check(label, cond);
  };

  const owner = newSession();
  const who = await signIn(owner, `delivered+w7a_${tag}@resend.dev`);
  const orgId = who.org_id;
  // Community: americano is a `formats.advanced` kind, so a refusal that answered after the gate would read 402 here, never 422.
  await setPlan(orgId, "community", owner);
  const compId = v1data<{ id: string } | undefined>(
    await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano A ${tag}`, visibility: "private" }),
  )?.id;
  async function division(label: string, sport_key: string, variant_key: string, config: Record<string, unknown> = {}) {
    return v1data<{ id: string } | undefined>(
      await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", { name: label, sport_key, variant_key, config }),
    )?.id;
  }
  const americano = { seq: 1, kind: "americano", name: "Americano", config: { mode: "americano", courtCount: 2, rounds: 3 } };

  // T3 / RB7-R1: a team-only sport, read off the engine's registry (never typed here).
  {
    const team = builtinModules.find((m) => m.key !== CHESS_SPORT_KEY && !effectiveEntrantModel(m.entrantModel ?? null, null).kinds.includes("individual"));
    const divId = team ? await division("Team americano", team.key, Object.keys(team.variants)[0]!) : undefined;
    const res = divId ? await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano) : undefined;
    const stages = divId ? (v1data<unknown[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`)) ?? []) : [];
    const ok =
      res?.status === 422 && res.json?.error?.code === PAIR_FORMAT_NEEDS_INDIVIDUALS && /Choose/.test(String(res.json?.error?.message)) && stages.length === 0;
    w7Check(
      `w7 RB7-R1 an americano stage on a team-only sport (${team?.key}) is refused 422 PAIR_FORMAT_NEEDS_INDIVIDUALS before the plan gate, naming what to choose, and writes no stage` +
        (ok ? "" : ` — ${res?.status} ${res?.json?.error?.code} "${res?.json?.error?.message}", stages ${stages.length}`),
      ok,
    );
  }

  // T3 / RB7-S5: generic on its win_loss variant (the variant whose engine preset records only a winner).
  {
    const generic = builtinModules.find((m) => Object.values(m.variants).some((v) => (v as { resultMode?: unknown }).resultMode === "win_loss"));
    const variant = generic ? Object.entries(generic.variants).find(([, v]) => (v as { resultMode?: unknown }).resultMode === "win_loss")?.[0] : undefined;
    const divId = generic && variant ? await division("Win-loss americano", generic.key, variant) : undefined;
    const res = divId ? await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano) : undefined;
    const ok = res?.status === 422 && res.json?.error?.code === PAIR_FORMAT_NEEDS_SCORE && /Choose/.test(String(res.json?.error?.message));
    w7Check(
      `w7 RB7-S5 an americano stage on a ${generic?.key} ${variant} division is refused 422 PAIR_FORMAT_NEEDS_SCORE before the plan gate, naming what to choose` +
        (ok ? "" : ` — ${res?.status} ${res?.json?.error?.code} "${res?.json?.error?.message}"`),
      ok,
    );
  }

  // T5 / RB7-R6: a playable division (badminton narrowed to individuals), so the only refusal left is the plan's.
  {
    const badminton = builtinModules.find((m) => m.key === "badminton");
    const divId = badminton
      ? await division("Badminton americano", badminton.key, Object.keys(badminton.variants)[0]!, { entrants: { kinds: ["individual"], defaultKind: "individual" } })
      : undefined;
    const res = divId ? await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", americano) : undefined;
    const stages = divId ? (v1data<unknown[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/stages`)) ?? []) : [];
    const featureKey = (res?.json?.error as { feature_key?: string } | undefined)?.feature_key;
    const ok = res?.status === 402 && res.json?.error?.code === "PAYMENT_REQUIRED" && featureKey === "formats.advanced" && stages.length === 0;
    w7Check(
      `w7 RB7-R6 an americano stage on a Community org's badminton division is refused 402 with feature_key formats.advanced and writes no stage` +
        (ok ? "" : ` — ${res?.status} ${res?.json?.error?.code} feature_key=${featureKey}, stages ${stages.length}`),
      ok,
    );
  }

  check(`w7a: the W7 americano app-A suite ran its ${EXPECTED_CHECKS} checks (ran ${checked})`, checked > 0 && checked === EXPECTED_CHECKS);
}
