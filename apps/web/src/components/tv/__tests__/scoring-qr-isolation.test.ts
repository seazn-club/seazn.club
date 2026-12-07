// Hall TV Task 4 Step 1b (plan Self-review, spec §5.4 and the anti-goal "the scoring QR leaks onto the stream scene or the public
// kiosk"): the scoring QR is shown ONLY on `/tv/{code}`. Its two doors are the TV components (`components/tv/**`) and the minting
// module (`server/tv/scoring-qr`); neither may be imported by the surfaces a stream or a hall kiosk draws: the overlay scenes
// (`components/overlay/**`, `app/overlay/**`, `server/overlay/**`), the public kiosk route group and the slideshow. A DIRECT-import
// sweep: it cannot see a transitive import, which is why the TV tree has no barrel outside `components/tv` for a stream surface to reach.
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sourcesUnder, specifiersOf } from "./_specifiers";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const TV_COMPONENTS = join(SRC, "components/tv");
const SCORING_QR = join(SRC, "server/tv/scoring-qr");

/** The surfaces that must never reach a scoring QR, as `[label, absolute folder]`. */
const GUARDED: readonly [string, string][] = [
  ["overlay scenes", join(SRC, "components/overlay")],
  ["overlay routes", join(SRC, "app/overlay")],
  ["overlay server", join(SRC, "server/overlay")],
  ["public kiosk routes", join(SRC, "app/(public)/live/(kiosk)")],
  ["slideshow routes", join(SRC, "app/slideshow")],
];
/** Single files of the same surfaces: the slideshow and the kiosk phone card live in shared component folders. */
const GUARDED_FILES: readonly RegExp[] = [/components\/v2\/slideshow[^/]*\.tsx?$/, /components\/public-site\/kiosk-[^/]*\.tsx?$/];

/** Where a specifier points, as an absolute path without extension, or null for a package. `@/` is `src/`. */
function resolved(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith("@/")) return join(SRC, specifier.slice(2));
  if (specifier.startsWith(".")) return resolve(dirname(fromFile), specifier);
  return null;
}
const within = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder}/`);

/** Why `specifier` (named by `fromFile`) is a way to the scoring QR, or null. Type-only imports are refused too: a type is a coupling. */
function reachesScoringQr(fromFile: string, specifier: string): string | null {
  const to = resolved(fromFile, specifier);
  if (to === null) return null;
  if (within(to, TV_COMPONENTS)) return "the TV components";
  if (to === SCORING_QR) return "the scoring-QR minting module";
  return null;
}

function guardedSources(): { path: string; src: string }[] {
  const folders = GUARDED.flatMap(([, dir]) => sourcesUnder(dir));
  const files = ["components/v2", "components/public-site"].flatMap((d) => sourcesUnder(join(SRC, d)).filter((s) => GUARDED_FILES.some((re) => re.test(s.path))));
  return [...folders, ...files];
}

describe("the scoring QR stays on /tv/{code}", () => {
  it("PREMISE: the matcher refuses the TV tree and the minting module by alias and by relative climb, and passes their neighbours", () => {
    const from = join(SRC, "components/overlay/core/overlay-core.tsx");
    const refused = [
      "@/components/tv/designs",
      "@/components/tv/core/tv-stage",
      "../../tv/core/tv-stage",
      "../../../components/tv",
      "@/server/tv/scoring-qr",
      "../../../server/tv/scoring-qr",
    ];
    const allowed = [
      "react",
      "@/server/tv/court-view",
      "@/server/tv/links",
      "@/components/overlay/designs",
      "@/components/v2/tv-links-panel", // a name that merely begins with "tv"
      "../designs/types",
      "@/lib/seazn-qr",
    ];
    for (const s of refused) expect(reachesScoringQr(from, s), s).not.toBeNull();
    for (const s of allowed) expect(reachesScoringQr(from, s), s).toBeNull();
    // A statement in any shape is seen: a value import, a type import, a re-export, a bare import and a dynamic import.
    const shapes = specifiersOf(
      "probe.ts",
      [`import { a } from "@/components/tv/x";`, `import type { B } from "@/components/tv/y";`, `export * from "@/server/tv/scoring-qr";`, `import "@/components/tv/z";`, `const q = await import("@/components/tv/w");`].join("\n"),
    );
    expect(shapes.length).toBe(5);
  });

  it("no overlay, kiosk or slideshow source imports the TV components or the scoring-QR module (files and specifiers counted, 0 means fail)", () => {
    const sources = guardedSources();
    let specifiers = 0;
    const breaches: string[] = [];
    const perSurface = new Map<string, number>();
    for (const { path, src } of sources) {
      for (const s of specifiersOf(path, src)) {
        specifiers++;
        const why = reachesScoringQr(path, s.from);
        if (why !== null) breaches.push(`${path.slice(SRC.length + 1)}: "${s.from}" reaches ${why}`);
      }
    }
    for (const [label, dir] of GUARDED) perSurface.set(label, sources.filter((s) => within(s.path, dir)).length);
    console.log(`scoring-qr isolation: ${sources.length} files, ${specifiers} specifiers checked; ${[...perSurface].map(([k, v]) => `${k}=${v}`).join(", ")}`);
    expect(sources.length, "anti-vacuity: no guarded source read").toBeGreaterThan(0);
    expect(specifiers, "anti-vacuity: no specifier parsed").toBeGreaterThan(0);
    // Every guarded surface was actually read: a renamed folder would otherwise read as clean.
    for (const [label, n] of perSurface) expect(n, `anti-vacuity: ${label} read ${n} files`).toBeGreaterThan(0);
    expect(sources.some((s) => /components\/v2\/slideshow\.tsx$/.test(s.path)), "the slideshow component was read").toBe(true);
    expect(sources.some((s) => /components\/public-site\/kiosk-[^/]*\.tsx?$/.test(s.path)), "a kiosk component was read").toBe(true);
    expect(breaches).toEqual([]);
  });
});
