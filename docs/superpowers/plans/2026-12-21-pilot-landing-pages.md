# Pilot Landing Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A marketing page per sport at `/[lang]/pilot/<sport>` (badminton first; cricket, football, ice hockey from the same template) that walks one event day in silent product clips and ends in one action, Sign up free.

**Architecture:** One dynamic route renders a shared template from a per-sport data object in `src/lib/pilot.ts`; copy lives in the four `marketing` dictionaries under `pilot.*`. Each moment's clip is its own small client player (poster first, plays only on screen, still for reduced motion). A sport is routable, in the sitemap and in `llms.txt` only when its data says `live: true`.

**Tech Stack:** Next.js app router (this repo's version: read `node_modules/next/dist/docs/` before writing route code), React server components plus one client component, the house `mkp-` marketing CSS, vitest (node), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-pilot-badminton-landing-design.md`. Mock (layout and wording only): `~/seazn-artifacts/2026-12-21_pilot-badminton-landing_plb21a01/` (`option-b.html` is badminton; `pilot-<sport>.html` the others; `lp.css`). Build with the house theme, not the mock's colours.

## Global Constraints

- Work in the worktree `/Users/ashokhein/github/seazn.club-worktrees/pilot-landing`, branch `feat/pilot-badminton-landing`. Prefix every command with `cd <abs path> &&` in the same call.
- **Tests: happy path only (owner, 2026-12-21).** No mutation cases, no edge sweeps. Existing tests must still pass.
- Never run a bare build. `~/.claude/skills/seazn-local-env/scripts/seazn-env.sh rebuild --label pilot`, in the background. Never the full vitest or e2e suite; only the paths named in each task.
- Judge vitest from `--reporter=json --outputFile=<file>` (`numPassedTests`/`numTotalTests`, and `.testResults[].name` under this worktree), run from `apps/web`.
- All copy in `src/dictionaries/{en,fr,es,nl}/marketing.json`, flat keys. After adding keys: `npm run i18n:gen-keys` then `npm run i18n:check` (repo root).
- Copy rules: never "tournament software"; no price on the page; no country named; say "Seazn Sports"; offline scoring is claimed for the Seazn app only, and never on the ice hockey page.
- Offer values, verbatim: Pro free for **6 months**; unlimited live streaming with live remote scoring free until **31 December 2027**. They live in ONE constant, never typed into a dictionary string.
- Meta: title at most 60 characters, description 70 to 160, per language.
- Real product media only. A moment whose clip is not ready ships a real still of that screen, never a picture from another sport or screen.
- UI verified by screenshot at 320, 768 and 1280 with no horizontal page scroll.
- Not in the nav or footer menus. No link from spectator pages.
- Commit per task. Do not push or open a PR until the owner says so.

## Review Focus

- **A visitor who prefers reduced motion:** no clip starts by itself; each shows its poster and a Play button. Pinned in Task 2.
- **An unknown or not-yet-live sport** (`/en/pilot/darts`, `/en/pilot/cricket` before its clips land): 404, and absent from the sitemap and `llms.txt`. Pinned in Tasks 3 and 4.
- **A long translated headline at 320px** (French and Dutch run longest): wraps, no horizontal scroll. Pinned in Task 5 by running the width check in `fr` as well as `en`.
- **A visitor who is already signed in** taps Sign up free: the link still goes to `/login?tab=signup…`, and the login page sends a signed-in user on to the dashboard. Not tested; say so in the PR body.
- **A clip that fails to load** (slow hall wifi): the poster stays, the text beside it still carries the meaning. Covered by the poster-first player in Task 2; no separate test.

---

### Task 1: Per-sport data and media

**Files:**
- Create: `apps/web/src/lib/pilot.ts`
- Create: `apps/web/public/media/pilot/badminton/` (mp4 clips and `.webp` posters, copied from the mock folder's `video/` and `img/`)
- Test: `apps/web/src/lib/__tests__/pilot.test.ts`

**Interfaces:**
- Produces:

```ts
export type PilotSportKey = "badminton" | "cricket" | "football" | "icehockey";
export type PilotFrame = "phone" | "web";
export interface PilotMedia { kind: "clip" | "still"; file: string; width: number; height: number; frame: PilotFrame }
export interface PilotMoment { id: string; bullets: number; media: PilotMedia }
export interface PilotSport { key: PilotSportKey; slug: string; live: boolean; moments: PilotMoment[]; faq: string[] }
export const PILOT_OFFER: { proMonths: 6; streamingUntil: "2027-12-31" };
export const PILOT_SPORTS: Record<PilotSportKey, PilotSport>;
export function pilotBySlug(slug: string): PilotSport | undefined;   // live sports only
export function livePilotSlugs(): string[];
export function pilotMediaSrc(sport: PilotSportKey, m: PilotMedia): { video?: string; poster: string };
export const PILOT_SIGNUP_HREF = "/login?tab=signup&utm_source=pilot&utm_medium=landing&utm_campaign=pilot";
```

- `slug` is `ice-hockey` for `icehockey`, the key otherwise. Media paths are `/media/pilot/<key>/<file>.mp4` and `/media/pilot/<key>/<file>.webp` (a clip's poster shares its file name; a still has only the `.webp`). The folder is `public/media/pilot/`, NOT `public/pilot/`: `/pilot/` becomes a locale-prefixed route in Task 4 and assets under it would be rewritten.
- Badminton moments, in order, with `id` / file / frame: `create` / `set-up` / web (copy `set-up.mp4` and its poster from `public/affiliates/kit/`); `entrants` / `entrants-draw` / web; `schedule` / `schedule` / web; `score` / `badminton-scoring` / phone; `umpire` / `umpire-qr` / web; `follow` / `public-page` / phone; `stream` / `stream-score` / web (1560x878; the score box is small in the frame, so this moment gets the full content width on desktop instead of the half-width slot); `after` / `badminton-3-after` / phone, `kind: "still"`. `bullets` per moment: 2, 2, 0, 2, 1, 0, 0, 0. `faq` ids: `free`, `scoring`, `phones`, `accounts`, `after`.
- `live: true` for badminton only. Cricket, football and ice hockey entries exist with `live: false` and `moments: []` until Tasks 7 to 9.

- [ ] **Step 1: Write the failing test** in `pilot.test.ts`:

```ts
it("badminton is live and resolves by slug", () => {
  expect(pilotBySlug("badminton")?.key).toBe("badminton");
  expect(livePilotSlugs()).toEqual(["badminton"]);
});
it("a sport that is not live does not resolve", () => {
  expect(pilotBySlug("cricket")).toBeUndefined();
  expect(pilotBySlug("darts")).toBeUndefined();
});
it("every live moment's files exist and each poster is the declared size", async () => {
  let checked = 0;
  for (const slug of livePilotSlugs()) {
    const sport = pilotBySlug(slug)!;
    for (const m of sport.moments) {
      const { video, poster } = pilotMediaSrc(sport.key, m.media);
      const meta = await sharp(path.join(PUBLIC, poster)).metadata();
      expect([meta.width, meta.height]).toEqual([m.media.width, m.media.height]);
      if (m.media.kind === "clip") expect(existsSync(path.join(PUBLIC, video!))).toBe(true);
      checked++;
    }
  }
  expect(checked).toBe(8);
});
```

- [ ] **Step 2: Run it, expect FAIL** (module not found): `cd apps/web && npx vitest run src/lib/__tests__/pilot.test.ts --reporter=json --outputFile=/tmp/pilot-t1.json`
- [ ] **Step 3: Copy the media, then write `pilot.ts`** to the interface above. Read each poster's real pixel size with `sharp` or `ffprobe` and declare it; do not guess.
- [ ] **Step 4: Run it, expect 3 of 3 passed.**
- [ ] **Step 5: Commit** `feat(pilot): per-sport pilot data and badminton media`

### Task 2: The clip player and the page parts

**Files:**
- Create: `apps/web/src/components/marketing/pilot/pilot-clip.tsx` (client)
- Create: `apps/web/src/components/marketing/pilot/pilot-parts.tsx` (server)
- Create: `apps/web/src/components/marketing/pilot/pilot-signup-link.tsx` (client)
- Create: `apps/web/src/components/marketing/pilot/pilot.css` (prefix `plt-`)
- Modify: `apps/web/src/lib/analytics-events.ts:12` (add `PILOT_SIGNUP_CLICKED: "pilot_signup_clicked"` to `EVENTS`)
- Test: `apps/web/src/components/marketing/pilot/__tests__/pilot-parts.test.tsx`

**Interfaces:**
- Consumes: Task 1's `PilotMoment`, `PilotMedia`, `pilotMediaSrc`, `PILOT_SIGNUP_HREF`. Existing: `Questions({title, items})` and `Accent({text})` from `src/components/marketing/product/parts.tsx`; `track`, `EVENTS`.
- Produces:

```tsx
export function PilotClip(p: { video: string; poster: string; width: number; height: number; frame: PilotFrame; alt: string; labels: { play: string; pause: string } }): JSX.Element;
export function PilotStill(p: { poster: string; width: number; height: number; frame: PilotFrame; alt: string }): JSX.Element;
export function PilotSignupLink(p: { sport: PilotSportKey; placement: "ticket" | "closing" | "bar"; className: string; children: React.ReactNode }): JSX.Element;
export function PilotHero(p: { eyebrow: string; title: string; lede: string; jump: string; children: React.ReactNode }): JSX.Element;      // children = the ticket
export function PilotTicket(p: { title: string; gives: { line: string; note?: string }[]; asks: { line: string; note?: string }[]; cta: React.ReactNode; after: React.ReactNode }): JSX.Element;
export function PilotDay(p: { title: string; sub: string; children: React.ReactNode }): JSX.Element;
export function PilotMomentRow(p: { when: string; title: string; body: string; bullets: string[]; media: React.ReactNode }): JSX.Element;
export function PilotStickyBar(p: { line: string; cta: React.ReactNode }): JSX.Element;   // md:hidden
```

- `PilotClip` behaviour, lifted from `affiliate-kit/clip-player.tsx` (reduced motion :28-48, IntersectionObserver at 0.35 :54-60, ready and poster :63-99, play and pause :68-102): the poster `<img>` shows until the video is ready; the video is `muted loop playsInline preload="none"` and plays only while on screen; with `prefers-reduced-motion: reduce` it stays still until the visitor presses Play; one Play/Pause button with the label as its accessible name. Do not change `clip-player.tsx`.
- `PilotSignupLink` renders `<a href={PILOT_SIGNUP_HREF + "-" + sport}>` (so the campaign reads `pilot-badminton`) and calls `track(EVENTS.PILOT_SIGNUP_CLICKED, { sport, placement })` on click.
- Layout follows the mock's `.hero-grid`, `.ticket`, `.day`, `.slot`, `.shot`, `.sticky` rules in `lp.css`, rebuilt on the house tokens (`--mk-night`, `--mk-lime`, `.mk-display`, the `mkp-` button classes). Desktop: text and media side by side, alternating; below `md`: stacked with the rail on the left. Phone-frame media is capped near 250px wide. Every text column needs `min-w-0`.
- `data-testid`s: `pilot-ticket`, `pilot-signup-ticket`, `pilot-signup-closing`, `pilot-signup-bar`, `pilot-moment` (one per row), `pilot-clip`.

- [ ] **Step 1: Write the failing test** (render to static markup, as `product/__tests__/parts.test.tsx` does):

```tsx
it("a moment row renders its when, title, bullets and media", () => {
  const html = render(<PilotMomentRow when="First serve" title="A volunteer scores on a phone" body="Tap the side." bullets={["Undo", "No signal"]} media={<PilotStill poster="/p.webp" width={720} height={1438} frame="phone" alt="pad" />} />);
  expect(html).toContain("First serve");
  expect(html.match(/<li/g)?.length).toBe(2);
  expect(html).toContain('src="/p.webp"');
});
it("a clip is server-rendered as its poster, with no autoplay attribute", () => {
  const html = render(<PilotClip video="/v.mp4" poster="/p.webp" width={1560} height={1080} frame="web" alt="x" labels={{ play: "Play", pause: "Pause" }} />);
  expect(html).toContain('<img');
  expect(html).not.toMatch(/autoplay/i);
});
it("the sign-up link carries the sport in its campaign", () => {
  const html = render(<PilotSignupLink sport="badminton" placement="ticket" className="x">Sign up free</PilotSignupLink>);
  expect(html).toContain('href="/login?tab=signup&amp;utm_source=pilot&amp;utm_medium=landing&amp;utm_campaign=pilot-badminton"');
});
```

- [ ] **Step 2: Run, expect FAIL.** `cd apps/web && npx vitest run src/components/marketing/pilot --reporter=json --outputFile=/tmp/pilot-t2.json`
- [ ] **Step 3: Implement the four files and the event.** Use the `frontend-design` skill for the CSS.
- [ ] **Step 4: Run, expect 3 of 3 passed.**
- [ ] **Step 5: Commit** `feat(pilot): clip player, page parts and tracked sign-up link`

### Task 3: The route and the badminton copy, four languages

**Files:**
- Create: `apps/web/src/app/[lang]/(marketing)/pilot/[sport]/page.tsx`
- Modify: `apps/web/src/dictionaries/{en,fr,es,nl}/marketing.json` (add `pilot.shared.*` and `pilot.badminton.*`)
- Regenerate: `apps/web/src/lib/i18n-keys.ts`
- Test: `apps/web/src/app/[lang]/(marketing)/pilot/__tests__/pilot-page.test.tsx`

**Interfaces:**
- Consumes: Tasks 1 and 2. Existing: `hasLocale`, `getDictionary(lang, "marketing")`, `t(dict, key, vars)`, `marketingMeta({lang, path, title, description})` (`src/lib/seo-meta.ts:41`), `MarketingShell` (`variant="night-scroll" lang auth="client"`), `contactHref("other")` (`src/lib/contact.ts:27`). Copy the page skeleton from `product/remote-scoring/page.tsx`.
- Produces: the route. `generateStaticParams` returns `livePilotSlugs()` for each locale. `pilotBySlug(sport)` undefined, or a bad locale, calls `notFound()`.
- Dictionary keys. Shared: `pilot.shared.ticket.title`, `.give.pro` (vars `{months}`), `.give.streaming` (`{until}`), `.give.streaming.note`, `.give.setup`, `.ask.story`, `.ask.story.note`, `.cta`, `.after` (contains the words that become the support link: split as `.after.before`, `.after.link`, `.after.after`), `.jump`, `.day.sub`, `.clip.play`, `.clip.pause`, `.faq.title`, `.faq.free.q/.a` (`{months}`, `{until}`), `.faq.accounts.q/.a`, `.faq.after.q/.a` (`{months}`, `{until}`), `.closing.title`, `.closing.sub`, `.bar` (`{months}`). Per sport: `pilot.badminton.meta.title`, `.meta.description`, `.eyebrow`, `.h1` (uses `*lime*` for `Accent`), `.lede` (`{months}`), `.day.title`, `.moment.<id>.when/.title/.body/.alt`, `.moment.<id>.bullet.<n>`, `.faq.scoring.q/.a`, `.faq.phones.q/.a`.
- English text: take it from the mock's `option-b.html` as it stands, with these fixed points: the line under the button is "After you sign up, message support with your event date to claim the offer. A person answers."; no "No card"; `{until}` is formatted with `Intl.DateTimeFormat(lang, { dateStyle: "long" })` from `PILOT_OFFER.streamingUntil`. French, Spanish and Dutch are written as natural copy, not word for word.
- Only claims the spec marks PROVEN may appear. Drive the local server (label `pilot`) to check any other sentence before keeping it; drop what you cannot show.

- [ ] **Step 1: Write the failing test** (call the page function for `{ lang: "en", sport: "badminton" }`, render to markup):

```tsx
it("renders the badminton pilot in English", async () => {
  const html = await renderPage("en", "badminton");
  expect(html).toContain("Pro free for 6 months");
  expect(html).toContain("31 December 2027");
  expect(html.match(/data-testid="pilot-moment"/g)?.length).toBe(8);
  expect(html.match(/data-testid="pilot-signup-/g)?.length).toBe(3);
  expect(html).toContain('"@type":"FAQPage"');
  expect(html).not.toMatch(/tournament software/i);
});
it("every language has its own headline", async () => {
  const heads = await Promise.all(["en", "fr", "es", "nl"].map(async (l) => h1Of(await renderPage(l, "badminton"))));
  expect(new Set(heads).size).toBe(4);
});
it("an unknown sport is a 404", async () => {
  await expect(renderPage("en", "darts")).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
});
```

- [ ] **Step 2: Run, expect FAIL.** `cd apps/web && npx vitest run "src/app/[lang]/(marketing)/pilot" --reporter=json --outputFile=/tmp/pilot-t3.json`
- [ ] **Step 3: Add the keys to all four dictionaries, run `npm run i18n:gen-keys`, write the page.**
- [ ] **Step 4: Run, expect 3 of 3 passed. Then `npm run i18n:check` from the repo root, expect no missing keys.**
- [ ] **Step 5: Commit** `feat(pilot): badminton pilot page in four languages`

### Task 4: Make the route reachable and listed

**Files:**
- Modify: `apps/web/src/proxy.ts:380` (add `"/pilot/"` to `MARKETING_PREFIXED`)
- Modify: `apps/web/src/__tests__/proxy-i18n.test.ts:91` and `:120` (add `/pilot/badminton` to the path lists)
- Modify: `apps/web/src/app/sitemap.ts:70-90` (one `marketing("/pilot/" + slug)` entry per `livePilotSlugs()`)
- Modify: `apps/web/src/server/llms-txt.ts:37-53` (the same pages; `src/app/llms.txt/__tests__/route.test.ts:105` demands equality with the sitemap)
- Modify: `scripts/smoke/suites/marketing.ts` (one check, pattern at `:64-68`: `/en/pilot/badminton` answers 200 and contains `data-testid="pilot-ticket"`)

- [ ] **Step 1: Add `/pilot/badminton` to the two proxy test lists and run** `cd apps/web && npx vitest run src/__tests__/proxy-i18n.test.ts --reporter=json --outputFile=/tmp/pilot-t4.json`. Expect FAIL on the new path.
- [ ] **Step 2: Edit `proxy.ts`, `sitemap.ts`, `llms-txt.ts`, the smoke suite.**
- [ ] **Step 3: Run** `npx vitest run src/__tests__/proxy-i18n.test.ts src/app/llms.txt src/app/__tests__ --reporter=json --outputFile=/tmp/pilot-t4.json` (the sitemap and llms tests live there; confirm by `.testResults[].name`). Expect all passed.
- [ ] **Step 4: Commit** `feat(pilot): route the pilot pages and list them in the sitemap and llms.txt`

### Task 5: Browser check

**Files:**
- Create: `apps/web/e2e/marketing-pilot.spec.ts` (precedent: `e2e/marketing-part4.spec.ts`)
- Modify: `apps/web/e2e/mobile/setup-fixture.spec.ts:553-588` (add `/en/pilot/badminton` to the `routes` array)

- [ ] **Step 1: Write the spec.** For `en` and `fr`, at 320, 768 and 1280: open `/<lang>/pilot/badminton`; `document.documentElement.scrollWidth <= clientWidth`; 8 `pilot-moment` rows attached; `pilot-signup-ticket` visible with an `href` that starts `/login?tab=signup`; at 320 `pilot-signup-bar` is visible and at 1280 it is not. One more test at 1280: scroll the first `pilot-clip` into view and poll until its `<video>` has `currentTime > 0`. One with `reducedMotion: "reduce"`: after scrolling, `currentTime` stays 0 and a button named Play is visible.
- [ ] **Step 2: Rebuild and run.** `seazn-env.sh rebuild --label pilot` (background, wait for it), then `cd apps/web && eval "$(seazn-env.sh env --label pilot)" && PLAYWRIGHT_BASE=http://localhost:<port> OPENROUTER_API_KEY= npx playwright test e2e/marketing-pilot.spec.ts`. Expect all passed. Then the mobile file that holds the `routes` array: `npx playwright test e2e/mobile/setup-fixture.spec.ts` (all of it; it is serial).
- [ ] **Step 3: Take the sign-off screenshots** at 320, 768 and 1280 for `en` into `~/seazn-artifacts/2026-12-21_pilot-landing-build_<id8>/`, add an `index.html` that shows them beside the mock, run `python3 ~/seazn-artifacts/.regen-index.py`. Confirm the three images exist and differ.
- [ ] **Step 4: Commit** `test(pilot): browser check for the badminton pilot page`

### Task 6: Company line in the marketing footer

**Files:**
- Create: `apps/web/src/lib/company.ts` (`export const COMPANY = { name: "ONRYDE UK LTD", number: "14072563", office: "82a James Carter Road, Mildenhall, Bury St. Edmunds, England, IP28 7DE" } as const`)
- Modify: `apps/web/src/components/marketing-footer.tsx` (one small line under the columns)
- Modify: the four `marketing.json` (`footer.company`, vars `{name}`, `{number}`, `{office}`)
- Test: extend the existing footer test with one assertion that the rendered footer contains `14072563`.

**BLOCKED until the owner confirms two things:** the place of registration wording ("registered in England and Wales") and the contact email for the line. Build the line with name, number and office; add the two when confirmed. If still unconfirmed at PR time, ship without them and say so in the PR body.

- [ ] **Step 1: failing assertion. Step 2: implement. Step 3: run the footer test file. Step 4: commit** `feat(marketing): company details line in the footer`

### Tasks 7, 8, 9: Cricket, football, ice hockey

One task per sport, each the same shape. UNBLOCKED 2026-12-22: the clips are recorded (mock folder, `video/<sport>-<clip>.mp4`, posters `img/poster-<sport>-<clip>.webp`) and the owner approved the mocks. Exception: `icehockey-pad-goal.mp4` picks "Power play" with no penalty running; the ice hockey `score` moment ships the still `poster-icehockey-pad-goal.webp` only if that frame does not show the chip, otherwise `icehockey-pad-final.webp`, until a retake exists. The mock pages' text is the approved English copy.

**Files (per sport):**
- Modify: `apps/web/src/lib/pilot.ts` (fill `moments` and `faq`, set `live: true`)
- Create: `apps/web/public/media/pilot/<key>/`
- Modify: the four `marketing.json` (`pilot.<key>.*`), regenerate keys
- Modify: `pilot.test.ts` (`livePilotSlugs()` expectation and the `checked` count), `pilot-page.test.tsx` (one render test for the sport), `proxy-i18n.test.ts` lists, smoke suite, `e2e/marketing-pilot.spec.ts` (add the slug to its page list)

**Per-sport facts:**
- Moments follow the sport's mock page (`pilot-cricket.html`, `pilot-football.html`, `pilot-icehockey.html`): nine each, the badminton eight plus one of its own (cricket `toss`, football `subs`, ice hockey `penalty`).
- Ice hockey: slug `ice-hockey`; scoring is "in the phone browser"; no Seazn app claim, no offline claim, and its `phones` answer says it needs a connection.
- Prove before keeping: cricket "T20, one-day, or a league with playoffs"; football "halves or quarters, your match length"; ice hockey "19 infractions by name".

- [ ] **Step 1: update the tests to expect the sport. Step 2: run, expect FAIL. Step 3: add media, data and copy. Step 4: run the Task 1, 3 and 4 test paths plus `npm run i18n:check`, expect all passed. Step 5: rebuild, run `e2e/marketing-pilot.spec.ts`, take the three-width screenshots. Step 6: commit** `feat(pilot): <sport> pilot page`

### Task 10: Before the PR

- [ ] Load `.claude/skills/docs-follow-product/SKILL.md`. Expected outcome: a new page, so help and blog are unaffected; write that line for the PR body, plus "Found, not fixed" with the product issues seen while recording (imported entrants not in CSV order; US-style dates on the schedule for a London org; "nothing left to improve · nothing moved" after placing 28 matches; "Placed 28 fixture(s)."; the public singles table headed "TEAM").
- [ ] `seazn-env.sh gate --label pilot` (lint and typecheck for changed packages). Read the `Cached:` line and the problem count, not the exit code.
- [ ] Dispatch the `reviewer` agent on the whole branch diff. Fix what it finds.
- [ ] Per-screen verdicts from the owner on the sign-off page, then ask for the go to push and open ONE PR. The PR body states: tests are happy path by the owner's ruling; the signed-in sign-up path is untested; which sports are live; anything shipped as a still.
