"use client";

// Player-account claim controls (PROMPT-53): per-person invite → pending →
// claimed lifecycle in the Directory. Email is the channel (owner decision
// 2026-07-13 — claims are strictly bound to the invited address, so a QR has
// no claim path anymore); the modal reports the send outcome honestly and
// keeps the one-time link as a manual fallback.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { ConfirmDialog } from "@/components/v2/confirm-dialog";

interface Props {
  personId: string;
  personName: string;
  claimed: boolean;
  claimPending: boolean;
  /** `row` (the default) sits among a list row's other small buttons; `page` is a button of a player's own page, 44px to tap. */
  size?: "row" | "page";
}

export function InviteClaim({ personId, personName, claimed, claimPending, size = "row" }: Props) {
  const msg = useMsg();
  const router = useRouter();
  const [modal, setModal] = useState(false);
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  async function invite() {
    setBusy(true);
    setError(null);
    try {
      const out = await apiV1<{ claim_url: string; email_sent: boolean }>(
        `/api/v1/persons/${personId}/claim-invites`,
        { method: "POST", json: { email } },
      );
      setLink(out.claim_url);
      setEmailSent(out.email_sent);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("officials.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : msg("officials.failed"));
    } finally {
      setBusy(false);
    }
  }

  // Opened and closed clean: neither the last invite's link nor the row's own error belongs to the next one.
  const show = (open: boolean) => {
    setModal(open);
    setLink(null);
    setEmail("");
    setCopied(false);
    setError(null);
  };
  // An invite on its way cannot be called back, and its link is shown once: the dialog stays until it answers.
  const close = () => {
    if (!busy) show(false);
  };

  const button = `btn btn-ghost ${size === "page" ? "min-h-11" : "px-2 py-1 text-xs"}`;

  // State chips live in the table's Account column — this component renders
  // only the verbs. `text-left` is for the dialogs: a list row's actions are
  // aligned right, and a dialog's title would follow them.
  if (claimed) {
    return (
      <span className="inline-flex items-center gap-2 text-left">
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmUnlink(true)}
          title={msg("claim.unlink.tip")}
          className={`${button} text-red-600 hover:bg-red-50`}
        >
          {msg("claim.unlink")}
        </button>
        <ConfirmDialog
          open={confirmUnlink}
          title={msg("confirm.unlinkPlayer.title")}
          confirmLabel={msg("confirm.unlinkPlayer.label")}
          busy={busy}
          onCancel={() => setConfirmUnlink(false)}
          onConfirm={() =>
            run(async () => {
              await apiV1(`/api/v1/persons/${personId}/unlink`, { method: "POST" });
              setConfirmUnlink(false);
            })
          }
        >
          {msg("confirm.unlinkPlayer.body", { name: personName })}
        </ConfirmDialog>
        {error && <span className="text-xs text-red-600">{error}</span>}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2 text-left">
      {claimPending && !modal ? (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            run(() => apiV1(`/api/v1/persons/${personId}/claim-invites`, { method: "DELETE" }))
          }
          title={msg("claim.revoke.tip")}
          className={button}
        >
          {msg("claim.revoke")}
        </button>
      ) : (
        // Still drawn while its dialog is open: the focus returns to it.
        <button
          type="button"
          disabled={busy}
          onClick={() => show(true)}
          title={msg("claim.invite.tip")}
          className={`${button} text-purple-700`}
        >
          {msg("claim.invite")}…
        </button>
      )}
      {error && !modal && <span className="text-xs text-red-600">{error}</span>}

      {modal && (
        <Modal title={msg("claim.invite.title", { name: personName })} closeLabel={msg("persons.page.close")} closeSize="lg" onClose={close}>
          <div className="space-y-3">
            {link ? (
              <>
                {emailSent ? (
                  <p
                    className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-700"
                    data-testid="claim-emailed"
                  >
                    {msg("claim.invite.sent", { email })}
                  </p>
                ) : (
                  // Send failure is the ONLY time the link shows — the
                  // organiser needs a way out, and only the invited address
                  // can accept it anyway (strict match).
                  <>
                    <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700">
                      {msg("claim.invite.sendFailed")}
                    </p>
                    <div className="flex items-center gap-2">
                      {/* `ph-no-capture`: the link IS the one-time claim secret, and PostHog replay compresses its DOM
                          frames before the `before_send` scrub can see them; its recorder blocks only this class (the
                          same rule as every sensitive QR, seazn-qr-image.tsx). */}
                      <code
                        className="ph-no-capture min-w-0 flex-1 truncate rounded bg-slate-100 px-2 py-1.5 text-xs text-slate-700"
                        data-testid="claim-link"
                      >
                        {link}
                      </code>
                      <button
                        type="button"
                        className="btn btn-ghost min-h-11 px-3 text-xs"
                        onClick={() => {
                          void navigator.clipboard.writeText(link);
                          setCopied(true);
                        }}
                      >
                        {copied ? msg("officials.copied") : msg("officials.copy")}
                      </button>
                    </div>
                  </>
                )}
                <p className="text-[11px] text-slate-400">{msg("claim.invite.linkNote")}</p>
                <button type="button" onClick={close} className="btn btn-primary min-h-11 w-full text-xs">
                  {msg("officials.done")}
                </button>
              </>
            ) : (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void invite();
                }}
              >
                <p className="text-xs text-slate-500">{msg("claim.invite.explain")}</p>
                <label className="block">
                  <span className="label">{msg("claim.invite.email")}</span>
                  <input
                    type="email"
                    required
                    autoFocus
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="input min-h-11"
                    placeholder="player@example.com"
                  />
                </label>
                {error && <p className="text-xs text-red-600">{error}</p>}
                <button
                  type="submit"
                  disabled={busy || !email.trim()}
                  className="btn btn-primary min-h-11 w-full text-xs"
                >
                  {busy ? msg("claim.invite.sending") : msg("claim.invite.send")}
                </button>
              </form>
            )}
          </div>
        </Modal>
      )}
    </span>
  );
}
