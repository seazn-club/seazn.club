// capture-sponsor-proof.v1 — the phone's proof that a sponsor card was in its video: the body, its answers and its refusals
// (sponsor airtime proof spec 2026-11-30 §6.2, §6.4, §7.2; web plan T2, D8, D11, D15, P14, R2-2; root's confirmations
// `25b8ae76` and `aa36c806` on capture PR #82). The drift gate (capture-contract.test.ts) pins the file's checksum, its parity
// with the twins in capture-schemas.ts, its 31 fixtures and the one cross-field rule (ZOD_ONLY); this file holds the file to
// the SPEC: the answer table, the retry rule, §7.2's bounds, the cross-field rule's word, the body cap, the prose the phone
// builds on, and that every moment id the server mints fits the body.
//
// Every expected value is typed here from the spec's text and the plan's rulings, or read from a declaration (the title
// contract's $defs.momentId, the engine's `naturalBreaks`, the carousel's scenes) — never off capture-schemas.ts.
//
// What is NOT here: the route (web plan T5). This file proves what the contract SAYS; T5's route test drives every word.
//
// Pure — no DB. One "sport" on purpose: the body reads no sport; the moment-id sweep reads the whole registry.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { builtinModules } from "@seazn/engine/sports";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { carouselMomentId } from "@/components/overlay/sponsor-card";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { isFrameMomentId } from "@/server/sponsors/airings";
import { buildOpenApiDocument } from "../openapi";
import {
  CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES, CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES, CAPTURE_SPONSOR_PROOF_MAX_HEIGHT,
  CAPTURE_SPONSOR_PROOF_MAX_WIDTH, CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS, CaptureSponsorProof, CaptureSponsorProofOk,
  CaptureSponsorProofRefusalCode, CaptureSponsorProofRetryable, CaptureSponsorProofStatuses, proofTimesAgree,
} from "../capture-schemas";

type Json = Record<string, unknown>;

const CONTRACTS = resolve(import.meta.dirname, "../../../../../../docs/contracts");
const FILE = "capture-sponsor-proof.v1.json";
const ID = `https://seazn.club/contracts/${FILE}`;
const file = (): Json => JSON.parse(readFileSync(resolve(CONTRACTS, FILE), "utf8")) as Json;
const titleFile = (): Json => JSON.parse(readFileSync(resolve(CONTRACTS, "capture-overlay-title.v1.json"), "utf8")) as Json;
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(resolve(CONTRACTS, "fixtures", "capture-sponsor-proof.v1", `${name}.json`), "utf8")) as unknown;
const def = (name: string): Json => (file().$defs as Record<string, Json>)[name]!;
const props = (node: Json): Record<string, Json> => node.properties as Record<string, Json>;

// ---------------------------------------------------------------------------------------------------------------
// The rulebook, typed from the spec's text and the plan's rulings.
// ---------------------------------------------------------------------------------------------------------------
/** §7.2's refusals plus root's confirmation `25b8ae76` (`invalid_item` 400, `no_session` 404, `not_a_stream_code` 404) and the
 *  record's words for 401, 413, 422, 429 and 503 (web plan T2's answer table) — eleven words, each with its status. */
const SPEC_SPONSOR_PROOF_REFUSALS: Record<string, number> = {
  code_ended: 401, not_a_stream_code: 404, invalid_moment: 400, invalid_item: 400, no_session: 404, too_late: 410,
  too_large: 413, not_jpeg: 415, invalid: 422, rate_limited: 429, unavailable: 503,
};
/** D15: the phone treats every 4xx but 429 as final; 429 and 5xx retry. The two words worth retrying, in this order. */
const SPEC_RETRYABLE = ["rate_limited", "unavailable"];
/** §7.2's table: the body's seven fields. */
const SPEC_FIELDS = ["sid", "momentId", "capturedAt", "inVideoAtCapture", "onAirMs", "inVideoMs", "image"];
/** §7.2: `onAirMs` "int ≥ 0, ≤ 60 000"; `inVideoMs` "int ≥ 0, ≤ onAirMs" (so ≤ 60 000 too). */
const SPEC_ON_AIR_MAX = 60_000;
/** §6.2.2 / §7.2: "the image decodes as base64 to at most 64 KiB", "≤ 640 × 360". */
const SPEC_IMAGE_MAX = 64 * 1024;
const SPEC_MAX_W = 640, SPEC_MAX_H = 360;
/** D11: "a 65 536-byte image is 87 384 base64 characters, plus the fields" — the cap the plan sets, typed. */
const SPEC_BODY_MAX = 90_112;
const SPEC_IMAGE_B64_CHARS = 87_384;
/** §7.2 and the title contract (m7): "string ≤ 80", the channel's charset. */
const SPEC_MOMENT_ID_PATTERN = "^[A-Za-z0-9:._-]{1,80}$";
/** §7.2's answers. */
const SPEC_OK_RESULTS = ["stored", "resent"];
/** §7.2: each success with its status. 201 for the first proof of a card, 200 for a re-send (the first stands). */
const SPEC_OK_STATUS: Record<string, number> = { stored: 201, resent: 200 };

const DECLARED_KINDS = [...new Set(builtinModules.flatMap((m) => (m.naturalBreaks?.kinds ?? []).map((k) => k.kind)))];

function validator(): (pointer: string, value: unknown) => boolean {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  addFormats(ajv);
  ajv.addSchema(file());
  return (pointer, value) => {
    const validate = ajv.getSchema(`${ID}${pointer}`);
    expect(validate, `${FILE}${pointer}: ajv resolves the shape`).toBeDefined();
    return validate!(value) as boolean;
  };
}
const full = (): Json => fixture("request-valid-full") as Json;

describe("capture-sponsor-proof.v1: the proof, held to the spec", () => {
  it("the refusal words and statuses are the spec's answer table: eleven words, each with its status, in $defs.statuses, the refusal enum, the twins and the prose", () => {
    const statuses = def("statuses");
    // The phone reads `$defs.statuses.properties.<word>.const` (phone plan Task 1 Step 3): the table, word for word.
    const fromFile = Object.fromEntries(Object.entries(props(statuses)).map(([word, node]) => [word, node.const]));
    expect(fromFile).toEqual(SPEC_SPONSOR_PROOF_REFUSALS);
    let words = 0;
    for (const [word, status] of Object.entries(SPEC_SPONSOR_PROOF_REFUSALS)) {
      expect(props(statuses)[word], word).toMatchObject({ type: "number", const: status });
      expect(String(props(statuses)[word]!.description ?? ""), `${word}: its cause is stated`).not.toBe("");
      words++;
    }
    expect(words).toBe(11);
    // Closed both ways: every word required, no other key.
    expect([...(statuses.required as string[])].sort()).toEqual(Object.keys(SPEC_SPONSOR_PROOF_REFUSALS).sort());
    expect(statuses.additionalProperties).toBe(false);
    // The refusal body's code is exactly the table's words, in the file and in the twins.
    const code = props(def("refusal")).code!;
    expect([...(code.enum as string[])].sort()).toEqual(Object.keys(SPEC_SPONSOR_PROOF_REFUSALS).sort());
    expect([...CaptureSponsorProofRefusalCode.options].sort()).toEqual(Object.keys(SPEC_SPONSOR_PROOF_REFUSALS).sort());
    let twinWords = 0;
    for (const [word, schema] of Object.entries(CaptureSponsorProofStatuses.shape)) {
      expect((schema as unknown as { value: number }).value, `the twin's ${word}`).toBe(SPEC_SPONSOR_PROOF_REFUSALS[word]);
      twinWords++;
    }
    expect(twinWords).toBe(11);
    // The prose names each word with its status, as `<status> <word>` (the refusal's description, where the phone reads why).
    const why = String(def("refusal").description);
    let named = 0;
    for (const [word, status] of Object.entries(SPEC_SPONSOR_PROOF_REFUSALS)) {
      expect(why, `${status} ${word}`).toContain(`${status} ${word} (`);
      named++;
    }
    expect(named).toBe(11);
    // The empty case: an empty table is no table.
    const admits = validator();
    expect(admits("#/$defs/statuses", {}), "{} is refused").toBe(false);
    expect(admits("#/$defs/statuses", fixture("statuses-valid")), "premise: the full table is admitted").toBe(true);
  });

  it("invalid_item is 400 and is the in-video rule's word, in the table and in the prose (P14, D15)", () => {
    expect(SPEC_SPONSOR_PROOF_REFUSALS.invalid_item, "premise: the ruling").toBe(400);
    expect(props(def("statuses")).invalid_item!.const).toBe(400);
    expect(CaptureSponsorProofStatuses.shape.invalid_item.value).toBe(400);
    // Not the schema's word: a body that fails the schema is 422 invalid, a body that breaks the cross-field rule 400 invalid_item.
    expect(SPEC_SPONSOR_PROOF_REFUSALS.invalid).toBe(422);
    const root = String(file().description);
    expect(root).toContain("A proof whose inVideoMs is greater than its onAirMs breaks a rule JSON Schema cannot state");
    expect(root).toContain("the server refuses it 400 invalid_item");
    expect(String(def("refusal").description)).toContain("400 invalid_item (the body breaks a rule this schema cannot state: inVideoMs greater than onAirMs)");
    expect(String(props(file()).inVideoMs!.description)).toContain("400 invalid_item");
  });

  it("429 is the only retryable 4xx: $defs.retryable is rate_limited and unavailable, and every other word is a final 4xx (9, counted)", () => {
    const retryable = def("retryable");
    // The phone reads `$defs.retryable.prefixItems[*].const` (phone plan Task 1 Step 3).
    const words = (retryable.prefixItems as Json[]).map((n) => n.const as string);
    expect(words).toEqual(SPEC_RETRYABLE);
    expect(CaptureSponsorProofRetryable.safeParse(SPEC_RETRYABLE).success, "the twin admits the pair").toBe(true);
    const statusOf = (w: string): number => SPEC_SPONSOR_PROOF_REFUSALS[w]!;
    const retryStatuses = words.map(statusOf);
    expect(retryStatuses).toEqual([429, 503]);
    expect(retryStatuses.filter((s) => s >= 400 && s < 500), "the retryable 4xx").toEqual([429]);
    let finals = 0;
    for (const word of Object.keys(SPEC_SPONSOR_PROOF_REFUSALS).filter((w) => !words.includes(w))) {
      const status = statusOf(word);
      expect(status >= 400 && status < 500 && status !== 429, `${word} ${status}: a final 4xx`).toBe(true);
      finals++;
    }
    expect(finals).toBe(9);
    // The prose states the rule where the phone reads it.
    const root = String(file().description);
    expect(root).toContain("every 4xx except 429 is final (drop the proof, never retry it)");
    expect(root).toContain("429 carries Retry-After");
    expect(root).toContain("a 5xx, or no answer, may be retried");
    expect(String(retryable.description)).toContain("429 is the only retryable 4xx");
  });

  it("retryable is exactly two words in the FILE: minItems 2, maxItems 2 and a refusing items, so the short, empty and extra fixtures are refused (R2-2; 3, counted)", () => {
    const retryable = def("retryable");
    expect({ minItems: retryable.minItems, maxItems: retryable.maxItems, items: retryable.items }).toEqual({ minItems: 2, maxItems: 2, items: { not: {} } });
    const admits = validator();
    let refused = 0;
    for (const name of ["retryable-invalid-short", "retryable-invalid-empty", "retryable-invalid-extra"]) {
      const value = fixture(name) as string[];
      expect(admits("#/$defs/retryable", value), `${name}: the file refuses it`).toBe(false);
      expect(CaptureSponsorProofRetryable.safeParse(value).success, `${name}: the twin refuses it`).toBe(false);
      refused++;
    }
    expect(refused).toBe(3);
    // The premises the three rest on: each differs from the pair only in its length (the prefix it keeps is the pair's).
    expect(fixture("retryable-invalid-short")).toEqual(SPEC_RETRYABLE.slice(0, 1));
    expect(fixture("retryable-invalid-empty")).toEqual([]);
    expect((fixture("retryable-invalid-extra") as string[]).slice(0, 2)).toEqual(SPEC_RETRYABLE);
  });

  it("bounds are §7.2's: seven fields, strict; onAirMs and inVideoMs whole 0..60000; momentId the title contract's id; capturedAt an RFC 3339 date-time; image standard base64 or null", () => {
    const root = file();
    expect([...(root.required as string[])].sort()).toEqual([...SPEC_FIELDS].sort());
    expect(Object.keys(props(root)).sort()).toEqual([...SPEC_FIELDS].sort());
    expect(root.additionalProperties).toBe(false);
    for (const ms of ["onAirMs", "inVideoMs"]) {
      expect(props(root)[ms], ms).toMatchObject({ type: "integer", minimum: 0, maximum: SPEC_ON_AIR_MAX });
    }
    expect(CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS).toBe(SPEC_ON_AIR_MAX);
    // m7: the proof's moment id IS the title channel's, so the two vendored files agree.
    expect(props(root).momentId!.pattern).toBe(SPEC_MOMENT_ID_PATTERN);
    expect(props(root).momentId!.pattern).toBe(((titleFile().$defs as Record<string, Json>).momentId!).pattern);
    expect(props(root).capturedAt!.format).toBe("date-time");
    expect(props(root).sid!.format).toBe("uuid");
    // The picture's limits are the server's checks (413, 415, 422), not the schema's: typed here so the route (T5) reads them.
    expect(CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES).toBe(SPEC_IMAGE_MAX);
    expect([CAPTURE_SPONSOR_PROOF_MAX_WIDTH, CAPTURE_SPONSOR_PROOF_MAX_HEIGHT]).toEqual([SPEC_MAX_W, SPEC_MAX_H]);

    const admits = validator();
    const base = full();
    // [what, the body, the file's verdict] — each differs from the valid full proof in one field; the twin must agree.
    const probes: [string, Json, boolean][] = [
      ["onAirMs 0", { ...base, onAirMs: 0, inVideoMs: 0 }, true],
      ["onAirMs 60000", { ...base, onAirMs: 60_000 }, true],
      ["onAirMs 60001", fixture("request-invalid-on-air-60001") as Json, false],
      ["onAirMs -1", { ...base, onAirMs: -1 }, false],
      ["onAirMs 1.5", { ...base, onAirMs: 1.5 }, false],
      ["inVideoMs -1", { ...base, inVideoMs: -1 }, false],
      ["inVideoMs 60001", { ...base, onAirMs: 60_000, inVideoMs: 60_001 }, false],
      ["momentId 80", { ...base, momentId: "9".repeat(70) + ":sponsor.x" }, true],
      ["momentId 81", fixture("request-invalid-moment-81") as Json, false],
      ["momentId with /", fixture("request-invalid-moment-slash") as Json, false],
      ["momentId empty", { ...base, momentId: "" }, false],
      ["capturedAt with an offset", fixture("request-valid-offset-at") as Json, true],
      ["capturedAt with no zone", { ...base, capturedAt: "2026-11-30T18:00:05.123" }, false],
      ["capturedAt to the minute", { ...base, capturedAt: "2026-11-30T18:00Z" }, false],
      ["sid not a uuid", { ...base, sid: "not-a-uuid" }, false],
      ["inVideoAtCapture a string", { ...base, inVideoAtCapture: "true" }, false],
      ["image null", fixture("request-valid-null-image") as Json, true],
      ["image not base64", fixture("request-invalid-not-base64") as Json, false],
      ["image empty", { ...base, image: "" }, false],
      ["image unpadded", { ...base, image: "AAA" }, false],
      ["image url-safe alphabet", { ...base, image: "-_-_" }, false],
      // RFC 4648 §4 has no line breaks (Android's Base64.DEFAULT wraps at 76 and ends on "\n"; the phone sends NO_WRAP). Each
      // string is a whole number of 4-character quanta, so only the alphabet can refuse it, never the length.
      ["image with a line break inside", { ...base, image: "AAA\nAAAA" }, false],
      ["image with a trailing line break", { ...base, image: "AAAAAAA\n" }, false],
      ["image with a space", { ...base, image: "AAAA AAA" }, false],
      ["image a progressive JPEG (SOF2)", fixture("request-valid-progressive") as Json, true],
      ["image absent", Object.fromEntries(Object.entries(base).filter(([k]) => k !== "image")), false],
      ["an extra key", fixture("request-invalid-extra-key") as Json, false],
    ];
    const breaks = probes.filter(([what]) => /line break|space$/.test(what)).map(([, body]) => String(body.image));
    expect(breaks.map((s) => s.length % 4), "premise: whole quanta, so the alphabet does the refusing").toEqual([0, 0, 0]);
    let probed = 0;
    for (const [what, body, verdict] of probes) {
      expect(admits("", body), `${what}: the file`).toBe(verdict);
      expect(CaptureSponsorProof.safeParse(body).success, `${what}: the twin`).toBe(verdict);
      probed++;
    }
    expect(probed).toBe(27);
    // The full fixture's picture is a real JPEG within the limits: SOI first, and its frame header's size (a premise, read here
    // by hand: the SOF0 marker FF C0, then length, precision, height, width).
    const jpeg = Buffer.from(base.image as string, "base64");
    expect(jpeg.subarray(0, 2).toString("hex"), "premise: SOI").toBe("ffd8");
    const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
    expect(sof, "premise: a baseline frame header").toBeGreaterThan(0);
    const [h, w] = [jpeg.readUInt16BE(sof + 5), jpeg.readUInt16BE(sof + 7)];
    expect(w <= SPEC_MAX_W && h <= SPEC_MAX_H && w > 0 && h > 0, `premise: ${w} × ${h} within 640 × 360`).toBe(true);
    expect(jpeg.length).toBeLessThanOrEqual(SPEC_IMAGE_MAX);
    // The progressive vector differs from the full proof in its picture alone, and that picture's only frame header is SOF2
    // (FF C2), never SOF0: the server must read it as a JPEG (T.81's frame headers include C2), so it stays a valid request.
    const progressive = fixture("request-valid-progressive") as Json;
    expect({ ...progressive, image: base.image }, "premise: only the image differs").toEqual(base);
    const p = Buffer.from(progressive.image as string, "base64");
    expect(p.subarray(0, 2).toString("hex"), "premise: SOI").toBe("ffd8");
    expect(p.indexOf(Buffer.from([0xff, 0xc0])), "premise: no baseline frame header").toBe(-1);
    const sof2 = p.indexOf(Buffer.from([0xff, 0xc2]));
    expect(sof2, "premise: a progressive frame header").toBeGreaterThan(0);
    const [ph, pw] = [p.readUInt16BE(sof2 + 5), p.readUInt16BE(sof2 + 7)];
    expect(pw <= SPEC_MAX_W && ph <= SPEC_MAX_H && pw > 0 && ph > 0, `premise: ${pw} × ${ph} within 640 × 360`).toBe(true);
    expect(p.length).toBeLessThanOrEqual(SPEC_IMAGE_MAX);
  });

  it("inVideoMs over onAirMs is admitted by the file, refused by the twin on inVideoMs alone, and STATED in the prose", () => {
    const admits = validator();
    const over = fixture("request-invalid-in-video-over-on-air") as Json;
    expect((over.inVideoMs as number) > (over.onAirMs as number), "premise: the fixture breaks the rule").toBe(true);
    expect(admits("", over), "the file admits it (JSON Schema cannot compare two fields)").toBe(true);
    const result = CaptureSponsorProof.safeParse(over);
    expect(result.success, "the twin refuses it").toBe(false);
    expect(result.error?.issues.map((i) => i.path.join(".")), "on inVideoMs alone").toEqual(["inVideoMs"]);
    // The rule, §7.2's "inVideoMs ≤ onAirMs", as a table typed here: [onAirMs, inVideoMs, agrees?].
    const table: [number, number, boolean][] = [
      [0, 0, true], [8_000, 8_000, true], [8_000, 0, true], [8_000, 7_999, true], [60_000, 60_000, true],
      [8_000, 8_001, false], [0, 1, false], [59_999, 60_000, false],
    ];
    let rows = 0;
    for (const [onAirMs, inVideoMs, agrees] of table) {
      expect(proofTimesAgree({ onAirMs, inVideoMs }), `${inVideoMs} of ${onAirMs}`).toBe(agrees);
      expect(CaptureSponsorProof.safeParse({ ...full(), onAirMs, inVideoMs }).success, `the twin: ${inVideoMs} of ${onAirMs}`).toBe(agrees);
      expect(admits("", { ...full(), onAirMs, inVideoMs }), `the file admits ${inVideoMs} of ${onAirMs}`).toBe(true);
      rows++;
    }
    expect(rows).toBe(8);
    expect(table.filter(([, , a]) => !a), "the table has refusals").toHaveLength(3);
    const inVideo = String(props(file()).inVideoMs!.description);
    expect(inVideo).toContain("never more than onAirMs");
    expect(inVideo).toContain("JSON Schema cannot compare two fields");
  });

  it("the body cap fits a full legal body: a 65 536-byte image with every field at its bound serialises under CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES (D11)", () => {
    expect(CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES).toBe(SPEC_BODY_MAX);
    const image = Buffer.alloc(SPEC_IMAGE_MAX, 0xa5);
    image[0] = 0xff; image[1] = 0xd8;
    const b64 = image.toString("base64");
    expect(b64, "premise: the plan's arithmetic").toHaveLength(SPEC_IMAGE_B64_CHARS);
    // Every field at its widest: an 80-character id, a nanosecond capturedAt with an offset (the date-time has no length
    // bound; this is the widest a clock writes), false (longer than true), both times at 60000.
    const body = {
      sid: "5f2c8a1e-3b4d-4e6f-8a9b-0c1d2e3f4a5b", momentId: "9".repeat(70) + ":sponsor.x",
      capturedAt: "2026-11-30T18:00:05.123456789+05:45", inVideoAtCapture: false, onAirMs: 60_000, inVideoMs: 60_000, image: b64,
    };
    expect((body.momentId).length, "premise: the id at its bound").toBe(80);
    expect(CaptureSponsorProof.safeParse(body).success, "premise: a legal body (the twin)").toBe(true);
    expect(validator()("", body), "premise: a legal body (the file)").toBe(true);
    const bytes = Buffer.byteLength(JSON.stringify(body), "utf8");
    expect(bytes, `a full legal body is ${bytes} bytes`).toBeLessThanOrEqual(SPEC_BODY_MAX);
    // The cap is stated where the phone reads it.
    expect(String(def("refusal").description)).toContain(`413 too_large (the body is over ${SPEC_BODY_MAX} bytes, or the image decodes to more than ${SPEC_IMAGE_MAX} bytes`);
  });

  it("the answers are §7.2's: 201 stored and 200 resent (the first proof stands), and nothing else", () => {
    const ok = def("ok");
    expect([...(props(ok).result!.enum as string[])].sort()).toEqual([...SPEC_OK_RESULTS].sort());
    expect(ok.additionalProperties).toBe(false);
    let answers = 0;
    for (const result of SPEC_OK_RESULTS) {
      expect(CaptureSponsorProofOk.safeParse({ result }).success, result).toBe(true);
      answers++;
    }
    expect(answers).toBe(2);
    expect(CaptureSponsorProofOk.safeParse(fixture("ok-invalid-other")).success).toBe(false);
    expect(CaptureSponsorProofOk.safeParse({}).success, "the empty answer").toBe(false);
    const root = String(file().description);
    expect(root).toContain("201 stored");
    expect(root).toContain("200 resent");
    expect(root).toContain("the first proof stands, this one is stored nowhere");
  });

  it("the prose carries the route, the Bearer, one proof per request, the server's checks, privacy and caching", () => {
    const root = String(file().description);
    const why = String(def("refusal").description);
    const phrases: [where: string, text: string][] = [
      [root, "POST /api/v1/capture/codes/{code}/sponsor-proofs"],
      [root, "Authorization: Bearer <tok>"],
      [root, "ONE proof per request"],
      [root, "Cache-Control: private, no-store"],
      [root, "The image is the score layer alone"],
      [root, "never a camera pixel"],
      [root, "The server never logs the tok or the image"],
      [why, "capturedAt is more than 10 minutes ahead of the server's clock (behind is accepted)"],
      [why, "wider than 640 or taller than 360"],
      [why, "or it is a composed session"],
      [why, "the broadcast ended more than 30 minutes ago"],
      [why, "starts with the JPEG start-of-image marker FF D8"],
      // The 415 clause beyond §6.2.2 (which names only SOI): which markers are a frame header is T.81's list, typed here.
      [why, "and carries a frame header (SOF) with its height and width"],
      [why, "any T.81 SOFn marker, FF C0-C3, C5-C7, C9-CB or CD-CF, so baseline SOF0 and progressive SOF2 alike"],
      [why, "FF C4 (DHT), C8 and CC are not frame headers"],
      [why, "An image that ends before its frame header's width is read is not_jpeg too"],
      [why, "wider than 640 or taller than 360 (640 × 360), or 0 wide or 0 tall"],
      [why, "the server stops reading at the cap, before it parses anything"],
      [why, "240 proofs an hour for this code"],
      [String(props(file()).image!.description), "no line breaks"],
      [String(props(file()).image!.description), "null when the capture failed"],
      // §6.2.2's order on the picture, and the empty string's answer.
      [String(props(file()).image!.description), "checked in that order and the first check to fail answers: 413, then 415, then 422"],
      [String(props(file()).image!.description), "never decodes the picture"],
      [String(props(file()).image!.description), "An empty string is refused by this schema (422 invalid)"],
    ];
    let pinned = 0;
    for (const [where, text] of phrases) {
      expect(where, text).toContain(text);
      pinned++;
    }
    expect(pinned).toBe(24);
  });

  it("every moment id the server mints fits the proof's momentId, at its widest (another sport: the whole registry)", () => {
    const admits = validator();
    const ids = [
      // int4's top seq for every break kind the engine declares, and the year-9999 bucket for every carousel scene.
      ...DECLARED_KINDS.map((kind) => sponsorMomentId(2_147_483_647, kind)),
      ...SPONSOR_CAROUSEL_SCENES.map((scene) => carouselMomentId(scene, Date.UTC(9999, 11, 31))),
    ];
    expect(DECLARED_KINDS.length, "premise: the engine declares break kinds").toBeGreaterThan(0);
    let checked = 0;
    for (const momentId of ids) {
      expect(isFrameMomentId(momentId), `${momentId}: a frame moment id`).toBe(true);
      expect(admits("", { ...full(), momentId }), `${momentId}: the file`).toBe(true);
      expect(CaptureSponsorProof.safeParse({ ...full(), momentId }).success, `${momentId}: the twin`).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
    expect(checked).toBe(DECLARED_KINDS.length + SPONSOR_CAROUSEL_SCENES.length);
  });
});

// T9 whole-branch review m3: the route's 200 `resent` was in the summary text and the 201 enum, but not in `responses`. The document
// is what a client generator reads, so every status the route answers has to be a declared response, with its own body.
describe("capture-sponsor-proof.v1: the published OpenAPI operation declares every answer the route gives", () => {
  const PATH = "/api/v1/capture/codes/{code}/sponsor-proofs";
  type Response = { content?: { "application/json"?: { schema?: Json; example?: unknown } } };
  const responses = (): Record<string, Response> => {
    const doc = buildOpenApiDocument() as { paths: Record<string, Record<string, { responses: Record<string, Response> }>> };
    const post = doc.paths[PATH]?.post;
    expect(post, `premise: ${PATH} is in the document`).toBeDefined();
    return post!.responses;
  };
  const schemaOf = (status: number): Json => {
    const r = responses()[String(status)];
    expect(r, `${status} is a declared response`).toBeDefined();
    const schema = r!.content?.["application/json"]?.schema;
    expect(schema, `${status} declares a JSON body`).toBeDefined();
    return schema!;
  };
  const admits = (status: number, body: unknown): boolean => {
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    return ajv.compile(schemaOf(status))(body) as boolean;
  };

  it("declares exactly the statuses the spec names: 201 and 200 for the successes, and each refusal word's status; none more, none fewer", () => {
    const expected = [...new Set([...Object.values(SPEC_OK_STATUS), ...Object.values(SPEC_SPONSOR_PROOF_REFUSALS)])].sort((a, b) => a - b);
    expect(expected, "premise: the spec's statuses (2 successes, 9 distinct refusal statuses)").toHaveLength(11);
    expect(Object.keys(responses()).map(Number).sort((a, b) => a - b)).toEqual(expected);
  });

  it("201 admits {result: stored} and refuses resent; 200 admits {result: resent} and refuses stored (the narrowing, both directions; 4 checks, counted)", () => {
    let checked = 0;
    for (const [word, status] of Object.entries(SPEC_OK_STATUS)) {
      const other = SPEC_OK_RESULTS.find((w) => w !== word)!;
      expect(admits(status, { result: word }), `${status} admits ${word}`).toBe(true);
      expect(admits(status, { result: other }), `${status} refuses ${other}`).toBe(false);
      checked += 2;
    }
    expect(admits(200, {}), "the empty answer").toBe(false);
    expect(admits(200, { result: "resent", extra: 1 }), "strict: no extra key").toBe(false);
    expect(checked).toBe(4);
    // The contract's own `ok` is untouched: still the one schema holding both words.
    expect([...CaptureSponsorProofOk.shape.result.options].sort()).toEqual([...SPEC_OK_RESULTS].sort());
  });

  it("each success's published example is its own word, and the schema admits it", () => {
    let checked = 0;
    for (const [word, status] of Object.entries(SPEC_OK_STATUS)) {
      const example = responses()[String(status)]!.content!["application/json"]!.example;
      expect(example, `${status}'s example`).toEqual({ result: word });
      expect(admits(status, example), `${status} admits its example`).toBe(true);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("every refusal word is admitted under its own status and by no other word's body (11 words, counted; the body is the bare refusal, no envelope)", () => {
    let checked = 0;
    for (const [word, status] of Object.entries(SPEC_SPONSOR_PROOF_REFUSALS)) {
      expect(admits(status, { code: word, message: "x" }), `${status} admits ${word}`).toBe(true);
      expect(admits(status, { code: "not_a_word", message: "x" }), `${status} refuses a word outside the table`).toBe(false);
      expect(admits(status, { ok: false, error: { code: word, message: "x" } }), `${status}: the bare body, not the envelope`).toBe(false);
      checked++;
    }
    expect(checked).toBe(11);
  });
});
