// The scoring QR is shown ONLY on `/tv/{code}` and a court screen (hall TV Task 4 Step 1b, spec §5.4 and the anti-goal "the scoring QR
// leaks onto the stream scene or the public kiosk"; re-cut in hall TV slideshow Task 8, when the channel replaced the slideshow).
// Its doors are the TV court screen (`components/tv/core/tv-screen`), the minting module (`server/tv/scoring-qr`) and the two files that
// module stands on or hands its answer through: the mint itself (`server/usecases/device-links`, `provideTvScoringLink`) and the view
// endpoint (`server/tv/view-endpoint`, which puts the scoring path on a court screen's poll). Three rules:
//
//   1. OVERLAY surfaces (`components/overlay/**`, `app/overlay/**`, `server/overlay/**`) keep the full ban: nothing of the TV tree
//      and never the mint (nor the device-link usecase or the view endpoint). A stream scene draws no board of the TV's.
//   2. BOARD surfaces (the public kiosk route group, the signed-in slideshow routes, the shared kiosk chrome, the slideshow's server
//      files and the kiosk phone card) draw the CHANNEL, so they may import `components/tv/channel/**` and two leaves of the core
//      (`tv-face`, `tv-labels`) and nothing else of the TV tree, and never the mint, the device-link usecase or the view endpoint.
//      A DIRECT-import sweep, type imports included (a type is a coupling).
//   3. The channel itself reaches no door, however far down: the transitive VALUE imports of `components/tv/channel/**` and
//      `server/tv/channel/**` hold none of `server/tv/scoring-qr`, `server/tv/view-endpoint` nor `components/tv/core/tv-screen`, and
//      no file of that closure names the mint's function (`provideTvScoringLink`) but its own module. The module
//      `server/usecases/device-links` IS in the closure (the link store, `server/tv/links.ts`, revokes through it), so it is held at ONE
//      HOP instead: the channel's own files (and every board surface above) import it, the view endpoint and the wrapper nowhere,
//      type imports included. Rule 2 cannot see past one hop;
//      this is the part that can. Type imports are erased at build and are not followed, which is also why a channel file may name a
//      TV type. The files walked are printed, and none walked is a failure.
//
// What the channel DOES reach is the court boards (`components/tv/designs`), which hold the QR's drawing component
// (`designs/shared/scoring-qr.tsx`): the boards draw a QR only when handed a scoring link, and the channel never hands one. That is
// proved by drawing, not by imports, in the "every scene, no tv-qr" sweeps of Tasks 4 to 6:
//   - `channel/__tests__/live-scene.test.tsx`: "every sport draws its own board from a live match, with no scoring QR and no sponsor strip"
//   - `channel/__tests__/scenes.test.tsx`: "no empty score cell and no QR, in every sport"
//   - `channel/__tests__/channel-screen.test.tsx`: "draws every turn of a full channel with no QR, no scoring path and no sponsor strip of its own"
// each with its positive pair (the same boards DO draw a QR when handed a link). Import scans and drawing sweeps are two halves.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourcesUnder, specifiersOf } from "./_specifiers";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const TV_COMPONENTS = join(SRC, "components/tv");
const CHANNEL = join(TV_COMPONENTS, "channel");
const SCORING_QR = join(SRC, "server/tv/scoring-qr");
/** The mint the wrapper above stands on (`provideTvScoringLink`) and the endpoint that puts the minted path on a court screen's poll:
 *  a surface that reached either would not need the wrapper at all. */
const DEVICE_LINKS = join(SRC, "server/usecases/device-links");
const VIEW_ENDPOINT = join(SRC, "server/tv/view-endpoint");
const MINT_DOORS: readonly [string, string][] = [
  ["the scoring-QR minting module", SCORING_QR],
  ["the device-link usecase (the scoring link's mint)", DEVICE_LINKS],
  ["the TV view endpoint (it hands the scoring path)", VIEW_ENDPOINT],
];
/** Why `to` is one of the mint's doors, or null. */
const mintRefusal = (to: string): string | null => MINT_DOORS.find(([, door]) => within(to, door))?.[0] ?? null;
const TV_SCREEN = join(TV_COMPONENTS, "core/tv-screen");
/** The two leaves of the TV core a board surface may name besides the channel. */
const CORE_LEAVES = [join(TV_COMPONENTS, "core/tv-face"), join(TV_COMPONENTS, "core/tv-labels")];

/** Rule 1: the surfaces that may reach nothing of the TV. */
const OVERLAY: readonly [string, string][] = [
  ["overlay scenes", join(SRC, "components/overlay")],
  ["overlay routes", join(SRC, "app/overlay")],
  ["overlay server", join(SRC, "server/overlay")],
];
/** Rule 2: the surfaces that draw the channel. */
const BOARDS: readonly [string, string][] = [
  ["public kiosk routes", join(SRC, "app/(public)/live/(kiosk)")],
  ["slideshow routes", join(SRC, "app/slideshow")],
  // The kiosk chrome the channel shares with the TV: guarded too, or it would be the transitive way a board could reach the TV.
  ["shared kiosk chrome", join(SRC, "components/kiosk")],
];
/** Single files of the same surfaces: the slideshow's score cells, its server words and builders, and the kiosk phone card live in shared folders. */
const BOARD_FILES: readonly RegExp[] = [/components\/v2\/slideshow[^/]*\.tsx?$/, /components\/public-site\/kiosk-[^/]*\.tsx?$/, /server\/slideshow-[^/]*\.ts$/];

/** Where a specifier points, as an absolute path without extension, or null for a package. `@/` is `src/`. */
function resolved(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith("@/")) return join(SRC, specifier.slice(2));
  if (specifier.startsWith(".")) return resolve(dirname(fromFile), specifier);
  return null;
}
function within(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`);
}

/** Rule 1: why `specifier` (named by `fromFile`) is a way to the TV tree or the mint, or null. */
function overlayRefusal(fromFile: string, specifier: string): string | null {
  const to = resolved(fromFile, specifier);
  if (to === null) return null;
  if (within(to, TV_COMPONENTS)) return "the TV components";
  return mintRefusal(to);
}
/** Rule 3's one-hop half: why a channel file may not import `specifier` (a door of the mint, whatever its kind of import), or null. */
function channelRefusal(fromFile: string, specifier: string): string | null {
  const to = resolved(fromFile, specifier);
  return to === null ? null : mintRefusal(to);
}
/** Rule 2: why a board surface may not import `specifier`, or null. The channel and two core leaves are allowed; the rest of the TV tree is not. */
function boardRefusal(fromFile: string, specifier: string): string | null {
  const to = resolved(fromFile, specifier);
  if (to === null) return null;
  const mint = mintRefusal(to);
  if (mint !== null) return mint;
  if (within(to, TV_COMPONENTS) && !within(to, CHANNEL) && !CORE_LEAVES.includes(to)) return "the TV tree beyond the channel and its two core leaves";
  return null;
}

function surfaceSources(dirs: readonly (readonly [string, string])[], files: readonly RegExp[]): { path: string; src: string }[] {
  const folders = dirs.flatMap(([, dir]) => sourcesUnder(dir));
  const singles = files.length === 0 ? [] : ["components/v2", "components/public-site", "server"].flatMap((d) => sourcesUnder(join(SRC, d)).filter((s) => files.some((re) => re.test(s.path))));
  return [...folders, ...singles];
}

// ---- rule 3's walker ---------------------------------------------------------------------------------------------------------------------

/** What a walk reads: a source by its exact path, or null. A test hands a fake tree; the real walk hands the disk. */
type Read = (path: string) => string | null;
const diskRead: Read = (path) => (existsSync(path) && statSync(path).isFile() ? readFileSync(path, "utf8") : null);

/** The file a module path (no extension) names: `x.ts`, `x.tsx`, or the folder's `index`. Assets and JSON are not modules of the walk. */
function fileOf(read: Read, base: string): string | null {
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) if (read(candidate) !== null) return candidate;
  return /\.tsx?$/.test(base) && read(base) !== null ? base : null;
}

/** Every file reachable from `roots` through VALUE imports (static, bare, dynamic and re-exports), the roots included. Type-only
 *  statements are erased at build and are not followed. A specifier that is a package, an asset or unresolvable ends its branch. */
function valueClosure(roots: readonly string[], read: Read): Set<string> {
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    const src = read(file);
    if (src === null) continue;
    seen.add(file);
    for (const s of specifiersOf(file, src)) {
      if (s.typeOnly) continue;
      const base = resolved(file, s.from);
      const next = base === null ? null : fileOf(read, base);
      if (next !== null && !seen.has(next)) queue.push(next);
    }
  }
  return seen;
}
/** A source with its comments taken out: a mention in prose is not a call. */
const codeOf = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const callsTheMint = (file: string): boolean => /\bprovideTvScoringLink\b/.test(codeOf(diskRead(file) ?? ""));
const rootsOf = (...dirs: string[]): string[] => dirs.flatMap((d) => sourcesUnder(join(SRC, d)).map((s) => s.path));
const rel = (path: string): string => path.slice(SRC.length + 1);
/** A walked file as the module path a specifier would name (no extension), so it compares with the doors. */
const modulePath = (file: string): string => file.replace(/\.tsx?$/, "").replace(/\/index$/, "");

describe("the scoring QR stays on /tv/{code}", () => {
  it("PREMISE: rule 1 refuses the TV tree and the mint, by alias and by relative climb, and passes their neighbours", () => {
    const from = join(SRC, "components/overlay/core/overlay-core.tsx");
    const refused = ["@/components/tv/designs", "@/components/tv/core/tv-stage", "@/components/tv/channel/channel-screen", "../../tv/core/tv-stage", "../../../components/tv", "@/server/tv/scoring-qr", "../../../server/tv/scoring-qr", "@/server/usecases/device-links", "../../../server/usecases/device-links", "@/server/tv/view-endpoint"];
    const allowed = [
      "react",
      "@/server/tv/court-view",
      "@/server/tv/links",
      "@/server/usecases/device-links-panel", // a name that merely begins with "device-links"
      "@/server/tv/view-endpoints-note", // and one that merely begins with "view-endpoint"
      "@/components/overlay/designs",
      "@/components/v2/tv-links-panel", // a name that merely begins with "tv"
      "../designs/types",
      "@/lib/seazn-qr",
    ];
    for (const s of refused) expect(overlayRefusal(from, s), s).not.toBeNull();
    for (const s of allowed) expect(overlayRefusal(from, s), s).toBeNull();
    // A statement in any shape is seen: a value import, a type import, a re-export, a bare import and a dynamic import.
    const shapes = specifiersOf(
      "probe.ts",
      [`import { a } from "@/components/tv/x";`, `import type { B } from "@/components/tv/y";`, `export * from "@/server/tv/scoring-qr";`, `import "@/components/tv/z";`, `const q = await import("@/components/tv/w");`].join("\n"),
    );
    expect(shapes.length).toBe(5);
  });

  it("PREMISE: rule 2 lets a board import the channel and the two core leaves and nothing else of the TV tree, never the mint", () => {
    const from = join(SRC, "app/slideshow/competitions/[id]/page.tsx");
    const allowed = [
      "@/components/tv/channel/channel-screen",
      "@/components/tv/channel/channel-clock",
      "@/components/tv/channel/types",
      "@/components/tv/core/tv-face",
      "@/components/tv/core/tv-labels",
      "../../../../components/tv/channel/channel-screen",
      "@/server/tv/channel/view", // the channel's server read is the TV tree's own server folder, not the mint
      "@/server/tv/court-view",
      "@/server/usecases/device-links-panel", // a name that merely begins with "device-links"
      "@/lib/seazn-qr",
      "react",
    ];
    const refused = [
      "@/components/tv/core/tv-screen",
      "@/components/tv/core/tv-stage",
      "@/components/tv/core/wall-screen",
      "@/components/tv/designs",
      "@/components/tv/designs/shared/scoring-qr",
      "@/components/tv/channelish/x", // a name that merely begins with "channel"
      "@/components/tv/core/tv-face-extra", // and one that merely begins with a leaf's
      "../../../../components/tv/core/tv-screen",
      "@/server/tv/scoring-qr",
      "../../../../server/tv/scoring-qr",
      "@/server/usecases/device-links", // the mint the wrapper stands on
      "../../../../server/usecases/device-links",
      "@/server/tv/view-endpoint", // the endpoint that hands the scoring path
    ];
    for (const s of allowed) expect(boardRefusal(from, s), s).toBeNull();
    for (const s of refused) expect(boardRefusal(from, s), s).not.toBeNull();
  });

  it("rule 1: no overlay source imports the TV tree or the scoring-QR module (files and specifiers counted, 0 means fail)", () => {
    const sources = surfaceSources(OVERLAY, []);
    let specifiers = 0;
    const breaches: string[] = [];
    for (const { path, src } of sources) {
      for (const s of specifiersOf(path, src)) {
        specifiers++;
        const why = overlayRefusal(path, s.from);
        if (why !== null) breaches.push(`${rel(path)}: "${s.from}" reaches ${why}`);
      }
    }
    const perSurface = OVERLAY.map(([label, dir]) => [label, sources.filter((s) => within(s.path, dir)).length] as const);
    console.log(`scoring-qr isolation, rule 1: ${sources.length} files, ${specifiers} specifiers checked; ${perSurface.map(([k, v]) => `${k}=${v}`).join(", ")}`);
    expect(sources.length, "anti-vacuity: no overlay source read").toBeGreaterThan(0);
    expect(specifiers, "anti-vacuity: no specifier parsed").toBeGreaterThan(0);
    // Every overlay surface was actually read: a renamed folder would otherwise read as clean.
    for (const [label, n] of perSurface) expect(n, `anti-vacuity: ${label} read ${n} files`).toBeGreaterThan(0);
    expect(breaches).toEqual([]);
  });

  it("rule 2: no board surface imports the TV tree beyond the channel and two core leaves, or the scoring-QR module (files and specifiers counted, 0 means fail)", () => {
    const sources = surfaceSources(BOARDS, BOARD_FILES);
    let specifiers = 0;
    let reachingTheChannel = 0;
    const breaches: string[] = [];
    for (const { path, src } of sources) {
      for (const s of specifiersOf(path, src)) {
        specifiers++;
        const why = boardRefusal(path, s.from);
        if (why !== null) breaches.push(`${rel(path)}: "${s.from}" reaches ${why}`);
        const to = resolved(path, s.from);
        if (to !== null && within(to, CHANNEL)) reachingTheChannel++;
      }
    }
    const perSurface = BOARDS.map(([label, dir]) => [label, sources.filter((s) => within(s.path, dir)).length] as const);
    console.log(`scoring-qr isolation, rule 2: ${sources.length} files, ${specifiers} specifiers checked, ${reachingTheChannel} of them the channel; ${perSurface.map(([k, v]) => `${k}=${v}`).join(", ")}`);
    expect(sources.length, "anti-vacuity: no board source read").toBeGreaterThan(0);
    expect(specifiers, "anti-vacuity: no specifier parsed").toBeGreaterThan(0);
    for (const [label, n] of perSurface) expect(n, `anti-vacuity: ${label} read ${n} files`).toBeGreaterThan(0);
    expect(sources.some((s) => /components\/v2\/slideshow-score\.tsx$/.test(s.path)), "the slideshow's score cells were read").toBe(true);
    expect(sources.some((s) => /components\/public-site\/kiosk-[^/]*\.tsx?$/.test(s.path)), "a kiosk component was read").toBe(true);
    expect(sources.some((s) => /server\/slideshow-labels\.ts$/.test(s.path)), "the slideshow's words were read").toBe(true);
    expect(sources.some((s) => /app\/slideshow\/competitions\/\[id\]\/page\.tsx$/.test(s.path)), "the signed-in competition screen was read").toBe(true);
    expect(sources.some((s) => /\(kiosk\)\/\[orgSlug\]\/\[competitionSlug\]\/present\/page\.tsx$/.test(s.path)), "the public Present screen was read").toBe(true);
    // The boards DO reach the channel: a sweep of a surface that imports nothing would pass for the wrong reason.
    expect(reachingTheChannel, "anti-vacuity: the pages import the channel").toBeGreaterThanOrEqual(4);
    expect(breaches).toEqual([]);
  });

  it("PREMISE: the walker follows value imports of every shape through files and folders, and not type imports", () => {
    const tree: Record<string, string> = {
      [join(SRC, "a.ts")]: [`import { b } from "./b";`, `import type { C } from "./c";`, `import { type D } from "./d";`, `export * from "./e";`, `import "./f";`, `const g = await import("./g");`, `import x from "react";`, `import "./style.css";`, `import { h } from "@/lib/h";`].join("\n"),
      [join(SRC, "b.tsx")]: `export const b = 1;`,
      [join(SRC, "c.ts")]: `export const c = 1;`,
      [join(SRC, "d.ts")]: `export const d = 1;`,
      [join(SRC, "e.ts")]: `export const e = 1;`,
      [join(SRC, "f.ts")]: `export const f = 1;`,
      [join(SRC, "g.ts")]: `export const g = 1;`,
      [join(SRC, "lib/h/index.ts")]: `import { i } from "../i";`,
      [join(SRC, "lib/i.ts")]: `export const i = 1;`,
      [join(SRC, "lib/never.ts")]: `export const n = 1;`,
    };
    const closure = valueClosure([join(SRC, "a.ts")], (p) => tree[p] ?? null);
    expect([...closure].map(rel).sort(), "a, its value imports, a folder's index and what that reaches; no type-only import; no asset").toEqual(
      ["a.ts", "b.tsx", "e.ts", "f.ts", "g.ts", "lib/h/index.ts", "lib/i.ts"].sort(),
    );
    // A cycle ends; a missing root is no file at all.
    const cycle: Record<string, string> = { [join(SRC, "x.ts")]: `import "./y";`, [join(SRC, "y.ts")]: `import "./x";` };
    expect(valueClosure([join(SRC, "x.ts")], (p) => cycle[p] ?? null).size).toBe(2);
    expect(valueClosure([join(SRC, "absent.ts")], () => null).size).toBe(0);
  });

  it("rule 3: the channel's transitive value imports reach neither the minting module nor the TV court screen (files walked counted, 0 means fail)", () => {
    const roots = rootsOf("components/tv/channel", "server/tv/channel");
    const closure = valueClosure(roots, diskRead);
    const walked = [...closure].map(rel);
    console.log(`scoring-qr isolation, rule 3: ${roots.length} roots, ${closure.size} files walked from components/tv/channel and server/tv/channel`);
    expect(roots.length, "anti-vacuity: the channel's own sources were read").toBeGreaterThan(10);
    expect(closure.size, "anti-vacuity: the walk reached files beyond its roots").toBeGreaterThan(roots.length);
    // The walk went DEEP, through the court boards the live scene draws (the roots hold none of these files).
    expect(walked, "the walk followed the live scene's design lookup").toContain("components/tv/designs/index.ts");
    expect(walked, "and the shared words").toContain("components/tv/core/tv-labels.ts");
    expect(walked, "and into the server read").toContain("server/tv/court-view.ts");
    const doors = [...closure].filter((f) => within(modulePath(f), SCORING_QR) || within(modulePath(f), VIEW_ENDPOINT) || modulePath(f) === TV_SCREEN).map(rel);
    expect(doors, "no value import chain from the channel reaches the wrapper, the view endpoint or the court screen").toEqual([]);
    // The usecase module is reached legitimately (`server/tv/links.ts` revokes through it): what must not be reached is the mint's function.
    expect(walked, "premise: the walk does reach the usecase module (so the check below is not vacuous)").toContain("server/usecases/device-links.ts");
    const namingTheMint = [...closure].filter((f) => within(modulePath(f), DEVICE_LINKS) === false && callsTheMint(f)).map(rel);
    expect(namingTheMint, "no file the channel reaches calls the scoring-link mint").toEqual([]);
  });

  it("rule 3, one hop: no channel file imports the wrapper, the device-link usecase or the view endpoint, type imports included (files and specifiers counted)", () => {
    const sources = [...sourcesUnder(join(SRC, "components/tv/channel")), ...sourcesUnder(join(SRC, "server/tv/channel"))];
    let specifiers = 0;
    const breaches: string[] = [];
    for (const { path, src } of sources) {
      for (const s of specifiersOf(path, src)) {
        specifiers++;
        const why = channelRefusal(path, s.from);
        if (why !== null) breaches.push(`${rel(path)}: "${s.from}" reaches ${why}`);
      }
    }
    console.log(`scoring-qr isolation, rule 3 one hop: ${sources.length} files, ${specifiers} specifiers checked`);
    expect(sources.length, "anti-vacuity: no channel source read").toBeGreaterThan(10);
    expect(specifiers, "anti-vacuity: no specifier parsed").toBeGreaterThan(sources.length);
    expect(breaches).toEqual([]);
    // The refusal can say yes: each door, by alias and by relative climb, from a channel file; and its neighbours it lets through.
    const from = join(SRC, "server/tv/channel/view.ts");
    for (const s of ["@/server/usecases/device-links", "../../usecases/device-links", "@/server/tv/view-endpoint", "../view-endpoint", "@/server/tv/scoring-qr", "../scoring-qr"]) expect(channelRefusal(from, s), s).not.toBeNull();
    for (const s of ["@/server/tv/links", "../court-view", "@/server/usecases/device-links-panel", "@/server/tv/view-endpoints-note", "react"]) expect(channelRefusal(from, s), s).toBeNull();
  });

  // THE POSITIVE PAIR (hall TV court screens, Task 7): the sweeps above would stay green if the TV tree were imported by nobody, or if
  // the walker could not see a door, so this proves the QR's ONE mount is real and the walker finds it. `/tv/{code}` (app/tv) is where
  // the scoring QR is shown: its page mounts the TV shell, and the door it reads through reaches the minting module.
  it("the positive pair: app/tv imports the TV shell, and the walker sees both doors from it, so a walk from the channel that finds neither means something", () => {
    const mount = sourcesUnder(join(SRC, "app/tv"));
    expect(mount.length, "anti-vacuity: the TV route was read").toBeGreaterThan(0);
    const mountReaches = mount.flatMap(({ path, src }) => specifiersOf(path, src).filter((s) => !s.typeOnly && within(resolved(path, s.from) ?? "", TV_COMPONENTS)));
    expect(mountReaches.map((s) => s.from), "the page mounts the shell").toContain("@/components/tv/core/tv-screen");
    const door = sourcesUnder(join(SRC, "server/tv")).filter(({ path }) => /view-endpoint\.ts$/.test(path));
    expect(door.length, "anti-vacuity: the view endpoint was read").toBe(1);
    const reaches = specifiersOf(door[0]!.path, door[0]!.src).filter((s) => within(resolved(door[0]!.path, s.from) ?? "", SCORING_QR));
    expect(reaches.length, "the door that hands the scoring path imports the mint").toBeGreaterThan(0);
    // The wrapper stands on the usecase that really mints: the two files rule 3 now names are the real ones.
    const wrapper = sourcesUnder(join(SRC, "server/tv")).filter(({ path }) => /scoring-qr\.ts$/.test(path));
    expect(wrapper.length, "anti-vacuity: the mint wrapper was read").toBe(1);
    expect(specifiersOf(wrapper[0]!.path, wrapper[0]!.src).some((s) => !s.typeOnly && within(resolved(wrapper[0]!.path, s.from) ?? "", DEVICE_LINKS)), "the wrapper imports the device-link usecase").toBe(true);
    expect(readFileSync(join(SRC, "server/usecases/device-links.ts"), "utf8"), "and that usecase declares the mint").toContain("export async function provideTvScoringLink");
    // The same walker, started at the TV route, DOES find both doors.
    const fromTv = [...valueClosure(rootsOf("app/tv"), diskRead)].map(modulePath);
    expect(fromTv, "the walker sees the TV screen from the TV route").toContain(TV_SCREEN);
    expect(fromTv.some((f) => within(f, SCORING_QR)), "and the minting module").toBe(true);
    expect(fromTv.some((f) => within(f, DEVICE_LINKS)), "and the device-link usecase under it").toBe(true);
    expect(fromTv.some((f) => within(f, VIEW_ENDPOINT)), "and the view endpoint").toBe(true);
    // And the mint's function is named, from the TV route, by the wrapper: the symbol check of rule 3 can find a caller.
    expect([...valueClosure(rootsOf("app/tv"), diskRead)].filter((f) => !within(modulePath(f), DEVICE_LINKS) && callsTheMint(f)).map((f) => rel(f))).toContain("server/tv/scoring-qr.ts");
    // And the guarded surfaces really are different from the mount: none of them is under app/tv.
    for (const [label, dir] of [...OVERLAY, ...BOARDS]) expect(within(join(SRC, "app/tv"), dir), `${label} is not the TV route`).toBe(false);
  });
});
