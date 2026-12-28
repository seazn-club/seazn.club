"use client";
// "Share video" on the quick match page's camera card (quick match streaming, the watch link): it hands on `/watch/<code>`, the page that
// plays the video and does nothing else. The phone's own share sheet where there is one; else the link is copied, and the button says so.
// Beside it, what tells this link from the page's own, which can score: whoever gets it can only watch.
import { Share2 } from "lucide-react";
import { useMsg } from "@/components/i18n/dict-provider";
import { CopyLinkField, copyLinkStatus, useCopyLink } from "./copy-link";
import { GHOST } from "./ghost-button";

/** The person closed the share sheet, or it is open already (a second tap): nothing failed, so nothing is copied behind it. */
const NOT_A_FAILURE: ReadonlySet<unknown> = new Set(["AbortError", "InvalidStateError"]);

/** `path`: `routes.quickMatchWatch(code)`. */
export function QuickMatchStreamShare({ path }: { path: string }) {
  const msg = useMsg();
  const copying = useCopyLink(path);
  const { copied } = copying;

  async function share() {
    if (typeof navigator.share !== "function") return copying.copy();
    try {
      await navigator.share({ title: msg("quickMatch.watch.meta.title"), url: copying.link() });
    } catch (err) {
      if (!NOT_A_FAILURE.has((err as { name?: unknown } | null)?.name)) await copying.copy();
    }
  }

  return (
    <div className="mt-3 flex min-w-0 flex-col gap-2">
      <button
        type="button"
        data-testid="qm-stream-share"
        onClick={() => void share()}
        className={`${GHOST} w-full ${copied ? "border-[color:var(--mk-lime)] text-[color:var(--mk-lime)]" : ""}`}
      >
        <Share2 aria-hidden="true" className="h-4 w-4 flex-none" strokeWidth={2} />
        {msg(copied ? "quickMatch.stream.share.copied" : "quickMatch.stream.share.button")}
      </button>
      <CopyLinkField path={path} copying={copying} label={msg("quickMatch.stream.share.field")} testId="qm-stream-share-url" />
      <p className="text-[13px] leading-snug text-[#b7aede] [overflow-wrap:anywhere]">{msg("quickMatch.stream.share.hint")}</p>
      {copyLinkStatus(copying, msg("quickMatch.stream.share.copied"), "qm-stream-share-status")}
    </div>
  );
}
