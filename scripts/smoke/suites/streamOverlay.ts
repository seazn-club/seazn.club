import postgres from "postgres";
import { readFileSync } from "node:fs";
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
import { designRootFromSource, otherRootMarkups } from "../design-roots.ts";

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
  // A PAUSED clock at 1:30 of the first quarter (groups 1-2 G4b): the clock-and-goal design draws its clock cell and its timers only
  // from a clock reading — a started match with no clock event draws neither — and a paused one reads the same on every render.
  await send("hockey.clock", { running: false, at: { period: "Q1", elapsed: 90 } });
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

/** The design the sport's page draws, read through the declaration (`designs/index.ts`'s `DESIGN_BY_SPORT` row; `design-roots.ts`). */
function designRootOf(sportKey: string): { constant: string; markup: string } {
  const src = readFileSync(new URL("../../../apps/web/src/components/overlay/designs/index.ts", import.meta.url), "utf8");
  return designRootFromSource(src, sportKey);
}

/** A started fixture of `sport` in an org of its own (the sport's own design is what the page draws; the HTTP checks read no ledger). The
 *  entrants are teams unless the sport is played by individuals (tennis, badminton, table tennis: `kind`). Seed events are sent best-effort:
 *  a refusal leaves the fixture not started, which draws the same design. */
async function seedDesignFixture(sport: { key: string; variant: string; kind?: "team" | "individual" }): Promise<string> {
  const owner = newSession();
  await signIn(owner, `delivered+overlay_${sport.key}_${tag}@resend.dev`);
  const comp = v1data<{ id: string }>(
    await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Overlay ${sport.key} ${tag}`, visibility: "public" }),
  );
  const fx = await timedFixture(owner, comp.id, {
    name: `Overlay ${sport.key}`,
    sport_key: sport.key,
    variant_key: sport.variant,
    entrants: [
      { kind: sport.kind ?? "team", display_name: `Design Home ${tag}`, seed: 1 },
      { kind: sport.kind ?? "team", display_name: `Design Away ${tag}`, seed: 2 },
    ],
  });
  const led = ledger(owner, fx.fixtureId);
  // Cricket's toss must precede its start (the engine's own rule); football starts at once.
  if (sport.key === "cricket") await led.send("cricket.toss", { wonBy: fx.entrantIds[0], elected: "bat" });
  await led.send("core.start", {});
  return fx.fixtureId;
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
  // fetched plain. Groups 1-2 G4b: hockey draws the clock-and-goal design, which has no card-chip footer (so no footer cap to
  // bite) and no live dot (the clock cell carries liveness). What it draws from the seed's three suspensions is its TIMER STACK:
  // one pill per suspension still running, from the paused clock's reading — so the proof that the cards reach the picture is one
  // `ovl-timer` per seeded card, beside the clock cell and both sides' rows.
  const SEEDED_CARDS = 3; // the three `hockey.suspension.start` events `seedOverlayOrg` records (recent[] below counts them)
  const plain = await html(anon, `/overlay/fixtures/${entitled.fixtureId}`);
  check(
    `overlay smoke: with no override the plan's own grant (V426) answers 200 (got ${plain.status})`,
    plain.status === 200,
  );
  const timers = plain.body.split('data-testid="ovl-timer"').length - 1;
  check(
    `overlay smoke: the design draws both sides, the clock cell and one timer per seeded suspension (${timers} timers for ${SEEDED_CARDS} cards)`,
    plain.body.includes('data-testid="ovl-side-home"') &&
      plain.body.includes('data-testid="ovl-side-away"') &&
      plain.body.includes('data-testid="ovl-clock"') &&
      timers === SEEDED_CARDS,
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
  // reaches the server-rendered DOM — `data-design` on the root AND on the design's own wrapper, and the design's bug.
  // Anchored on `="` (AGENTS.md: React serialises an omitted prop as "$undefined", so a bare attribute probe passes in
  // both states).
  // G4b: the clock-and-goal design carries no `data-design` of its own (the core's root does), so the design is read as the root
  // its DECLARED row draws (`designRootOf`, the same table the football and cricket rows below read) plus its bug.
  const hockeyRoot = designRootOf("hockey").markup;
  const drawsTheDesign = (body: string): boolean =>
    body.includes('data-testid="ovl-root"') && body.includes('data-design="default"') && body.includes(hockeyRoot) && body.includes('data-testid="cg-bug"');
  check(
    "overlay smoke: the page draws the sport's one design server-side (data-design on the core's root, the design's declared root, its bug)",
    plain.status === 200 && drawsTheDesign(plain.body),
  );

  // The design's own copy, in the dictionaries' words: the period beside the clock reading (`overlay.period.Q`, quarter 1) — read
  // from the dictionaries, never retyped, so a reworded key moves this check with it.
  const periodWord = (locale: string): string => {
    const dict = JSON.parse(readFileSync(new URL(`../../../apps/web/src/dictionaries/${locale}/public.json`, import.meta.url), "utf8")) as Record<string, string>;
    const template = dict["overlay.period.Q"];
    if (template === undefined) throw new Error(`smoke: ${locale} public.json has no overlay.period.Q`);
    return template.replace("{n}", "1");
  };
  const fr = await html(anon, `/overlay/fixtures/${entitled.fixtureId}?lang=fr`);
  check(
    "overlay smoke: ?lang= reaches the design's own copy",
    fr.status === 200 && periodWord("fr") !== periodWord("en") && fr.body.includes(`>${periodWord("fr")}<`) && plain.body.includes(`>${periodWord("en")}<`),
  );

  // Per-sport overlay T9 Step 3: a page of each sport that has left the legacy bug, over HTTP — 200, `data-design="default"` on the root, and
  // the design root the sport's DECLARED row draws (cricket its own; football and ice hockey the clock-and-goal design since G4b; tennis,
  // badminton, table tennis and volleyball the set design since groups 1-2 G5b; carrom, generic and chess the "other" design since group 3 H6, H7 and H8). Ten sports whose
  // DECLARED rows (constants) must all differ today, or the loop would pass on one design drawn twice; the four set sports share one root markup,
  // so the row, not the markup, is what tells them apart. The negative half stays non-vacuous without a legacy witness: every design's root is
  // absent from every other design's page. (Group 3's H6, H7 and H8 switched carrom, generic and chess off the legacy bug.)
  const drawn = new Set<string>();
  for (const sport of [
    { key: "cricket", variant: "t20" },
    { key: "football", variant: "11-a-side" },
    { key: "icehockey", variant: "iihf" },
    { key: "carrom", variant: "icf", kind: "individual" as const },
    { key: "generic", variant: "score" },
    { key: "boardgame", variant: "classical", kind: "individual" as const },
    { key: "volleyball", variant: "indoor" },
    { key: "tennis", variant: "tour", kind: "individual" as const },
    { key: "badminton", variant: "bwf", kind: "individual" as const },
    { key: "tabletennis", variant: "bo5", kind: "individual" as const },
  ]) {
    const fixtureId = await seedDesignFixture(sport);
    const page = await html(anon, `/overlay/fixtures/${fixtureId}`);
    const want = designRootOf(sport.key);
    drawn.add(want.constant);
    check(`overlay smoke (${sport.key}): the page answers 200 (got ${page.status})`, page.status === 200);
    check(
      `overlay smoke (${sport.key}): the root says data-design="default" (the id both shipped designs carry)`,
      page.body.includes('data-testid="ovl-root"') && page.body.includes('data-design="default"'),
    );
    check(
      `overlay smoke (${sport.key}): the page draws ${want.constant}'s root (${want.markup}), read off its DESIGN_BY_SPORT row`,
      page.body.includes(want.markup),
    );
    // The negative half: the OTHER designs' roots are absent, so a page drawing the wrong one (or both) cannot pass. Compared by MARKUP:
    // football, hockey and ice hockey share one root string, so a by-constant filter kept the page's own root in this set.
    const others = otherRootMarkups(want.markup);
    check(
      `overlay smoke (${sport.key}): none of the other designs' roots is drawn (${others.map((o) => o.names.join("/")).join(", ")})`,
      others.length > 0 && others.every((o) => !page.body.includes(o.markup)),
    );
  }
  check(
    `overlay smoke: cricket, football, ice hockey, carrom, generic, chess, volleyball, tennis, badminton and table tennis resolve to ten different design rows today (${[...drawn].join(", ")})`,
    drawn.size === 10,
  );
}
