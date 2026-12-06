// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { check, newSession, signIn, tag, type V1Res, v1, v1data } from "../harness.ts";
import { foldEpochOf } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";

/**
 * W7a americano and mexicano, app PR B (spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md; rulebook-W7-americano-mexicano-ladder.md)
 * — the app PR's smoke proof, over real HTTP against a live server. One counted check per task that owes one, each beside the state it proves.
 *
 * T2 (RB7-T8; engine-release §2): the ^12.0.0 bump raises the fold epoch of every sport that can hold a Time (`core.time_called`: the five
 * that declare an americano points entry), so a native client still on 11.x's table is refused rather than folding a ledger it cannot read.
 * On a started two-entrant badminton league, a phone's `core.start` sent at `foldEpochOf("badminton") - 1` (read off the engine, never typed)
 * is 426 ENGINE_OUTDATED naming the sport, the required epoch and the one sent, and writes nothing; the same write at the floor lands.
 *
 * Own fresh owner; keyless; every read and write is a v1 route. Every check is counted, and a run that checked nothing fails.
 * SMOKE_ONLY=w7AmericanoB runs it alone (SELECTABLE_SUITES).
 */
export async function w7AmericanoBSuite(): Promise<void> {
  // T2: 4.
  const EXPECTED_CHECKS = 4;
  let checked = 0;
  const w7Check = (label: string, cond: boolean) => {
    checked++;
    check(label, cond);
  };

  const owner = newSession();
  await signIn(owner, `delivered+w7b_${tag}@resend.dev`);

  // T2 / RB7-T8: the raised floor, on a sport that can now hold a Time.
  {
    const SPORT = "badminton";
    const module = builtinModules.find((m) => m.key === SPORT);
    const floor = foldEpochOf(SPORT);
    const behind = floor - 1;
    const comp = await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `W7 Americano B ${tag}`, visibility: "private" });
    const compId = v1data<{ id: string } | undefined>(comp)?.id ?? "";
    const div = await v1(owner, `/api/v1/competitions/${compId}/divisions`, "POST", {
      name: "W7 B epoch",
      sport_key: SPORT,
      variant_key: Object.keys(module?.variants ?? {})[0] ?? "",
      config: { entrants: { kinds: ["individual"], defaultKind: "individual" } },
    });
    const divId = v1data<{ id: string } | undefined>(div)?.id ?? "";
    const ents = await v1(owner, `/api/v1/divisions/${divId}/entrants`, "POST", [1, 2].map((i) => ({ kind: "individual", display_name: `W7 B ${i} ${tag}`, seed: i })));
    const stage = await v1(owner, `/api/v1/divisions/${divId}/stages`, "POST", { seq: 1, kind: "league", name: "League" });
    const stageId = v1data<{ id: string } | undefined>(stage)?.id ?? "";
    const generated = await v1(owner, `/api/v1/stages/${stageId}/generate`, "POST");
    const started = await v1(owner, `/api/v1/divisions/${divId}/start`, "POST");
    const drawn = v1data<{ id: string }[] | undefined>(await v1(owner, `/api/v1/divisions/${divId}/fixtures`)) ?? [];
    const fx = drawn[0]?.id ?? "";
    w7Check(
      `W7a-B T2 RB7-T8: a started two-entrant ${SPORT} league is set up (${drawn.length} fixture(s)); 12.0.0 lets ${SPORT} hold a Time and its fold epoch ${floor} is above 1`,
      module?.americano !== undefined && behind >= 1 && comp.status === 201 && div.status === 201 && ents.status === 201 && stage.status < 300 && generated.status < 300 && started.status < 300 && fx !== "",
    );
    const lastSeq = async () => v1data<{ last_seq: number } | undefined>(await v1(owner, `/api/v1/fixtures/${fx}/state`))?.last_seq;
    const write = (engine_epoch: number) => v1(owner, `/api/v1/fixtures/${fx}/events`, "POST", { expected_seq: 0, type: "core.start", payload: {}, engine_epoch });
    const refused: V1Res = await write(behind);
    // The 426 body carries { sport, required, got } beside the code (api-v1/http.ts spreads the HttpError's extra); V1Res types only the common fields.
    const e: { code?: string; sport?: string; required?: number; got?: number } | undefined = refused.json.error;
    w7Check(
      `W7a-B T2 RB7-T8: a phone at epoch ${behind} (one below ${SPORT}'s ${floor}) is refused 426 ENGINE_OUTDATED {sport, required ${floor}, got ${behind}}`,
      refused.status === 426 && e?.code === "ENGINE_OUTDATED" && e.sport === SPORT && e.required === floor && e.got === behind,
    );
    w7Check("W7a-B T2 RB7-T8: the refusal wrote nothing (last_seq 0)", (await lastSeq()) === 0);
    const admitted = await write(floor);
    w7Check(`W7a-B T2 RB7-T8: the same write at epoch ${floor} lands (201, seq 1)`, admitted.status === 201 && v1data<{ seq: number }>(admitted).seq === 1);
  }

  check(`w7AmericanoB: all ${EXPECTED_CHECKS} counted checks ran (ran ${checked})`, checked === EXPECTED_CHECKS);
}
