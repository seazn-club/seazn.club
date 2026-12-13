// Shared state and helpers (pass/fail counters, check, sessions, the HTTP helpers, tag): see the header of that file.
import { BASE, check, newSession, signIn, tag, v1, v1data } from "../harness.ts";

/**
 * The hall TV slideshow (plan 2026-12-08, Task 7), over real HTTP against a live prod build: the competition's slideshow link, made by its
 * organiser and opened by a TV that is not signed in. One counted check per state that owes one:
 *
 *  1. Show on a TV: a slideshow link is made (201), idempotent (a second create answers the same link, 200), and its address answers the
 *     CHANNEL to a TV with no cookie: on air, both divisions, no scoring path anywhere in the answer.
 *  2. The ticks: one division ticked is the only deck the TV reads next; an empty list is refused (400) and changes nothing; every division
 *     ticked is stored as all (`null`), which also shows a division added later.
 *  3. The language: `?lang=es` on the poll answers in Spanish, with none the organisation's own (English), and a language the product does
 *     not ship is the organisation's own, not an error.
 *  4. Regenerate and Revoke: the old code, and then the revoked one, answer the neutral "unavailable" screen, byte for byte what a code that
 *     never existed answers (no oracle), and its page is the same 404.
 *
 * Own fresh owner (Community; nothing here is plan-gated); keyless. Every check is counted, and a run that checked nothing fails.
 * SMOKE_ONLY=tvSlideshow runs it alone (SELECTABLE_SUITES).
 */
export async function tvSlideshowSuite(): Promise<void> {
  const EXPECTED_CHECKS = 13;
  let checked = 0;
  const tvCheck = (label: string, cond: boolean) => {
    checked++;
    check(label, cond);
  };

  const owner = newSession();
  await signIn(owner, `delivered+tvss_${tag}@resend.dev`);
  const comp = v1data<{ id: string }>(
    await v1(owner, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `TV Slideshow ${tag}`, visibility: "private" }),
  );
  /** A badminton league of four, generated and STARTED: a division that is still being set up is not on air, so the channel would leave it out. */
  const division = async (name: string) => {
    const id = v1data<{ id: string }>(
      await v1(owner, `/api/v1/competitions/${comp.id}/divisions`, "POST", { name, sport_key: "badminton", variant_key: "bwf", config: {} }),
    ).id;
    await v1(
      owner,
      `/api/v1/divisions/${id}/entrants`,
      "POST",
      Array.from({ length: 4 }, (_, i) => ({ kind: "individual", display_name: `${name} P${i + 1}`, seed: i + 1 })),
    );
    const stage = v1data<{ id: string }>(await v1(owner, `/api/v1/divisions/${id}/stages`, "POST", { seq: 1, kind: "league", name: "League", config: {} }));
    await v1(owner, `/api/v1/stages/${stage.id}/generate`, "POST");
    const started = await v1(owner, `/api/v1/divisions/${id}/start`, "POST");
    if (started.status >= 300) throw new Error(`tv slideshow: division ${name} did not start (${started.status})`);
    return id;
  };
  const a = await division(`Alpha ${tag}`);
  const b = await division(`Bravo ${tag}`);

  type Wire = { ok: boolean; data?: { view: { state: string; locale?: string; divisions?: { divisionId: string }[]; [k: string]: unknown }; scoring: unknown; serverTime: string } };
  /** What a TV with no cookie is answered by the poll. */
  const poll = async (code: string, query = ""): Promise<{ status: number; body: Wire; text: string }> => {
    const res = await v1(newSession(), `/api/tv/${code}/view${query}`);
    return { status: res.status, body: res.json as unknown as Wire, text: JSON.stringify(res.json) };
  };
  const deckIds = (w: Wire) => (w.data?.view.divisions ?? []).map((d) => d.divisionId).sort();

  // 1. Show on a TV.
  const made = await v1(owner, `/api/v1/competitions/${comp.id}/tv-links`, "POST", { kind: "slideshow" });
  const link = v1data<{ id: string; code: string; kind: string; scoring_qr: boolean }>(made);
  tvCheck("tv slideshow: Show on a TV makes a slideshow link (201) with no scoring switch on", made.status === 201 && link.kind === "slideshow" && link.scoring_qr === false);
  const again = await v1(owner, `/api/v1/competitions/${comp.id}/tv-links`, "POST", { kind: "slideshow" });
  tvCheck("tv slideshow: a second Show on a TV answers the same link (200, same code)", again.status === 200 && v1data<{ code: string }>(again).code === link.code);
  const first = await poll(link.code);
  tvCheck(
    "tv slideshow: a TV with no cookie is answered the channel: on air, both divisions, no scoring link",
    first.status === 200 && first.body.data?.view.state === "on_air" && first.body.data.scoring === null && deckIds(first.body).join() === [a, b].sort().join(),
  );
  tvCheck("tv slideshow: no scoring path anywhere in the answer", !/\/score\/|dl_[A-Za-z0-9]/.test(first.text));

  // 2. The ticks.
  const ticked = await v1(owner, `/api/v1/competitions/${comp.id}/tv-links/${link.id}`, "PATCH", { division_ids: [a] });
  tvCheck(
    "tv slideshow: ticking one division answers the stored ticks",
    ticked.status === 200 && JSON.stringify(v1data<{ division_ids: string[] | null }>(ticked).division_ids) === JSON.stringify([a]),
  );
  tvCheck("tv slideshow: the TV's next read holds only the ticked division", deckIds((await poll(link.code)).body).join() === a);
  const empty = await v1(owner, `/api/v1/competitions/${comp.id}/tv-links/${link.id}`, "PATCH", { division_ids: [] });
  tvCheck(
    "tv slideshow: an empty list is refused (400) and the ticks stay as they were",
    empty.status === 400 && deckIds((await poll(link.code)).body).join() === a,
  );
  const all = await v1(owner, `/api/v1/competitions/${comp.id}/tv-links/${link.id}`, "PATCH", { division_ids: [a, b] });
  tvCheck(
    "tv slideshow: every division ticked is stored as all (null), so a later division shows too",
    all.status === 200 && v1data<{ division_ids: string[] | null }>(all).division_ids === null && deckIds((await poll(link.code)).body).join() === [a, b].sort().join(),
  );

  // 3. The language.
  const es = await poll(link.code, "?lang=es");
  const plain = await poll(link.code);
  const odd = await poll(link.code, "?lang=klingon");
  tvCheck(
    "tv slideshow: ?lang=es answers in Spanish, none the organisation's own (English), a language not shipped is not an error",
    es.body.data?.view.locale === "es" && plain.body.data?.view.locale === "en" && odd.status === 200 && odd.body.data?.view.locale === "en",
  );

  // 4. Revoke, and the neutral answer.
  const stranger = await poll("ZZZZZZZZ");
  const regenerated = await v1(owner, `/api/v1/competitions/${comp.id}/tv-links/${link.id}/regenerate`, "POST");
  const next = v1data<{ id: string; code: string }>(regenerated);
  const replaced = await poll(link.code);
  tvCheck(
    "tv slideshow: Regenerate retires the old code, which answers the neutral screen byte for byte (a code that never existed), and the new code opens the channel",
    regenerated.status === 201 &&
      replaced.body.data?.view.state === "unavailable" &&
      JSON.stringify(replaced.body.data.view) === JSON.stringify(stranger.body.data?.view) &&
      (await poll(next.code)).body.data?.view.state === "on_air",
  );
  const revoked = await v1(owner, `/api/v1/competitions/${comp.id}/tv-links/${next.id}`, "DELETE");
  const gone = await poll(next.code);
  tvCheck(
    "tv slideshow: Revoke answers the neutral screen, byte for byte a code that never existed",
    revoked.status === 204 && gone.body.data?.view.state === "unavailable" && JSON.stringify(gone.body.data.view) === JSON.stringify(stranger.body.data?.view),
  );
  tvCheck("tv slideshow: the neutral answer names nothing of the competition (no id, no division)", !gone.text.includes(comp.id) && !gone.text.includes(a) && !gone.text.includes(b));
  tvCheck("tv slideshow: a revoked link's page is the same 404 as any unknown code", (await fetch(`${BASE}/tv/${next.code}`)).status === 404);

  check(`tv slideshow: the suite ran its ${EXPECTED_CHECKS} checks (ran ${checked})`, checked === EXPECTED_CHECKS);
}
