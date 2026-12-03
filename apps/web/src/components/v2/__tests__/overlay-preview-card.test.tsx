// The Overlay preview card (per-sport overlay T7, R26; mock 2026-11-29_stream-menu-overlay-preview).
//
// `apps/web` vitest is `environment: "node"` — NO DOM. The card is DRIVEN (`renderIsland`: its state, its effects, the break's
// timer) and every frame it hands the stage is then rendered through the REAL stage (`renderToStaticMarkup(<OverlayPreview …/>)`),
// so what is asserted at the end is the markup a browser receives, not the props the card meant to pass (AGENTS.md class 1/2).
// What none of this can see — the measured width, the wrap onto a second row, the tap area, the paint — is
// `e2e/overlay-preview-card.spec.ts` and the screenshots.
//
// Expected values come from R26's text (the six chips and their order, each chip's state and scene) and from the engine's own
// declarations (`design.breakOrder`, `OVER_CARD_HOLD_MS`, `SPONSOR_HOLD_MS_BY_SIZE`, `SPONSOR_STYLE_BY_TIER`), never read back
// from the card. Every sweep prints what it checked and fails on zero.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
// (`messages` below is the English `ui` catalog; the overlay's own strings come from `public.json`.)
import { DictProvider } from "@/components/i18n/dict-provider";
import { designFor } from "@/components/overlay/designs";
import { SET_BREAK_CARDS } from "@/components/overlay/designs/set/break-cards";
import { overlayPhaseFor, RESULT_TO_FINAL_MS } from "@/components/overlay/core/phase";
import { OverlayPreview, type OverlayPreviewProps } from "@/components/overlay/overlay-preview";
import { phaseForScene, sceneFor } from "@/components/overlay/overlay-scene";
import { OVERLAY_SCENES } from "@/components/overlay/overlay-scenes";
import { slateStateOf } from "@/components/overlay/overlay-slate";
import { overlayModel } from "@/lib/overlay-model";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { t } from "@/lib/i18n-runtime";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { OVER_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import { BREAK_CARD_HOLD_MS } from "@/lib/overlay-break-card";
import { messages, type MessageKey } from "@/lib/messages";
import type { Dict } from "@/lib/i18n-constants";
import { SPONSOR_HOLD_MS_BY_SIZE, SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { galleryPreviewStates } from "@/server/overlay/gallery-snapshots";
import { CLUB_PREVIEW_SPONSORS } from "@/server/stream-club-score";
import {
  breakSponsorOf,
  FRAME_FALLBACK_W_PX,
  OverlayPreviewCard,
  PREVIEW_CHIPS,
  PREVIEW_CHIP_IDS,
  radioIndexForKey,
  SampleNote,
  SponsorsHint,
  type OverlayPreviewCardProps,
  type PreviewChipId,
} from "../overlay-preview-card";

// ─── the reduced-motion preference is the one doubled input ───────────────────────────────────────────────────────────
const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock("@/components/ui/use-prefers-reduced-motion", () => ({ usePrefersReducedMotion: () => motion.reduced }));

const PUBLIC: Record<string, string> = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "dictionaries", "en", "public.json"), "utf8"));
const m = (k: MessageKey, vars: Record<string, string | number> = {}): string =>
  Object.entries(vars).reduce((s, [n, v]) => s.replaceAll(`{${n}}`, String(v)), messages[k] as string);

/** Groups 1-2 G10 (a sibling branch) lands the core's stale marker (`ovl-stale`, `core/stale-marker.tsx`). Until it is in THIS tree the phone / browser
 *  Reconnecting rows of the clock-and-goal and set designs (which G6 draws no score-feed card for) have nothing to be asserted on: the test reads the tree
 *  itself - any non-test file of the core carrying the marker's testid - and switches to the strict contract the moment it is there. */
const CORE_DIR = join(__dirname, "..", "..", "overlay", "core");
function coreDeclaresStaleMarker(dir: string): boolean {
  return readdirSync(dir).some((e) => {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) return e !== "__tests__" && coreDeclaresStaleMarker(p);
    return /\.tsx?$/.test(e) && readFileSync(p, "utf8").includes('data-testid="ovl-stale"');
  });
}
const STALE_MARKER_LANDED = coreDeclaresStaleMarker(CORE_DIR);
const GROUP_SPORTS: ReadonlySet<string> = new Set(["football", "hockey", "icehockey", "tennis", "badminton", "tabletennis", "volleyball"]);

const NOW = Date.UTC(2026, 10, 30, 19, 30);
const statesOf = (sport: string) => galleryPreviewStates(NOW, [sport])[sport]!;
const SIDES: OverlayPreviewCardProps["sides"] = [{ id: "home", name: "Ashgrove Rovers" }, { id: "away", name: "Northbridge Athletic" }];
const card = (sport: string, over: Partial<OverlayPreviewCardProps> = {}): OverlayPreviewCardProps => ({
  sportKey: sport, states: statesOf(sport), sides: SIDES, startLabel: null, dict: PUBLIC,
  sponsors: CLUB_PREVIEW_SPONSORS, host: "browser", footer: null, idPrefix: "t", ...over,
});

beforeEach(() => { motion.reduced = false; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

type Island = ReturnType<typeof renderIsland<OverlayPreviewCardProps>>;
const island = (sport: string, over: Partial<OverlayPreviewCardProps> = {}): Island => renderIsland(OverlayPreviewCard, card(sport, over));
const byTestId = (tree: ReactElement[], id: string): ReactElement => {
  const el = tree.find((e) => propsOf(e)["data-testid"] === id);
  if (!el) throw new Error(`no element ${id} in the card — every probe on it would pass vacuously`);
  return el;
};
const pick = (i: Island, id: PreviewChipId) => (propsOf(byTestId(i.tree(), `overlay-preview-chip-${id}`)).onClick as () => void)();
const stageProps = (i: Island): OverlayPreviewProps => {
  const el = i.tree().find((e) => e.type === OverlayPreview);
  if (!el) throw new Error("the card drew no OverlayPreview");
  return propsOf(el) as unknown as OverlayPreviewProps;
};
/** The frame as a browser receives it: the card's props handed to the REAL stage. */
const frameHtml = (i: Island): string =>
  renderToStaticMarkup(<DictProvider dict={messages as unknown as Dict} locale="en">{createElement(OverlayPreview, stageProps(i))}</DictProvider>);

/** What a viewer can see of a frame's markup: the scene backdrop (an empty `aria-hidden` div, painting nothing on the see-through
 *  hosts this card draws) and every `data-scene` label are not pictures, so they go. */
const pictureOf = (html: string): string =>
  html.replace(/<div data-testid="ovl-scene"[^>]*><\/div>/g, "").replace(/ data-scene="\w+"/g, "");

// R26, typed from the ruling: the six chips in this order, each with its English label (the mock's strings), its gallery state
// and the scene it holds the stage in.
const R26 = [
  { id: "live", label: "Live", state: "live", scene: "live" },
  { id: "break", label: "Break", state: "live", scene: "live" },
  { id: "starting", label: "Starting soon", state: "warming", scene: "starting" },
  { id: "reconnecting", label: "Reconnecting", state: "live", scene: "reconnecting" },
  { id: "result", label: "Result", state: "ended", scene: "live" },
  // `abandoned` (WBR I2; mock cms29c01 §5c): a phone or a browser source reaches `final` only on an ENDED slate, so the chip draws the
  // match that ended without a result. `live` here (the compositor's undecided "Stream ended" card) was a picture no viewer of these
  // hosts ever saw; `ended` would repeat the Result chip's picture to the pixel (sweep below, every sport).
  { id: "ended", label: "Stream ended", state: "abandoned", scene: "final" },
] as const;

describe("the six chips", () => {
  it("six chips in R26's order, each labelled from its key, Live checked", () => {
    const i = island("cricket");
    const group = byTestId(i.tree(), "overlay-preview-chips");
    expect(propsOf(group).role).toBe("radiogroup");
    expect(propsOf(group)["aria-label"], "the group's name").toBe(m("stream.overlayPreview.scenes"));
    const chips = i.tree().filter((e) => propsOf(e).role === "radio");
    expect(chips, "anti-vacuity: exactly six").toHaveLength(6);
    expect(chips.map((e) => propsOf(e)["data-testid"])).toEqual(R26.map((c) => `overlay-preview-chip-${c.id}`));
    expect(chips.map((e) => textOf(e))).toEqual(R26.map((c) => c.label));
    expect(chips.map((e) => propsOf(e)["aria-checked"]), "Live checked first, alone").toEqual([true, false, false, false, false, false]);
    expect([...PREVIEW_CHIP_IDS], "the declared table says the same").toEqual(R26.map((c) => c.id));
  });

  it("the card is a named group: aria-labelledby points at the title's own id, and the id follows the idPrefix (two cards on a page keep two ids)", () => {
    // T7 review M4: the title id was minted and nothing read it. Both ids are compared against each other, not typed.
    let checked = 0;
    for (const idPrefix of ["t", "second"]) {
      const tree = island("cricket", { idPrefix }).tree();
      const root = byTestId(tree, "overlay-preview-card");
      const labelledBy = propsOf(root)["aria-labelledby"] as string | undefined;
      expect(labelledBy, `${idPrefix}: the card names itself`).toEqual(expect.any(String));
      const title = tree.find((e) => propsOf(e).id === labelledBy);
      expect(title, `${idPrefix}: an element carries the id the card points at`).toBeDefined();
      expect(textOf(title!), `${idPrefix}: and it is the title`).toBe(m("stream.overlayPreview.title"));
      expect(labelledBy, "the id carries the prefix").toContain(idPrefix);
      checked++;
    }
    expect(checked, "anti-vacuity: both prefixes ran").toBe(2);
  });

  it("the chip group is ONE tab stop: only the checked chip is tabbable, and it moves with the selection", () => {
    const i = island("cricket");
    const stops = () => i.tree().filter((e) => propsOf(e).role === "radio").map((e) => propsOf(e).tabIndex);
    expect(stops()).toEqual([0, -1, -1, -1, -1, -1]);
    pick(i, "reconnecting");
    expect(stops()).toEqual([-1, -1, -1, 0, -1, -1]);
  });

  it("the arrows move and select, wrapping; Home and End jump; other keys are the browser's", () => {
    const key = (i: Island, k: string) => {
      const prevented = vi.fn();
      const focused: number[] = [];
      const radios = PREVIEW_CHIPS.map((_, n) => ({ focus: () => focused.push(n) }));
      (propsOf(byTestId(i.tree(), "overlay-preview-chips")).onKeyDown as (e: unknown) => void)({
        key: k, preventDefault: prevented, currentTarget: { querySelectorAll: () => radios },
      });
      return { prevented: prevented.mock.calls.length, focused };
    };
    const checked = (i: Island) => i.tree().filter((e) => propsOf(e).role === "radio").findIndex((e) => propsOf(e)["aria-checked"] === true);
    const i = island("cricket");
    expect(key(i, "ArrowRight").focused, "focus follows the selection").toEqual([1]);
    expect(checked(i)).toBe(1);
    key(i, "End");
    expect(checked(i)).toBe(5);
    key(i, "ArrowRight");
    expect(checked(i), "wraps past the last").toBe(0);
    key(i, "ArrowLeft");
    expect(checked(i), "wraps before the first").toBe(5);
    key(i, "Home");
    expect(checked(i)).toBe(0);
    const tab = key(i, "Tab");
    expect(tab.prevented, "Tab is left alone").toBe(0);
    expect(checked(i)).toBe(0);
  });

  it("radioIndexForKey: the pure table, every key against every position", () => {
    let checked = 0;
    for (const count of [1, 2, 6]) {
      for (let at = 0; at < count; at++) {
        expect(radioIndexForKey("ArrowRight", at, count)).toBe((at + 1) % count);
        expect(radioIndexForKey("ArrowDown", at, count)).toBe((at + 1) % count);
        expect(radioIndexForKey("ArrowLeft", at, count)).toBe((at - 1 + count) % count);
        expect(radioIndexForKey("ArrowUp", at, count)).toBe((at - 1 + count) % count);
        expect(radioIndexForKey("Home", at, count)).toBe(0);
        expect(radioIndexForKey("End", at, count)).toBe(count - 1);
        expect(radioIndexForKey("Tab", at, count)).toBeNull();
        checked++;
      }
    }
    // None checked: the first radio is the tab stop, so a forward key lands on it and a back key on the last.
    expect(radioIndexForKey("ArrowRight", -1, 6)).toBe(0);
    expect(radioIndexForKey("ArrowLeft", -1, 6)).toBe(5);
    expect(radioIndexForKey("ArrowRight", 0, 0), "an empty group handles nothing").toBeNull();
    expect(checked, "anti-vacuity").toBe(1 + 2 + 6);
  });
});

describe("what each chip draws", () => {
  it("each chip draws its scene and state: 6 rows over every registry sport, counted, expected from R26", () => {
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const states = statesOf(sport);
      // The premise the rows stand on: the four states are different pictures, so a wrong state is visible.
      expect(new Set(Object.values(states).map((s) => s.status)).size, `${sport}: four states`).toBe(4);
      const i = island(sport);
      for (const row of R26) {
        pick(i, row.id);
        const p = stageProps(i);
        expect(p.scene, `${sport} × ${row.id}: scene`).toBe(row.scene);
        expect(p.snapshot.status, `${sport} × ${row.id}: state`).toBe(states[row.state].status);
        expect(p.sportKey).toBe(sport);
        const frame = propsOf(byTestId(i.tree(), "overlay-preview-frame"));
        expect(frame["data-chip"], `${sport} × ${row.id}: the frame names the chip`).toBe(row.id);
        expect(frame["aria-label"], `${sport} × ${row.id}: the frame's name`).toBe(m("stream.overlayPreview.frame", { scene: row.label }));
        expect(frame.role).toBe("img");
        checked++;
      }
    }
    console.log(`sport × chip frames checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length * 6);
    expect(checked).toBeGreaterThan(0);
  });

  it("sweep › every registry sport draws all six chips through the REAL stage, six distinct pictures, none empty", () => {
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const i = island(sport);
      const seen = new Map<string, string>();
      for (const row of R26) {
        pick(i, row.id);
        const html = frameHtml(i);
        expect(html, `${sport} × ${row.id}: the stage drew`).toContain('data-testid="ovl-root"');
        expect(html, `${sport} × ${row.id}: the preview's scene`).toContain(`data-scene="${row.scene}"`);
        // The picture, not the markup: a see-through scene backdrop is an empty aria-hidden div and `data-scene` is a label, so
        // two chips that differ only by those are ONE picture to a viewer (the Result and Stream ended chips were, on a decided
        // match, for every sport — `e2e/overlay-preview-card.spec.ts` hashes real pixels and caught it on hockey).
        const picture = pictureOf(html);
        expect(seen.get(picture), `${sport}: ${row.id} draws the same picture as ${seen.get(picture)}`).toBeUndefined();
        seen.set(picture, row.id);
        checked++;
      }
    }
    console.log(`sport × chip pictures checked: ${checked}`);
    expect(checked, "anti-vacuity: sports × 6").toBe(OVERLAY_SPORT_KEYS.length * 6);
    expect(checked).toBeGreaterThan(0);
  });

  it("sweep › the checked chip is the one PICKED, never one matched by state: a fresh card opens on Live alone, and each pick checks exactly that chip, in every sport", () => {
    // Four chips share the gallery state `live` (Live, Break, Reconnecting, Stream ended), so a selection derived from the state
    // would check several at once — and a card that opens on anything but Live is the club page's sport switch (a NEW card per
    // sport, `key={previewSport}`) opening the organiser on the wrong chip.
    expect(R26.filter((r) => r.state === "live").length, "premise: several chips share a state").toBeGreaterThanOrEqual(3);
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const i = island(sport);
      const checkedIds = (): unknown[] =>
        i.tree().filter((e) => propsOf(e).role === "radio" && propsOf(e)["aria-checked"] === true).map((e) => propsOf(e)["data-testid"]);
      expect(checkedIds(), `${sport}: a fresh card opens on Live, and only Live`).toEqual([`overlay-preview-chip-${R26[0].id}`]);
      for (const row of R26) {
        pick(i, row.id);
        expect(checkedIds(), `${sport}: after picking ${row.id}`).toEqual([`overlay-preview-chip-${row.id}`]);
        checked++;
      }
    }
    console.log(`sport × pick checked-chip rows: ${checked}`);
    expect(checked, "anti-vacuity: sports × 6").toBe(OVERLAY_SPORT_KEYS.length * 6);
    expect(checked).toBeGreaterThan(0);
  });

  it("the Stream ended chip draws the match that ended WITHOUT a result (the status word, from the dictionary) in every sport; the Result chip, a decided match, does not", () => {
    const word = PUBLIC["overlay.status.abandoned"];
    expect(word, "the overlay dictionary holds the abandoned status word").toBeTruthy();
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const i = island(sport);
      pick(i, "ended");
      expect(frameHtml(i), `${sport}: the Stream ended chip says the match was abandoned`).toContain(`>${word}<`);
      pick(i, "result");
      expect(frameHtml(i), `${sport}: the Result chip is a decided match, not an abandoned one`).not.toContain(`>${word}<`);
      checked++;
    }
    console.log(`sports checked for the abandoned Stream ended picture: ${checked}`);
    expect(checked, "anti-vacuity: every registry sport").toBe(OVERLAY_SPORT_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });

  // WBR I2 (R26: the preview draws scenes as viewers see them on that host). The chip table is the thing under test, so the scene each
  // chip's picture is reached by is DERIVED here, through the page's own rules: the chip's state gives the slate (`slateStateOf` over
  // the real model), the host and every health × channel × time-ended the page can be in give the phases `overlayPhaseFor` reaches,
  // and the chip's scene must be one of them. A chip whose scene the host never reaches on that slate (the old Stream ended chip: a
  // LIVE match on `final`, which only the compositor reaches) fails here for every sport and both hosts.
  it("every chip's scene is a phase the page reaches on its host for its state's own slate, and what is then on the card is derived from sceneFor", () => {
    const HEALTH = ["loading", "ready", "stale"] as const;
    const CHANNEL = ["none", "joined", "lost"] as const;
    const ENDED_FOR = [null, 0, RESULT_TO_FINAL_MS - 1, RESULT_TO_FINAL_MS, 5 * RESULT_TO_FINAL_MS] as const;
    let checked = 0;
    for (const host of ["phone", "browser"] as const) {
      for (const sport of OVERLAY_SPORT_KEYS) {
        const states = statesOf(sport);
        for (const chip of PREVIEW_CHIPS) {
          const model = overlayModel({
            sportKey: sport, data: states[chip.state], sides: SIDES, startLabel: null, clockLabel: null,
            msg: (k, v) => t(PUBLIC, k, v), decidedTemplates: decidedOutcomeTemplates((k) => k),
          });
          const slate = slateStateOf(model);
          const phases = new Set(
            HEALTH.flatMap((health) => CHANNEL.flatMap((channel) => ENDED_FOR.map((endedForMs) =>
              overlayPhaseFor({ host, programmePhase: null, slate, health, channel, endedForMs })))),
          );
          const phase = phaseForScene(chip.scene);
          expect(phases.has(phase), `${sport} × ${host} × ${chip.id}: ${host} can reach ${phase} on a ${slate} slate (reaches ${[...phases].join(", ")})`).toBe(true);
          if (chip.id === "ended") {
            // What a viewer sees there: the Result card, on a fixture with no verdict - the no-result picture, not a decided one.
            expect(sceneFor(phase, slate).card, `${sport} × ${host}: the Result card`).toBe("result");
            expect(model.voided, `${sport} × ${host}: with no verdict`).toBe(true);
          }
          checked++;
        }
      }
    }
    console.log(`host × sport × chip reachability rows: ${checked}`);
    expect(checked, "anti-vacuity: hosts × sports × six chips").toBe(2 * OVERLAY_SPORT_KEYS.length * 6);
  });

  it("the Stream ended chip is labelled stream.scene.ended and draws data-scene=\"final\" (m5-3)", () => {
    const final = OVERLAY_SCENES.find((s) => s.id === "final")!;
    expect(final.labelKey, "the scene keeps its id and takes the chip's label").toBe("stream.scene.ended");
    expect(PREVIEW_CHIPS.find((c) => c.id === "ended")!.labelKey).toBe("stream.scene.ended");
    const i = island("cricket");
    pick(i, "ended");
    expect(textOf(byTestId(i.tree(), "overlay-preview-chip-ended"))).toBe("Stream ended");
    expect(frameHtml(i)).toContain('data-scene="final"');
  });

  it("the scene chips take their labels from the scene list they name — one authority for a scene's name", () => {
    let checked = 0;
    for (const chip of PREVIEW_CHIPS) {
      const scene = OVERLAY_SCENES.find((s) => s.id === chip.scene);
      if (chip.id === "live" || chip.id === "starting" || chip.id === "reconnecting" || chip.id === "ended") {
        expect(chip.labelKey, chip.id).toBe(scene!.labelKey);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBe(4);
  });

  it("a phone host and a browser host both draw see-through with the score Reconnecting line, through the real stage", () => {
    const scoreLine = PUBLIC["overlay.scene.reconnecting.scoreLine"]!;
    const cameraLine = PUBLIC["overlay.scene.reconnecting.line"]!;
    expect(scoreLine).not.toBe(cameraLine);
    let checked = 0;
    let markers = 0;
    let owed = 0;
    for (const host of ["phone", "browser"] as const) {
      for (const sport of OVERLAY_SPORT_KEYS) {
        const i = island(sport, { host });
        pick(i, "reconnecting");
        expect(stageProps(i).host, `${sport} × ${host}: the card names its host to the stage`).toBe(host);
        expect(propsOf(byTestId(i.tree(), "overlay-preview-frame"))["data-host"]).toBe(host);
        const html = frameHtml(i);
        expect(html, `${sport} × ${host}`).toContain('data-backdrop="see-through"');
        expect(html, `${sport} × ${host}: never the camera line`).not.toContain(cameraLine);
        if (STALE_MARKER_LANDED) {
          // R28 / R63 as G10 settled them (owner 2026-12-03): the video is live and only the SCORE is stale, so the core draws ONE small marker
          // - the same words the card carried - and NO centred card, for EVERY sport (the clock-and-goal and set designs have none to draw).
          const marker = /<div[^>]*data-testid="ovl-stale"[^>]*>([\s\S]*?)<\/div>/.exec(html);
          expect(marker, `${sport} × ${host}: the core's stale marker`).not.toBeNull();
          expect(marker![0], `${sport} × ${host}: a status region, naming itself the stale SCORE`).toMatch(/data-stale="score"[^>]*role="status"|role="status"[^>]*data-stale="score"/);
          expect(marker![1]!.replace(/<[^>]*>/g, ""), `${sport} × ${host}: its words are the score line`).toBe(scoreLine);
          expect(html, `${sport} × ${host}: no centred Reconnecting card`).not.toMatch(/data-card="reconnecting"|data-scene-card="reconnecting"|data-testid="gs-scene-card"/);
          markers++;
        } else if (GROUP_SPORTS.has(sport)) {
          // Groups 1-2 G6 drew the compositor's Reconnecting card only (`designs/shared/scene-card.tsx`): until G10's marker is in the tree these seven
          // sports' phone / browser rows have NOTHING to name the line on. Counted, never dropped; the branch above takes them over when the marker lands.
          expect(html, `${sport} × ${host}: no card is drawn for the score feed by these designs`).not.toContain('data-testid="gs-scene-card"');
          owed++;
          continue;
        } else {
          expect(html, `${sport} × ${host}: the score line`).toContain(scoreLine);
        }
        checked++;
      }
    }
    console.log(`host × sport frames checked: ${checked}, stale markers ${markers}, owed to G10's marker ${owed}`);
    expect(checked + owed, "anti-vacuity: every host × sport row is checked or counted as owed").toBe(2 * OVERLAY_SPORT_KEYS.length);
    // The marker's own row, counted: once G10's marker is in the tree EVERY row draws it and none is owed; before, the owed rows are exactly the groups' seven sports on both hosts.
    if (STALE_MARKER_LANDED) {
      expect(markers, "the marker drew on every host × sport frame").toBe(2 * OVERLAY_SPORT_KEYS.length);
      expect(owed).toBe(0);
    } else {
      expect(owed, "owed rows = the seven group sports × two hosts").toBe(2 * GROUP_SPORTS.size);
    }
  });

  it("the card makes no request: no fetch across every chip and a full break loop", async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchSpy);
    const i = island("cricket");
    for (const row of R26) pick(i, row.id);
    pick(i, "break");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(stageProps(i).frameWidth, "node has no ResizeObserver: the fallback width").toBe(FRAME_FALLBACK_W_PX);
  });
});

describe("Break", () => {
  /** What the frame carries right now: the over card (a pinned moment), the sponsor (a pinned plan), both, or nothing. */
  const onFrame = (i: Island) => {
    const p = stageProps(i);
    return { over: p.moment?.graphic === "endOfOver", sponsor: p.sponsor?.cardId ?? null, both: p.moment !== undefined && p.sponsor !== undefined };
  };

  it("never shows two items at once: the over card, then the sponsor, looping, each for its declared hold", async () => {
    vi.useFakeTimers();
    const design = designFor("cricket");
    // The order is the DESIGN's (`breakOrder`), reduced to the two items a break draws here.
    const order = design.breakOrder.filter((k) => k === "over-card" || k === "sponsor");
    expect(order, "premise: cricket draws the over card first").toEqual(["over-card", "sponsor"]);
    expect(design.overCard.holdMs).toBe(OVER_CARD_HOLD_MS);
    const top = breakSponsorOf(CLUB_PREVIEW_SPONSORS)!;
    const i = island("cricket");
    pick(i, "break");
    const seen: string[] = [];
    let observations = 0;
    const look = () => {
      const f = onFrame(i);
      expect(f.both, "R11: never two at once").toBe(false);
      seen.push(f.over ? "over-card" : f.sponsor !== null ? "sponsor" : "nothing");
      observations++;
    };
    look();
    await vi.advanceTimersByTimeAsync(OVER_CARD_HOLD_MS - 1);
    look();
    await vi.advanceTimersByTimeAsync(1);
    look();
    expect(onFrame(i).sponsor, "the sponsor on air is the break's card").toBe(top.id);
    await vi.advanceTimersByTimeAsync(SPONSOR_HOLD_MS_BY_SIZE.minor - 1);
    look();
    await vi.advanceTimersByTimeAsync(1);
    look();
    expect(seen, "over card, over card, sponsor, sponsor, back to the over card (looping)").toEqual(["over-card", "over-card", "sponsor", "sponsor", "over-card"]);
    expect(observations, "anti-vacuity").toBe(5);
  });

  it("prefers-reduced-motion holds the first item: no timer swaps the frame", async () => {
    vi.useFakeTimers();
    motion.reduced = true;
    const i = island("cricket");
    pick(i, "break");
    expect(onFrame(i).over).toBe(true);
    // Past the first item's hold — and NOT a whole number of loops later, where a loop that did run would land back on the first item.
    await vi.advanceTimersByTimeAsync(OVER_CARD_HOLD_MS + 1);
    expect(onFrame(i).over, "still the first item after its hold").toBe(true);
    expect(onFrame(i).sponsor).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * (OVER_CARD_HOLD_MS + SPONSOR_HOLD_MS_BY_SIZE.minor) + OVER_CARD_HOLD_MS + 1);
    expect(onFrame(i).over, "…and after ten loops' worth plus one more hold").toBe(true);
    expect(onFrame(i).sponsor).toBeNull();
    // …the positive pair: the same island without the preference DOES move on (a hold that never moves proves nothing).
    motion.reduced = false;
    const moving = island("cricket");
    pick(moving, "break");
    await vi.advanceTimersByTimeAsync(OVER_CARD_HOLD_MS);
    expect(onFrame(moving).sponsor).not.toBeNull();
  });

  it("leaving Break and coming back starts again at the first item", async () => {
    vi.useFakeTimers();
    const i = island("cricket");
    pick(i, "break");
    await vi.advanceTimersByTimeAsync(OVER_CARD_HOLD_MS);
    expect(onFrame(i).sponsor).not.toBeNull();
    pick(i, "live");
    pick(i, "break");
    expect(onFrame(i).over, "the first item again").toBe(true);
  });

  it("each sport's break draws the items its design declares, in its order, each real: a sweep", () => {
    let checked = 0;
    let breakCards = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      const design = designFor(sport);
      const i = island(sport);
      pick(i, "break");
      const p = stageProps(i);
      // What a break CAN show for this sport: the break card where the design draws one (G4b: football, hockey, ice hockey — and
      // the engine's break state really opened a carded kind), the over card only when the sport's live state closed an over, the
      // sponsor while a card is on stream. The first item on air is the first of the design's order that has something to show.
      const hasOver = statesOf(sport).live.lastClosedOver != null;
      const opened = (statesOf(sport).break.recent ?? []).flatMap((e) => e.derived?.breaksOpened ?? []).map((b) => b.kind);
      const hasBreakCard = design.draws.includes("break-card") && opened.some((k) => design.breakCards.includes(k));
      const first = design.breakOrder.find((k) => (k === "break-card" && hasBreakCard) || (k === "over-card" && hasOver) || k === "sponsor");
      expect(first, `${sport}: the design offers something at a break`).toBeDefined();
      if (first === "break-card") {
        expect(p.moment?.graphic, `${sport}`).toBe("breakCard");
        // The card is drawn over the match AT its break: the snapshot is the break state's (the engine's break open on the wire).
        // The clocked sports hold the engine's timed interval; a set sport's break is a rally boundary (no interval): the proof is the window's own
        // `breaksOpened`, computed above for every sport (`hasBreakCard` needs it).
        if (Object.hasOwn(SET_BREAK_CARDS, sport)) expect(p.snapshot.intermission ?? null, `${sport}: a set sport has no timed interval`).toBeNull();
        else expect(p.snapshot.intermission, `${sport}: the break card's frame holds the engine's open break`).toBeTruthy();
        expect(p.snapshot.recent, `${sport}: the card's frame is the break state's window`).toEqual(statesOf(sport).break.recent);
        breakCards++;
      } else if (first === "over-card") expect(p.moment?.graphic, `${sport}`).toBe("endOfOver");
      else expect(p.sponsor?.cardId, `${sport}`).toBe(breakSponsorOf(CLUB_PREVIEW_SPONSORS)!.id);
      expect(p.moment !== undefined && p.sponsor !== undefined, `${sport}: never two`).toBe(false);
      checked++;
    }
    console.log(`sports whose break was checked: ${checked} (${breakCards} open on a break card)`);
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length);
    expect(breakCards, "football, hockey, ice hockey and the four set sports open on their break card").toBe(["football", "hockey", "icehockey", "tennis", "badminton", "tabletennis", "volleyball"].length);
  });

  it("a break-card sport's break steps break card -> sponsor -> break card, each for its own hold, and never two at once", async () => {
    vi.useFakeTimers();
    let checked = 0;
    for (const sport of ["football", "hockey", "icehockey", "tennis", "badminton", "tabletennis", "volleyball"]) {
      const i = island(sport);
      pick(i, "break");
      expect(stageProps(i).moment?.graphic, `${sport}: the break card first`).toBe("breakCard");
      expect(stageProps(i).sponsor, `${sport}: no sponsor beside the break card`).toBeUndefined();
      await vi.advanceTimersByTimeAsync(BREAK_CARD_HOLD_MS - 1);
      expect(stageProps(i).moment?.graphic, `${sport}: still the card just before its hold ends`).toBe("breakCard");
      await vi.advanceTimersByTimeAsync(1);
      expect(stageProps(i).sponsor?.cardId, `${sport}: the sponsor after the card`).toBe(breakSponsorOf(CLUB_PREVIEW_SPONSORS)!.id);
      expect(stageProps(i).moment, `${sport}: no card beside the sponsor`).toBeUndefined();
      // The sponsor draws on the LIVE frame, not the break's (the card's window is the break state's alone).
      expect(stageProps(i).snapshot.intermission ?? null, `${sport}: the sponsor's frame is the chip's own live state`).toEqual(statesOf(sport).live.intermission ?? null);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(7);
  });

  it("the empty case: nobody on stream → the break draws the over card alone (cricket), the break card alone (football), nothing extra elsewhere", async () => {
    vi.useFakeTimers();
    const cricket = island("cricket", { sponsors: [] });
    pick(cricket, "break");
    expect(onFrame(cricket).over).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * OVER_CARD_HOLD_MS);
    expect(onFrame(cricket).over, "one item is no loop").toBe(true);
    expect(stageProps(cricket).sponsor).toBeUndefined();
    // G4b: football draws a break card whoever sponsors; with nobody on stream it is the break's one item (no loop, no sponsor).
    const football = island("football", { sponsors: [] });
    pick(football, "break");
    expect(stageProps(football).moment?.graphic, "the break card, sponsors or not").toBe("breakCard");
    await vi.advanceTimersByTimeAsync(10 * BREAK_CARD_HOLD_MS);
    expect(stageProps(football).moment?.graphic, "one item is no loop").toBe("breakCard");
    expect(stageProps(football).sponsor).toBeUndefined();
    // A sport on the legacy bug (carrom): no over closed, no break card, no sponsor - a plain frame.
    const carrom = island("carrom", { sponsors: [] });
    pick(carrom, "break");
    expect(stageProps(carrom).moment, "no over closed, no sponsor: a plain frame").toBeUndefined();
    expect(stageProps(carrom).sponsor).toBeUndefined();
    // A set sport draws its break card whoever sponsors (G5b): the break's one item.
    const tennis = island("tennis", { sponsors: [] });
    pick(tennis, "break");
    expect(stageProps(tennis).moment?.graphic, "the set design's break card, sponsors or not").toBe("breakCard");
    expect(stageProps(tennis).sponsor).toBeUndefined();
    expect(frameHtml(carrom), "the stage still draws").toContain('data-testid="ovl-root"');
  });
});

describe("the break's sponsor", () => {
  const cardOf = (tier: SponsorCard["tier"], name: string): SponsorCard => ({ id: `id-${name}`, sponsorId: `id-${name}`, name, logoUrl: null, tier, onStream: true });

  it("breakSponsorOf: the first card that is not the title sponsor (the lockup shows it), else the title, else none", () => {
    const [title, gold, silver] = [cardOf("title", "T"), cardOf("gold", "G"), cardOf("silver", "S")];
    expect(breakSponsorOf([title, gold, silver])).toBe(gold);
    expect(breakSponsorOf([gold, silver])).toBe(gold);
    expect(breakSponsorOf([title])).toBe(title);
    expect(breakSponsorOf([])).toBeNull();
    expect(breakSponsorOf(CLUB_PREVIEW_SPONSORS)?.name, "the club page's sample: Kestrel Tyres, not Northstar").toBe("Kestrel Tyres");
  });

  it("every tier's card draws in the look its tier gives, for every sport — the break stepped to its sponsor the way the timer does", async () => {
    vi.useFakeTimers();
    let checked = 0;
    for (const sport of OVERLAY_SPORT_KEYS) {
      for (const tier of SPONSOR_TIERS) {
        const only = cardOf(tier, `Sponsor ${tier}`);
        const i = island(sport, { sponsors: [only] });
        pick(i, "break");
        // A sport whose live state closed an over opens on the over card, a break-card sport on its break card; the sponsor comes
        // after that first item's declared hold.
        if (stageProps(i).sponsor === undefined) {
          await vi.advanceTimersByTimeAsync(stageProps(i).moment?.graphic === "breakCard" ? BREAK_CARD_HOLD_MS : OVER_CARD_HOLD_MS);
        }
        const p = stageProps(i);
        expect(p.sponsor?.cardId, `${sport} × ${tier}: the sponsor is on air`).toBe(only.id);
        const html = frameHtml(i);
        expect(html, `${sport} × ${tier}`).toContain(`data-testid="ovl-sponsor-card" data-style="${SPONSOR_STYLE_BY_TIER[tier]}"`);
        expect(html, `${sport} × ${tier}: the card's tier`).toContain(`data-tier="${tier}"`);
        checked++;
      }
    }
    console.log(`sport × tier break banners checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(OVERLAY_SPORT_KEYS.length * SPONSOR_TIERS.length);
  });

  it("cricket: after the over card the sponsor draws in its tier's look, and the title card rides as the lockup", async () => {
    vi.useFakeTimers();
    const i = island("cricket");
    pick(i, "break");
    await vi.advanceTimersByTimeAsync(OVER_CARD_HOLD_MS);
    const html = frameHtml(i);
    const top = breakSponsorOf(CLUB_PREVIEW_SPONSORS)!;
    expect(html, "the break banner names the sponsor").toContain(top.name);
    expect(html).toContain(`data-testid="ovl-sponsor-card" data-style="${SPONSOR_STYLE_BY_TIER[top.tier]}"`);
    expect(html, "no title kicker on a gold card").not.toContain('data-testid="cricket-sponsor-kicker"');
    const title = CLUB_PREVIEW_SPONSORS.find((c) => c.tier === "title")!;
    expect(html, "the title sponsor's lockup is on").toContain('data-testid="ovl-title-lockup"');
    expect(html).toContain(title.name);
  });
});

describe("the footer line (I5-6): one line per surface, handed in, never decided by the card", () => {
  const html = (node: ReactElement) => renderToStaticMarkup(<DictProvider dict={messages as unknown as Dict} locale="en">{node}</DictProvider>);

  /** The text a person reads: tags and React's text-separator comments gone. */
  const readable = (markup: string) => markup.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, "");

  it("given the panel's sponsors line: no on-stream sponsor → the noSponsors hint and no Break sponsor; one → the hint, and the Break banner names it; no sample note", async () => {
    vi.useFakeTimers();
    const linkText = m("stream.overlayPreview.sponsorsLink");
    // none on stream: the sentence that says to add one, the link inside it, to the org's Sponsors page
    const none = island("cricket", { sponsors: [], footer: <SponsorsHint orgSlug="acme" hasSponsors={false} /> });
    const hintNone = html(<SponsorsHint orgSlug="acme" hasSponsors={false} />);
    expect(hintNone).toContain('data-testid="overlay-preview-sponsors"');
    expect(hintNone).toContain('data-has-sponsors="no"');
    expect(esc(readable(hintNone))).toBe(esc(m("stream.overlayPreview.noSponsors", { link: linkText })));
    expect(hintNone, "the link goes to the org's Sponsors page").toContain('href="/o/acme/sponsors"');
    expect(hintNone).toContain('data-testid="overlay-preview-sponsors-link"');
    // one on stream: the other sentence, and the break banner names the sponsor
    const one: SponsorCard = { id: "k1", sponsorId: "k1", name: "Kestrel Tyres", logoUrl: null, tier: "gold", onStream: true };
    const hintOne = html(<SponsorsHint orgSlug="acme" hasSponsors />);
    expect(hintOne).toContain('data-has-sponsors="yes"');
    expect(esc(readable(hintOne))).toBe(esc(m("stream.overlayPreview.sponsors", { link: linkText })));
    expect(m("stream.overlayPreview.sponsors"), "the two sentences differ, so a swapped branch is visible").not.toBe(m("stream.overlayPreview.noSponsors"));
    expect(hintOne, "never the sample note").not.toContain('data-testid="overlay-preview-sample"');
    const withOne = island("cricket", { sponsors: [one] });
    pick(withOne, "break");
    await vi.advanceTimersByTimeAsync(OVER_CARD_HOLD_MS);
    expect(frameHtml(withOne), "the Break banner names the on-stream sponsor").toContain("Kestrel Tyres");
    // …and with none on stream, the break never reaches a sponsor
    pick(none, "break");
    await vi.advanceTimersByTimeAsync(5 * (OVER_CARD_HOLD_MS + SPONSOR_HOLD_MS_BY_SIZE.minor));
    expect(stageProps(none).sponsor).toBeUndefined();
    expect(frameHtml(none)).not.toContain('data-testid="ovl-sponsor-card"');
  });

  it("given the club page's sample line: the note, the Break banner names a CLUB_PREVIEW_SPONSORS sponsor, no hint", async () => {
    vi.useFakeTimers();
    const note = html(<SampleNote />);
    expect(note).toContain('data-testid="overlay-preview-sample"');
    expect(note).toContain(esc(m("streaming.club.preview.sample")));
    expect(note, "never the sponsors hint").not.toContain('data-testid="overlay-preview-sponsors"');
    const i = island("cricket", { footer: <SampleNote /> });
    const footer = i.tree().find((e) => e.type === SampleNote);
    expect(footer, "the card draws the footer it was handed").toBeDefined();
    expect(i.tree().find((e) => e.type === SponsorsHint), "…and no other").toBeUndefined();
    pick(i, "break");
    await vi.advanceTimersByTimeAsync(OVER_CARD_HOLD_MS);
    const names = CLUB_PREVIEW_SPONSORS.map((c) => c.name);
    const aired = names.filter((n) => frameHtml(i).includes(n));
    expect(aired, "a sample sponsor is on the banner").toContain(breakSponsorOf(CLUB_PREVIEW_SPONSORS)!.name);
  });

  it("the card draws exactly the footer it is given — and nothing when given none", () => {
    expect(island("cricket", { footer: null }).tree().find((e) => e.type === SampleNote || e.type === SponsorsHint)).toBeUndefined();
    expect(island("cricket", { footer: <SponsorsHint orgSlug="a" hasSponsors /> }).tree().filter((e) => e.type === SponsorsHint)).toHaveLength(1);
  });
});

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
