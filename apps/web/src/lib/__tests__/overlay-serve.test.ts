// Per-sport overlay T5b (R18): `serveOf`, the ONE reader of "who serves" a group 2 design uses. Its two sources: the
// overlay's own `serve` (the set-based sports, off the engine's reader server-side) and the engine's `summary.detail.serving`
// (tennis, F13: already on the wire). Each row's input comes off a REAL fold (the overlay's `foldFrom`, the module's own
// summary, the server's projection), never a typed payload, except the precedence rows that state the reader's contract.
import { describe, expect, it } from "vitest";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { forEachSport, lineupFromCatalog, makeEnvelope, onePlayEvent, SIM_CONFIGS } from "@seazn/engine/testkit";
import { builtinModules } from "@seazn/engine/sports";
import type { AnySportModule } from "@seazn/engine/sport";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { servingSide } from "@/lib/public-site";
import { foldFrom } from "@/server/engine-db/fold";
import { nameServe, serveIdsOf } from "@/server/overlay/serve";
import { projectOverlayLiveData } from "@/server/overlay/project";
import { serveOf } from "../overlay-serve";

const HOME = "E-home";
const AWAY = "E-away";
const BASE: OverlayLiveData = { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC" };

/** The test's OWN reading of the declaration: a set-based module names its serve rotation. */
const declaresServe = (m: AnySportModule) => typeof (m as { serveRotation?: unknown }).serveRotation === "object";

/** A live ledger for `m`: a set-based sport's first rally names its server (the anchor sheet's shape); any other sport's
 *  first PLAY event is the engine's own (`onePlayEvent`). */
function liveLedger(m: AnySportModule, cfg: unknown, lineups: Parameters<typeof onePlayEvent>[2]): EventEnvelope[] {
  const start = makeEnvelope(1, { type: "core.start", payload: {} } as never);
  if (declaresServe(m)) return [start, makeEnvelope(2, { type: `${m.key}.rally`, payload: { wonBy: HOME, serving: HOME } } as never)];
  const play = onePlayEvent(m, cfg, lineups, [start]);
  return play === null ? [start] : [start, play];
}

/** The payload the overlay serves for that ledger: the module's summary (as `match_states` stores it) and `serve`, through
 *  the server's own projection. */
function payloadOf(m: AnySportModule): OverlayLiveData {
  const cfg = m.configSchema.parse(SIM_CONFIGS[m.key] ?? {});
  const lineups = { home: lineupFromCatalog(m.positions, HOME), away: lineupFromCatalog(m.positions, AWAY) };
  const envelopes = liveLedger(m, cfg, lineups);
  const folded = foldFrom("fx-t5b", { sportKey: m.key, module: m, cfg, lineups, envelopes, stageKind: null });
  const summary = (m as { summary: (s: unknown) => OverlayLiveData["summary"] }).summary(foldMatch(m, cfg, lineups, envelopes));
  return projectOverlayLiveData({ sportKey: m.key,
    row: { status: "in_play", summary, outcome: null, last_seq: envelopes.length },
    folded,
    venueTz: "UTC",
    serve: nameServe(serveIdsOf(m, folded), () => undefined),
  });
}

describe("serveOf — the one client reader of who serves", () => {
  it("reads `serve` when the overlay ships one, name and all", () => {
    expect(serveOf({ ...BASE, serve: { side: "away", name: "Ada F." } })).toEqual({ side: "away", name: "Ada F." });
    expect(serveOf({ ...BASE, serve: { side: "home" } })).toEqual({ side: "home" });
  });

  it("falls back to tennis's `summary.detail.serving` (F13), as `{ side }`", () => {
    const tennis = payloadOf(moduleFor("tennis"));
    const side = servingSide(tennis.summary);
    expect(side, "premise: the engine's tennis summary names the server").not.toBeNull();
    expect(tennis.serve, "premise: tennis ships no `serve`").toBeUndefined();
    expect(serveOf(tennis)).toEqual({ side });
  });

  it("neither source → null (the empty case), and a null `serve` is no source", () => {
    expect(serveOf(BASE)).toBeNull();
    expect(serveOf({ ...BASE, serve: null })).toBeNull();
    expect(serveOf({ ...BASE, summary: { detail: { serving: null } } })).toBeNull();
  });

  it("for each group 2 sport's folded live ledger, exactly ONE of `summary.detail.serving` and `serve` is set, so the two never compete", () => {
    const withSource: string[] = [];
    let swept = 0;
    forEachSport(({ module: m }) => {
      const data = payloadOf(m);
      const fromSummary = servingSide(data.summary) !== null;
      const fromServe = data.serve !== undefined && data.serve !== null;
      expect(fromSummary && fromServe, `${m.key}: both sources set`).toBe(false);
      swept++;
      if (!fromSummary && !fromServe) return;
      withSource.push(m.key);
      expect(serveOf(data), `${m.key}: the reader answers the one source`).toEqual(
        fromServe ? data.serve : { side: servingSide(data.summary) },
      );
    });
    expect(swept, "the registry was swept").toBeGreaterThan(0);
    // R19's group 2, by name: tennis, badminton, table tennis, volleyball.
    expect([...withSource].sort()).toEqual(["badminton", "tabletennis", "tennis", "volleyball"]);
  });
});

function moduleFor(key: string): AnySportModule {
  const found = builtinModules.find((m) => m.key === key);
  if (!found) throw new Error(`premise: no builtin module ${key}`);
  return found;
}
