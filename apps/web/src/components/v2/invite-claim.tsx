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

/**
 * The pop-up that invites one player, the same from their row in the Players list and from their own page. It starts empty: whoever opens it
 * draws it for as long as it is open, and past the moment the screen behind it says that they are invited, because the link is shown here once.
 */
export function ClaimInviteDialog({
  personId,
  personName,
  onClose,
  invitedFocusId,
}: {
  personId: string;
  personName: string;
  onClose: () => void;
  /** Where the focus goes at close once they are invited, for a screen whose own Invite button is gone by then. */
  invitedFocusId?: string;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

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

  // An invite on its way cannot be called back, and its link is shown once: the dialog stays until it answers.
  const close = () => {
    if (!busy) onClose();
  };

  return (
    <Modal title={msg("claim.invite.title", { name: personName })} closeLabel={msg("persons.page.close")} closeSize="lg" onClose={close} returnFocusId={link ? invitedFocusId : undefined}>
      <div className="space-y-3">
        {link ? (
          <>
            {emailSent ? (
              <p
                role="status"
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
                <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-700">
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
            <p className="text-xs text-slate-600">{msg(emailSent ? "claim.invite.sentNote" : "claim.invite.linkNote")}</p>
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
            {error && (
              <p role="alert" className="text-xs text-red-600">
                {error}
              </p>
            )}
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
  );
}

/** The verbs on a player's own page: invite, withdraw the invite, unlink. The page itself says how the account stands. */
export function InviteClaim({
  personId,
  personName,
  claimed,
  claimPending,
}: {
  personId: string;
  personName: string;
  claimed: boolean;
  claimPending: boolean;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [modal, setModal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);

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

  const button = "btn btn-ghost min-h-11";

  if (claimed) {
    return (
      <span className="inline-flex items-center gap-2">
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
    <span className="inline-flex items-center gap-2">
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
          onClick={() => {
            // Whatever the page still says is about the last invite.
            setError(null);
            setModal(true);
          }}
          title={msg("claim.invite.tip")}
          className={`${button} text-purple-700`}
        >
          {msg("claim.invite")}…
        </button>
      )}
      {error && !modal && <span className="text-xs text-red-600">{error}</span>}

      {modal && <ClaimInviteDialog personId={personId} personName={personName} onClose={() => setModal(false)} />}
    </span>
  );
}
