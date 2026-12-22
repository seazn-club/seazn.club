"use client";
// The org's own pages from a client component that holds no slug (owner, 2026-11-18: Streaming and Directory live under the org's
// path, so the address decides the org). Most console surfaces that link to them render under `/o/{slug}/...`, so the slug is read
// from the address it is on - never from the seazn_org cookie. Off an org path (the club page at `/clubs/[id]`, a test) there is no
// slug and the link is the legacy `/streaming` / `/directory`, which redirect to the cookie's org.
import { usePathname } from "next/navigation";
import { orgSlugFromPath } from "@/lib/org-scope";
import { routes, type DirectorySection } from "@/lib/routes";
import { streamingHref } from "@/lib/youtube";

/** The org slug of the page being shown, or null off an org path. */
export function useOrgSlug(): string | null {
  return orgSlugFromPath(usePathname());
}

export function useStreamingHref(search = ""): string {
  return streamingHref(useOrgSlug(), search);
}

export function useDirectoryHref(section: DirectorySection): string {
  const slug = useOrgSlug();
  return slug ? routes.orgDirectory(slug, section) : `/directory?tab=${section}`;
}
