// "Report this video", on the quick match page and on its watch link: one mail, one subject. It carries the watch link and never the quick
// match's page or its id: a person who reports a video must not send the address that scores the match to a mailbox, and staff open the
// video from it, or paste it into /admin/quick-matches, which finds the match by it. The link is put after the words here, not inside them, so
// that scrub-secret-painters.test.ts sees what the address carries wherever a page paints it.
import type { MessageKey } from "@/lib/messages";
import { routes } from "@/lib/routes";
import { siteOrigin, siteSupportEmail } from "@/lib/site-origin";

export const videoReportHref = (watchCode: string, t: (key: MessageKey) => string): string =>
  `mailto:${siteSupportEmail()}?subject=${encodeURIComponent(`${t("quickMatch.stream.reportSubject")} ${siteOrigin()}${routes.quickMatchWatch(watchCode)}`)}`;
