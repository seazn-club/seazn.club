// The server of a phone pad's test: a ledger, one entry a request, each folded by the sport's engine before it is taken. So nothing is recorded there
// that the product would refuse. A helper, not a suite.
import { EngineError, foldMatch, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";

export type Payload = Record<string, unknown>;
export type Spec = readonly [type: string, payload?: Payload];

interface Row {
  id: string;
  seq: number;
  type: string;
  payload: Payload;
  recorded_at: string;
  recorded_by: null;
  device_link_id: string;
  voids_event_id: string | null;
  idempotency_key: string | null;
}
type Post = { type: string; payload: Payload; expected_seq: number; idempotency_key: string; replaces_event_id?: string };
export const envelopeOf = (row: Row): EventEnvelope => ({
  id: row.id, fixtureId: "fx-1", seq: row.seq, type: row.type, payload: row.payload, recordedAt: row.recorded_at, recordedBy: null,
  ...(row.voids_event_id === null ? {} : { voids: row.voids_event_id }),
});

export function ledger(sport: AnySportModule, cfg: unknown, lineups: LineupPair, opened: readonly Spec[]) {
  const rows: Row[] = [];
  const add = (type: string, payload: Payload, more: Partial<Row> = {}): Row => {
    const seq = rows.length + 1;
    const row: Row = { id: `srv-${seq}`, seq, type, payload, recorded_at: new Date(Date.now() + server.aheadMs).toISOString(), recorded_by: null, device_link_id: "dl-1", voids_event_id: null, idempotency_key: null, ...more };
    foldMatch(sport, cfg, lineups, [...rows, row].map(envelopeOf), { strictFromSeq: seq }); // throws what the server would refuse
    rows.push(row);
    return row;
  };
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, ...(server.aheadMs === 0 ? {} : { headers: { date: new Date(Date.now() + server.aheadMs).toUTCString() } }) });
  const server = {
    rows,
    /** What the pad asked for, in order. A request that never arrived is not in it. */
    posts: [] as Post[],
    offline: false,
    /** How far its time of day is ahead of the phone's. */
    aheadMs: 0,
    /** Those that broke a rule of the sport. */
    refused: [] as Post[],
    /** Every request, or those it says. */
    refusing: false as boolean | ((post: Post) => boolean),
    /** How long it takes to answer a request, which it judges first. */
    answerMs: 0,
    /** How long a read of the ledger is on its way to it, and how many there were. */
    readMs: 0,
    reads: 0,
    /** What it answers to a read of the ledger. Not 200: it gives none. */
    readStatus: 200,
    /** An entry by another scorer. */
    theirs: (type: string, payload: Payload) => add(type, payload, { device_link_id: "dl-2" }),
    takeBack: (id: string) => add("core.void", { event_id: id }, { voids_event_id: id, device_link_id: "dl-2" }),
    /** The entries that count, less those the match opened with. */
    standing: () => rows.slice(opened.length).filter((row) => row.type !== "core.void" && !rows.some((v) => v.voids_event_id === row.id)).map(({ type, payload }) => ({ type, payload })),
    fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (server.offline) throw new TypeError("offline");
      const url = new URL(String(input), "http://pad.test");
      if (init?.method !== "POST") {
        if (url.pathname.endsWith("/state")) return json(200, { ok: true, data: { status: "in_play", last_seq: rows.length, state: null, summary: null, outcome: null } });
        server.reads += 1;
        if (server.readMs > 0) await new Promise((resolve) => setTimeout(resolve, server.readMs));
        if (server.readStatus !== 200) return json(server.readStatus, { ok: false, error: { code: "RAW", message: "raw" } });
        return json(200, { ok: true, data: rows.filter((row) => row.seq > Number(url.searchParams.get("since_seq") ?? 0)) });
      }
      const body = JSON.parse(String(init.body)) as Post;
      server.posts.push(body);
      const answer = judge(body);
      if (server.answerMs > 0) await new Promise((resolve) => setTimeout(resolve, server.answerMs));
      return answer;
    }) as typeof fetch,
  };
  const judge = (body: Post): Response => {
    if (typeof server.refusing === "function" ? server.refusing(body) : server.refusing) return json(422, { ok: false, error: { code: "VALIDATION", message: "raw" } });
    if (body.expected_seq !== rows.length) return json(409, { ok: false, error: { code: "SEQ_CONFLICT", message: "raw", current_seq: rows.length } });
    const target = body.type === "core.void" ? String(body.payload.event_id) : body.replaces_event_id;
    if (target !== undefined && !rows.some((row) => row.id === target)) return json(409, { ok: false, error: { code: "UNDO_TARGET_MISSING", message: target } });
    const before = rows.length;
    try {
      const struck = target === undefined ? null : add("core.void", { event_id: target }, { voids_event_id: target });
      const row = body.type === "core.void" ? struck! : add(body.type, body.payload, { idempotency_key: body.idempotency_key });
      return json(201, {
        ok: true,
        data: { seq: row.seq, state_summary: null, outcome: null, status: "in_play", event_id: row.id, ...(struck === null || struck === row ? {} : { void_event: { seq: struck.seq, event_id: struck.id } }) },
      });
    } catch (err) {
      if (!(err instanceof EngineError)) throw err;
      rows.length = before; // one transaction: a Correct's void goes with it
      server.refused.push(body);
      return json(422, { ok: false, error: { code: err.code, message: err.message } });
    }
  };
  for (const [type, payload] of opened) add(type, payload ?? {});
  return server;
}
