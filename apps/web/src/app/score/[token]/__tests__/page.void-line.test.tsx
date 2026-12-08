// Truth run 2026-12-02 (RED 1): the scorer pad showed a stored VOID reset as "ABANDONED", and a device link could be minted for it by API (201).
// A stored void line (`isStoredVoidLine`: abandoned, no outcome, no seats) is a match nobody plays - the console, the match centre and the run sheet already
// say so (VOID_LINE_NOT_A_MATCH, a 404 "no longer valid", "Not needed"). Here the pad and the mint door say it too.
//
// The REAL producer on both ends, no fixture on either: a double elimination of four with the reset ON, a pad link minted on the reset while it is still
// the unseated "if needed" line (a legal mint: TBD sides are allowed), then played through the scorer's own events until the winners' champion takes the first grand
// final - the engine's own settle turns the reset into the stored void line. The page under test is the REAL async server component, rendered to HTML.
// Expected values come from the rulebook and the product's own words: the void line's shape is the reset-row reader's (`resetRowFormOrNull` -> "not_owed"), the
// refusal is the table's (`KNOCKOUT_REFUSALS`), the dead screen is the dictionary's `device.dead.gone` - never a value read back from the page.
// Badminton only: the pad's dead branch and the mint door read stored columns (status, outcome, the two seats), no sport field.
//
// Real Postgres required; skipped without DATABASE_URL.
import { randomBytes as kekBytes, randomUUID } from "node:crypto";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";
import { sql, withTenant } from "@/lib/db";
import { isStoredVoidLine } from "@/lib/bye-line";
import { KNOCKOUT_REFUSALS } from "@/lib/knockout-refusals";
import { resetRowFormOrNull } from "@/lib/reset-row";
import { builtinModules } from "@seazn/engine/sports";
import { CreateStage } from "@/server/api-v1/schemas";
import { getDeviceLinkBootstrap } from "@/server/usecases/device-link-bootstrap";
import { createDeviceLink, ensureDeviceLink, ensureDeviceLinks, provideSealedLink, resolveDeviceLinkToken } from "@/server/usecases/device-links";
import { createCompetition } from "@/server/usecases/competitions";
import { createDivision } from "@/server/usecases/divisions";
import { createEntrants } from "@/server/usecases/entrants";
import { readScanFixture } from "@/server/usecases/scan-fixture";
import { startDivision } from "@/server/usecases/schedule";
import { createStages, generateStageFixtures } from "@/server/usecases/stages";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { playBadminton, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import en from "@/dictionaries/en/ui.json";
import ScorePadPage from "../page";

vi.stubEnv("DEVICE_LINK_KEK", kekBytes(32).toString("hex"));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" as const }));
vi.mock("next/navigation", async (orig) => ({ ...(await orig<typeof import("next/navigation")>()), useRouter: () => ({ refresh: () => undefined }) }));
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function render(secret: string): Promise<string> {
  const tree = (await ScorePadPage({ params: Promise.resolve({ token: secret }) })) as ReactElement;
  return renderToStaticMarkup(tree);
}

/** A 4-entrant double elimination with the reset ON, started. The reset carries a pad link minted BEFORE it is settled; then every seated line is played, the
 *  home (better) side winning, so the winners' champion takes the first grand final and the reset becomes the stored void line. */
async function voidResetScene() {
  const m = builtinModules.find((x) => x.key === "badminton")!;
  const variant = Object.keys(m.variants)[0]!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Void pad " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + suffix, sport_key: "badminton", variant_key: variant, config: m.variants[variant] as Record<string, unknown> });
  await createEntrants(auth, division.id, Array.from({ length: 4 }, (_, i) => ({ kind: m.entrantModel?.defaultKind ?? "individual", display_name: `P${i + 1}`, seed: i + 1, members: [] })) as never);
  const [stage] = await createStages(auth, division.id, CreateStage.parse({ seq: 1, kind: "double_elim", name: "Double", config: { bracketReset: true }, progression: null }));
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const before = await rowsOf(stage!.id);
  const reset = before.find((r) => r.ext_key === "gf-reset")!;
  const gf = before.find((r) => r.ext_key === "gf")!;
  const early = await ensureDeviceLink(auth, reset.id); // the unseated "if needed" line: a legal mint
  for (let guard = 0; guard < 20; guard++) {
    const next = (await rowsOf(stage!.id)).find((r) => r.status === "scheduled" && r.home_entrant_id !== null && r.away_entrant_id !== null);
    if (next === undefined) break;
    await playBadminton(auth, next.id, true);
  }
  const after = await rowsOf(stage!.id);
  return { auth, orgId: auth.orgId, competitionId: comp.id, resetId: reset.id, gfId: gf.id, earlySecret: early.secret, after };
}

describe.runIf(HAS_DB)("W6 truth run: a stored void reset is not a match on the pad or at the mint door", () => {
  it("premise: the reset is the stored void line, by the producer's own settle (anti-vacuity: the fixture is the shape under test)", async () => {
    const s = await voidResetScene();
    const reset = s.after.find((r) => r.id === s.resetId)!;
    const gf = s.after.find((r) => r.id === s.gfId)!;
    expect(gf.status, "the first grand final was decided").toBe("decided");
    expect(isStoredVoidLine(reset), "the reset is the stored void line").toBe(true);
    expect(resetRowFormOrNull({ ...reset, conditional: true } as never), "and the reset-row reader calls it not owed").toBe("not_owed");
  }, 300_000);

  it("the pad opened on the void reset's link is the dead screen 'This match no longer exists' - no pad, no 'ABANDONED'; a real line's pad still opens", async () => {
    const s = await voidResetScene();
    const html = await render(s.earlySecret);
    expect(html, "the page says the match is gone").toContain(en["device.dead.gone"]);
    expect(html.toLowerCase(), "and never calls it abandoned").not.toContain("abandoned");
    const real = await ensureDeviceLink(s.auth, s.gfId);
    const realHtml = await render(real.secret);
    expect(realHtml, "positive pair: a real line's link is not the dead screen").not.toContain(en["device.dead.gone"]);
  }, 300_000);

  it("the one scan read (the page's and GET /api/v1/device-link's) finds no void line; the bootstrap 404s it, and still answers for a real line", async () => {
    const s = await voidResetScene();
    expect(await readScanFixture(s.orgId, s.resetId), "no scan row for a void line").toBeNull();
    expect((await readScanFixture(s.orgId, s.gfId))?.id, "positive pair: a real line has one").toBe(s.gfId);
    const link = await resolveDeviceLinkToken(s.earlySecret);
    await expect(getDeviceLinkBootstrap(link, (k) => k), "the bootstrap of a void line").rejects.toMatchObject({ status: 404 });
    const real = await ensureDeviceLink(s.auth, s.gfId);
    await expect(getDeviceLinkBootstrap(await resolveDeviceLinkToken(real.secret), (k) => k), "positive pair: a real line's").resolves.toMatchObject({ fixture_id: s.gfId });
  }, 300_000);

  it("a device link is refused for a void line by name (422 VOID_LINE_NOT_A_MATCH), on the ensure door and the reissue door; nothing is written; a real line mints", async () => {
    const s = await voidResetScene();
    const REFUSAL = { status: 422, code: "VOID_LINE_NOT_A_MATCH", message: KNOCKOUT_REFUSALS.VOID_LINE_NOT_A_MATCH.en };
    const linksOn = async (id: string) => (await sql<{ n: number }[]>`select count(*)::int as n from device_links where fixture_id = ${id}`)[0]!.n;
    const before = await linksOn(s.resetId);
    await expect(ensureDeviceLink(s.auth, s.resetId)).rejects.toMatchObject(REFUSAL);
    await expect(createDeviceLink(s.auth, s.resetId, null)).rejects.toMatchObject(REFUSAL);
    expect(await linksOn(s.resetId), "a refused mint writes nothing").toBe(before);
    await expect(ensureDeviceLink(s.auth, s.gfId), "positive pair: a real line mints").resolves.toMatchObject({ minted: true });
  }, 300_000);

  // The other mint doors (the guard lives in `linkableStatus`, which every door reads): the print path and the phone/Match Day code door.
  it("the print door leaves a void line out of the batch (never refuses the batch, never mints for it) and still mints for a real line beside it", async () => {
    const s = await voidResetScene();
    const linksOn = async (id: string) => (await sql<{ n: number }[]>`select count(*)::int as n from device_links where fixture_id = ${id}`)[0]!.n;
    const before = await linksOn(s.resetId);
    const out = await ensureDeviceLinks(s.auth, s.competitionId, [s.resetId, s.gfId]);
    expect([...out.keys()], "only the real line is in the map: the void line is left out like a finished one").toEqual([s.gfId]);
    expect(await linksOn(s.resetId), "nothing was written for the void line").toBe(before);
    expect(out.get(s.gfId)!.secret, "positive pair: the real line got its link").toBeTruthy();
  }, 300_000);

  it("the capture-phone / Match Day code door refuses a void line by name and writes nothing; a real line gets its link", async () => {
    const s = await voidResetScene();
    const linksOn = async (id: string) => (await sql<{ n: number }[]>`select count(*)::int as n from device_links where fixture_id = ${id}`)[0]!.n;
    const before = await linksOn(s.resetId);
    const issuer = s.auth.userId!;
    await expect(withTenant(s.orgId, (tx) => provideSealedLink(tx, s.resetId, issuer))).rejects.toMatchObject({ status: 422, code: "VOID_LINE_NOT_A_MATCH" });
    expect(await linksOn(s.resetId), "a refused provide writes nothing").toBe(before);
    const real = await withTenant(s.orgId, (tx) => provideSealedLink(tx, s.gfId, issuer));
    expect(real.kind, "positive pair: a real line gets a link").toBe("link");
  }, 300_000);
});
