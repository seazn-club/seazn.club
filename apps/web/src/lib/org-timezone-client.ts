// The ONE request that sets an organisation's time zone (V305): PATCH /api/orgs/{id}. Both the Settings control
// (`components/org-timezone.tsx`) and the note that asks after landing (`components/org-time-zone-note.tsx`) save through it, so the
// zone is never written by two different requests. Throws with the server's message, or `fallback` when it sent none.
export async function saveOrgTimezone(orgId: string, timezone: string | null, fallback: string): Promise<void> {
  const res = await fetch(`/api/orgs/${orgId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ timezone }),
  });
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(d.error ?? fallback);
  }
}
