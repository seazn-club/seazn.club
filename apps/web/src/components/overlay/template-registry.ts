// The overlay's template registry — since the per-sport overlay plan T1, its STORED half only.
//
// What it still is: the ONE authority for which template ids a settings row, a session's copy or an OBS URL may name,
// which one a sport opens on, and how an old id resolves. What it no longer is: the thing that draws. Drawing moved to
// the sport's DESIGN (`designs/index.ts`, one row per sport), and with it every box (`sceneCardSafeArea`,
// `sponsorSlots`), the slab placement and the component. The canvas geometry moved to `canvas-geometry.ts`.
//
// One id is left, `bug`. The `bar` entry is GONE, not retired: a stored or URL `"bar"` is an id no registry holds, so it
// resolves to the sport's default (`bug`) through the ordinary fallback — a pre-T1 row still starts a compositor and a
// phone (I1) — and a picker never offers it, so `isPickableTemplate` refuses a new write of it. T7 retires the rest.
//
// NOT a `"use client"` module: the server resolvers (`job-facts.ts`, `capture-phone.ts`) and the settings writer read
// it. It imports nothing that draws.

/** Every scorebug template id the overlay can serve. Declared as an explicit union so the page, the panel's state and
 *  the settings writer can NAME this type without importing the registry's value graph. */
export type TemplateId = "bug";

export interface OverlayTemplateDef<Id extends string = TemplateId> {
  /** Stable. Used in stored choices and OBS URLs. Never changes once shipped. */
  id: Id;
  /** `ui` namespace, e.g. `stream.tab.bug`; 4 locales. The panel renders it through `useMsg`; the dictionary coverage
   *  test finds it here because `components/overlay` is one of its SCAN_DIRS. Never English. */
  labelKey: string;
  /** `"all"`, or the exact `sport_key` values this template is offered for. A template is offered in a picker and
   *  accepted by the writer only where this says so — one filter, so the two cannot disagree. */
  sports: "all" | readonly string[];
  /** Kept so stored choices and OBS URLs resolve. Hidden from the picker. */
  retired?: { replacedBy: Id };
}

export type TemplateRegistry<Id extends string = string> = Readonly<Record<Id, OverlayTemplateDef<Id>>>;

export const OVERLAY_TEMPLATES: Readonly<Record<TemplateId, OverlayTemplateDef>> = {
  bug: {
    id: "bug",
    labelKey: "stream.tab.bug",
    sports: "all",
  },
};

/** Which template a sport OPENS on: the bug, for every sport (per-sport overlay T1 — a sport's look is its design). */
export const defaultTemplateFor: (sportKey: string) => TemplateId = () => "bug";

function suits(def: OverlayTemplateDef<string>, sportKey: string): boolean {
  return def.sports === "all" || def.sports.includes(sportKey);
}

/** Registry order; retired and sport-unsuitable entries hidden. The body every picker reads — exported with the
 *  registry injected so a test can hand it a retired or restricted entry, which the shipped registry has none of. */
export function templatesForSportFrom<Id extends string>(
  registry: TemplateRegistry<Id>,
  sportKey: string,
): readonly OverlayTemplateDef<Id>[] {
  return (Object.values(registry) as OverlayTemplateDef<Id>[]).filter(
    (def) => def.retired === undefined && suits(def, sportKey),
  );
}

/** What a picker offers for this fixture, in registry order. */
export function templatesForSport(sportKey: string): readonly OverlayTemplateDef[] {
  return templatesForSportFrom(OVERLAY_TEMPLATES, sportKey);
}

/**
 * Unknown, unsuitable, retired-with-a-dead-chain → `fallback`. Retired → its replacement (≤ registry-size hops). Never
 * throws: the caller is an OBS browser source in the middle of a live broadcast.
 *
 * Exported with the registry injected for the same reason as `templatesForSportFrom`: the shipped registry has no
 * retired and no sport-restricted entry, so those branches are otherwise unreachable and deleting them would go
 * unnoticed. Production callers use `resolveTemplate`.
 */
export function resolveTemplateFrom<Id extends string>(
  registry: TemplateRegistry<Id>,
  requested: string | null | undefined,
  sportKey: string,
  fallback: Id,
): OverlayTemplateDef<Id> {
  // `Object.hasOwn`, not `registry[requested]`: `?template=toString` would otherwise reach a prototype member.
  const lookup = (id: string | null | undefined): OverlayTemplateDef<Id> | undefined =>
    id && Object.hasOwn(registry, id) ? registry[id as Id] : undefined;
  let def = lookup(requested);
  // A retired id walks to its replacement. Bounded by the registry's size, so a cycle (a ↔ b) cannot hang the page:
  // more hops than entries means the chain revisited one, and the request falls back.
  for (let hops = 0; def?.retired !== undefined; hops++) {
    if (hops >= Object.keys(registry).length) return registry[fallback];
    def = lookup(def.retired.replacedBy);
  }
  if (def && suits(def, sportKey)) return def;
  return registry[fallback];
}

/**
 * The one resolver. An unknown, misspelt, sport-unsuitable or dead-chain id falls back to the sport's default; a
 * retired one resolves to its replacement; it NEVER throws.
 */
export function resolveTemplate(requested: string | null | undefined, sportKey: string): OverlayTemplateDef {
  return resolveTemplateFrom(OVERLAY_TEMPLATES, requested, sportKey, defaultTemplateFor(sportKey));
}
