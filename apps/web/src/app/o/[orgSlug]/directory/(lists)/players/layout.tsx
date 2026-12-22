export const dynamic = "force-dynamic";
// Starts the read of the possible duplicates that every page and every search of the Players list shows. In a layout because it reads
// everybody: a search or a page turned draws the page alone, and this stays as it was. Not awaited, so the list does not wait for it.
import { WaitingDuplicatesProvider } from "@/components/v2/waiting-duplicates";
import { orgForLayout } from "@/server/layout-org";
import { log } from "@/server/logger";
import { waitingDuplicates } from "@/server/usecases/person-duplicates";

export default async function DirectoryPlayersLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ orgSlug: string }>;
}) {
  const viewer = await orgForLayout((await params).orgSlug);
  if (!viewer) return children;
  const answer = waitingDuplicates(viewer.auth).catch((err: unknown) => {
    log.error({ err, orgId: viewer.auth.orgId }, "reading the possible duplicates failed; the Players list links to them without a number");
    return null;
  });
  return <WaitingDuplicatesProvider answer={answer}>{children}</WaitingDuplicatesProvider>;
}
