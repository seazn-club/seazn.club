import postgres from "postgres";
// The overlay's sport palette, from the module `overlay-tokens.ts` re-exports
// it out of (`paletteFor = resolveSportPalette`). Imported by relative path for
// the same reason `@seazn/engine` is imported at all and `@/…` is not: this
// file's only import in `sport-theme.ts` is a type-only `CSSProperties`, so it
// loads under `node --experimental-strip-types`. Proven before relying on it.
import {
  SPORT_TOKENS,
  resolveSportPalette,
  sportCustomProperty,
} from "../../../apps/web/src/components/v2/scorepad/v3/sport-theme.ts";
// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { newSession, call, check, signIn, tag, ledger, timedFixture, html, v1, v1data } from "../harness.ts";

/** Override a BOOLEAN entitlement for one org, directly. Same SQL-flip convention
 *  as `setStaff`/`setConnect` above, and the same one `e2e/helpers.ts`'s
 *  `setBoolEntitlementOverrideSql` uses — `org_entitlement_overrides` carries
 *  both a `bool_value` and an `int_value`, and `hasFeature` reads the boolean.
 *
 *  There is no HTTP route for this that a non-staff owner can reach. Since
 *  V426 (Task 14b) every plan grants `streaming.overlay` — V402 had written it
 *  `false` on every plan, a dark rollout — so an override-false row is the only
 *  way left to switch the overlay route off. */
async function setBoolEntitlement(orgId: string, featureKey: string, value: boolean): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required to write an entitlement override in smoke");
  const isLocal = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  const sql = postgres(url, {
    connection: { search_path: process.env.DB_SCHEMA ?? "seazn_club" },
    ssl: process.env.DATABASE_SSL === "disable" ? false : isLocal ? false : "require",
    prepare: !url.includes(":6543"),
    max: 1,
  });
  try {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${orgId}, ${featureKey}, ${value}, 'smoke: stream overlay W1')
      on conflict (org_id, feature_key) do update set bool_value = ${value}`;
  } finally {
    await sql.end();
  }
}

/** A LIVE hockey fixture with one card of every class, in an org of its own.
 *  Returns what the overlay route needs to be fetched. */
async function seedOverlayOrg(label: string, cards: boolean): Promise<{
  orgId: string;
  fixtureId: string;
}> {
  const owner = newSession();
  await signIn(owner, `delivered+overlay_${label}_${tag}@resend.dev`);
  const comp = v1data<{ id: string }>(
    await v1(owner, "/api/v1/competitions", "POST", {
      ends_on: "2030-12-31",
      name: `Overlay ${label} ${tag}`,
      visibility: "public",
    }),
  );
  const fx = await timedFixture(owner, comp.id, {
    name: `Overlay ${label}`,
    // HOCKEY, and it has to be. Only `hockey` and `icehockey` run on the
    // period kernel, and only the period kernel populates
    // `summary().detail.discipline` — football's `summary()` has no such key,
    // so a football fixture renders NO card chip however many cards its ledger
    // holds. Hockey is also the only sport whose three classes reach all three
    // chip tones at once (green → advisory, yellow → caution, red → dismissal).
    sport_key: "hockey",
    variant_key: "fih-outdoor",
    entrants: [
      { kind: "team", display_name: `Overlay Home ${tag}`, seed: 1 },
      { kind: "team", display_name: `Overlay Away ${tag}`, seed: 2 },
    ],
  });
  const led = ledger(owner, fx.fixtureId);
  const refused: string[] = [];
  const send = async (type: string, payload: unknown) => {
    const res = await led.send(type, payload);
    if (res.status !== 201) refused.push(`${type} -> ${res.status}`);
  };
  await send("core.start", {});
  if (cards) {
    // `person` is OPTIONAL on the suspension payload (period/kernel.ts), so no
    // roster is needed: the chip is painted off `classKey` alone.
    for (const cls of ["green", "yellow", "red"]) {
      await send("hockey.suspension.start", { by: fx.entrantIds[1], class: cls });
    }
  }
  check(`overlay smoke (${label}): every seed event was accepted${refused.length ? ` (${refused.join("; ")})` : ""}`, refused.length === 0);
  const orgs = (await call(owner, "/api/orgs")) as { id: string }[];
  return { orgId: orgs[0].id, fixtureId: fx.fixtureId };
}

/**
 * The overlay route over real HTTP (stream overlay W1, Task 8) — the smoke
 * `overlay-tokens.ts` was owed since T1: the module has no HTTP surface of its
 * own, so its palette could only ever be proven where it is painted.
 *
 * TWO ORGS, identical in every way except the entitlement, so the gate is a
 * differential rather than a claim: A rides its PLAN (V426 grants
 * `streaming.overlay` on every plan) and must answer 200 with the scorebug's
 * markup; B carries an override-false row and must be indistinguishable from a
 * missing fixture. B's row is written before ANY fetch and never changes — the
 * resolver caches for 300 s (`ENT_TTL_SECONDS`, lib/entitlements.ts), so a
 * "switch off and re-check" on one org would assert against a stale answer.
 */
export async function streamOverlaySuite(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    console.log("SKIP  stream overlay suite (DATABASE_URL not set — the override-false negative needs SQL)");
    return;
  }
  const entitled = await seedOverlayOrg("entitled", true);
  const denied = await seedOverlayOrg("denied", true);
  // Switched off BEFORE the first fetch: `resolve()` is cache-aside with a
  // 300 s TTL, and a 200 fetched first would still be cached when the override
  // landed. `entitled` gets NO row: its 200 below is its plan's V426 grant.
  await setBoolEntitlement(denied.orgId, "streaming.overlay", false);

  const anon = newSession();
  const shut = await html(anon, `/overlay/fixtures/${denied.fixtureId}`);
  check(
    `overlay smoke: an override switches overlay off → 404, not a broken overlay (got ${shut.status})`,
    shut.status === 404,
  );

  // Per-sport overlay T1: the page reads no `?style=`/`?template=` — every sport draws its ONE design — so the page is
  // fetched plain. The bar (which drew one chip per card) is gone; the design's corner bug caps its footer at the two
  // most recent entries (§4, "a corner bug is not a log"), so on the seed's three cards the cap must BITE.
  const SEEDED_CARDS = 3; // the three `hockey.suspension.start` events `seedOverlayOrg` records (recent[] below counts them)
  const BUG_FOOTER_CAP = 2; // spec 2026-10-15 §4 rule 1: a corner footer carries at most TWO entries
  const plain = await html(anon, `/overlay/fixtures/${entitled.fixtureId}`);
  check(
    `overlay smoke: with no override the plan's own grant (V426) answers 200 (got ${plain.status})`,
    plain.status === 200,
  );
  const chips = plain.body.split('data-testid="ovl-chip"').length - 1;
  check(
    `overlay smoke: the bug renders the live dot, and its footer cap bites on the seeded cards (${chips} chips for ${SEEDED_CARDS} cards, cap ${BUG_FOOTER_CAP})`,
    plain.body.includes('data-testid="ovl-live-dot"') && chips === Math.min(BUG_FOOTER_CAP, SEEDED_CARDS) && chips < SEEDED_CARDS,
  );
  check(
    "overlay smoke: the segment renders no consent banner (OBS composites whatever is painted)",
    !plain.body.includes('data-testid="cookie-consent"'),
  );

  // `overlay-tokens.ts`'s own palette, reaching the wire. `resolveSportPalette`
  // IS `paletteFor` (that module exports it under the alias) — imported here
  // rather than retyped, so a palette revision moves this check with it.
  // `overlay-tokens.ts` itself cannot be imported by this script: it resolves
  // `@/…` aliases, which do not load under `node --experimental-strip-types`
  // (see this file's header on `@seazn/engine`). `sport-theme.ts`'s only import
  // is a type-only `CSSProperties`, so it does.
  const palette = resolveSportPalette("hockey");
  const missing = SPORT_TOKENS.filter(
    (token) => !plain.body.includes(`${sportCustomProperty(token)}:${palette[token]}`),
  );
  check(
    `overlay smoke: all seven --sport-* tokens reach the canvas for hockey${missing.length ? ` (missing: ${missing.join(", ")})` : ""}`,
    missing.length === 0,
  );

  // --- W2 Task 1: the overlay endpoint's `recent` window, over real HTTP.
  //
  // The ONLY place this can be proven. `recent` is built in `server/overlay/`
  // from the fold's own void-resolved stream, projected per event type and
  // consent-resolved — four seams no unit test drives end to end, and the seeded
  // ledger above is exactly the shape it must survive: one `core.start` that
  // must NOT appear, three `hockey.suspension.start` that must, each carrying
  // its own class and the side it was recorded against.
  const overlayJson = await v1(anon, `/api/v1/public/fixtures/${entitled.fixtureId}/overlay`);
  const recent = v1data<{ recent?: { type: string; seq: number; payload: { side?: number; class?: string } }[] }>(
    overlayJson,
  ).recent;
  check(
    `overlay smoke: the overlay payload always carries a recent[] array (got ${typeof recent})`,
    Array.isArray(recent),
  );
  const suspensions = (recent ?? []).filter((e) => e.type === "hockey.suspension.start");
  check(
    `overlay smoke: recent[] carries the engine's OWN event types, kernel events excluded (${
      (recent ?? []).map((e) => e.type).join(", ") || "empty"
    })`,
    suspensions.length === 3 && !(recent ?? []).some((e) => e.type.startsWith("core.")),
  );
  check(
    "overlay smoke: recent[] is oldest-first and its seqs ascend",
    (recent ?? []).every((e, i, all) => i === 0 || all[i - 1].seq < e.seq),
  );
  check(
    `overlay smoke: each suspension projects its own class and the side it was recorded against (${
      suspensions.map((e) => `${e.payload.class}/${e.payload.side}`).join(" ")
    })`,
    suspensions.map((e) => e.payload.class).join(",") === "green,yellow,red" &&
      suspensions.every((e) => e.payload.side === 1),
  );
  // Per-sport overlay T1 (it replaced R2007 decision 2's `?template=`-picks / `?style=`-alias rows): the resolved DESIGN
  // reaches the server-rendered DOM — `data-design` on the root AND on the design's own wrapper, and the design's bug —
  // and every query an OBS source written before T1 still carries, a retired `bar` included, draws exactly that.
  // Hockey opened on `bug` before T1 too, so `?template=bar` / `?style=bar` are the discriminating rows: the pre-T1 route
  // drew `.ovl-bar` for them. Anchored on `="` (AGENTS.md: React serialises an omitted prop as "$undefined", so a bare
  // attribute probe passes in both states).
  const drawsTheDesign = (body: string): boolean =>
    body.split('data-design="default"').length - 1 >= 2 && body.includes('class="ovl-bug"');
  check(
    "overlay smoke: the page draws the sport's one design server-side (data-design on the root and its wrapper, the bug)",
    plain.status === 200 && drawsTheDesign(plain.body),
  );
  const legacyQueries = ["?template=bar", "?style=bar", "?template=bug&style=bar", "?style=bug", "?style=nonsense"];
  const changedSomething: string[] = [];
  let queriesChecked = 0;
  for (const query of legacyQueries) {
    const res = await html(anon, `/overlay/fixtures/${entitled.fixtureId}${query}`);
    queriesChecked++;
    if (res.status !== 200 || !drawsTheDesign(res.body)) changedSomething.push(`${query} → ${res.status}`);
  }
  check(
    `overlay smoke: ?template= / ?style= change nothing — ${queriesChecked} pre-T1 queries, a retired bar included, each 200 and the same design${changedSomething.length ? ` (changed: ${changedSomething.join(", ")})` : ""}`,
    queriesChecked === legacyQueries.length && queriesChecked > 0 && changedSomething.length === 0,
  );

  const fr = await html(anon, `/overlay/fixtures/${entitled.fixtureId}?lang=fr`);
  check(
    "overlay smoke: ?lang= reaches the design's own copy",
    fr.status === 200 && fr.body.includes("En direct") && plain.body.includes(">Live<"),
  );
}
