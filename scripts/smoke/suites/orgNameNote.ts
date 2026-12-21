// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { newSession, call, check, tag, signIn, html } from "../harness.ts";

/**
 * The org-name banner (spec docs/superpowers/specs/2026-12-21-org-name-banner-design.md), over real HTTP.
 *
 * A fresh sign-in provisions "My organization" (`ensureActiveOrg`), a name the app invented, so the organisation home renders the
 * banner that asks for a real one. "Keep this name" is `{ keep_name: true }` on PATCH /api/orgs/{id}: the name stays, and the home
 * renders no banner after it - remembered by the server, read on a fresh request. The rename half (Save moves the slug) is the
 * route's vitest and e2e/org-name-note.spec.ts. Its own owner and sign-in, nothing from SubsetCtx; SMOKE_ONLY=orgNameNote runs it alone.
 */
export async function orgNameNoteSuite(): Promise<void> {
  const owner = newSession();
  await signIn(owner, `delivered+orgname_${tag}@resend.dev`);
  const [org] = (await call(owner, "/api/orgs")) as { id: string; slug: string; name: string }[];
  check("org name: the sign-in provisioned the app's own name, 'My organization'", org?.name === "My organization");
  if (!org) return;

  // Anchored on `="`: only real markup carries the attribute (harness `renderedAttr`'s reason).
  const BANNER = 'data-testid="org-name-note"';
  const before = await html(owner, `/o/${org.slug}`);
  check("org name: the organisation home asks for the name", before.status === 200 && before.body.includes(BANNER));

  const kept = (await call(owner, `/api/orgs/${org.id}`, "PATCH", { keep_name: true })) as { name: string; slug: string };
  check("org name: Keep this name keeps the name and the address", kept.name === "My organization" && kept.slug === org.slug);

  const after = await html(owner, `/o/${org.slug}`);
  check("org name: after Keep the organisation home asks no more", after.status === 200 && !after.body.includes(BANNER));
}
