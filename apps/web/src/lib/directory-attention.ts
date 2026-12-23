// What can wait for somebody in the Directory, and where it is looked at. The landing page and the menu in the top bar both lead there.
import { officialsHref } from "@/lib/officials-list";
import { routes, type DirectorySection } from "@/lib/routes";
import type { DirectoryAttention } from "@/server/usecases/directory-summary";

export const WAITING: Record<keyof DirectoryAttention, { section: DirectorySection; href: (orgSlug: string) => string }> = {
  duplicates: { section: "players", href: routes.directoryDuplicates },
  courtsWithoutHours: { section: "venues", href: (org) => routes.orgDirectory(org, "venues") },
  invitesPending: { section: "officials", href: (org) => officialsHref(org, { invited: "open" }) },
};
