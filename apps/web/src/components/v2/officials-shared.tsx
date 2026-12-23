"use client";

// Shared officials bits (v11.1 follow-up): the avatar/initials helpers, the
// chips and the invite-claim inline editor used by the directory's officials
// tab and an official's own page (full roster management) and the schedule's
// officials tab (assignment — read-only roster strip). Kept here so the
// surfaces don't drift.
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import { useMsg } from "@/components/i18n/dict-provider";
import type { ViewerPlan } from "@/lib/viewer-plan";

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
}

const AVATAR_COLORS = ["#7c3aed", "#0891b2", "#db2777", "#ea580c", "#16a34a", "#2563eb", "#9333ea", "#c2410c"];
export function avatarColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length]!;
}

const AVATAR_SIZES = { sm: "h-6 w-6 text-[10px]", md: "h-9 w-9 text-xs", lg: "h-14 w-14 text-xl sm:h-20 sm:w-20 sm:text-2xl" };
export function OfficialAvatar({ name, size = "md" }: { name: string; size?: keyof typeof AVATAR_SIZES }) {
  const dims = AVATAR_SIZES[size];
  return (
    <span
      className={`grid shrink-0 place-items-center rounded-full font-semibold text-white ${dims}`}
      style={{ backgroundColor: avatarColor(name) }}
      aria-hidden
    >
      {initials(name)}
    </span>
  );
}

const CHIP_TONES = {
  purple: "border-purple-200 bg-purple-50 text-purple-700",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  emerald: "border-emerald-200 bg-emerald-50 text-emerald-800",
  plain: "border-slate-200 bg-white text-slate-600",
};
export const Chip = ({ tone, className = "", children }: { tone: keyof typeof CHIP_TONES; className?: string; children: ReactNode }) => (
  <span className={`inline-block rounded-xl border px-2 py-0.5 text-xs ${CHIP_TONES[tone]} ${className}`}>{children}</span>
);

/** A role key the way the console spells it. */
export const roleWord = (role: string): string => role.replace(/_/g, " ");

/** An official's roles, and that they are a team's own referee. */
export function OfficialRoles({ roles, teamRef }: { roles: string[]; teamRef: boolean }) {
  const msg = useMsg();
  return (
    <span className="flex flex-wrap items-center gap-1">
      {roles.map((role) => (
        <Chip key={role} tone="purple" className="capitalize">
          {roleWord(role)}
        </Chip>
      ))}
      {teamRef && <Chip tone="plain">{msg("officials.teamRef")}</Chip>}
    </span>
  );
}

/** How far an invite is. While it is `sending` its dialog must stay: it cannot be called back, and its link is shown once. */
export type InviteState = "asking" | "sending" | "sent";

/**
 * Invite-to-claim form for one official (v11, reshaped v11.1 UX pass): the
 * trigger button lives with the CALLER, which gives this form a dialog of its
 * own: the one-time link stays on screen when the list behind it changes. Posts
 * through the shared claim rail; only on email-send failure shows the
 * one-time claim link with a copy button.
 */
export function OfficialInviteForm({
  officialId,
  initialEmail,
  onClose,
  onState,
}: {
  officialId: string;
  initialEmail: string | null;
  onClose: () => void;
  /** Told each change, for the dialog round the form. */
  onState?: (state: InviteState) => void;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [email, setEmail] = useState(initialEmail ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ claim_url: string; email_sent: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  async function send() {
    setBusy(true);
    onState?.("sending");
    setError(null);
    try {
      const res = await apiV1<{ claim_url: string; email_sent: boolean }>(
        `/api/v1/officials/${officialId}/invite`,
        { method: "POST", json: { email: email.trim() } },
      );
      setResult(res);
      onState?.("sent");
      router.refresh();
    } catch (err) {
      onState?.("asking");
      setError(err instanceof Error ? err.message : msg("officials.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {!result ? (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (email.trim()) void send();
          }}
        >
          <div className="min-w-0 flex-1">
            <label className="label" htmlFor={`off-invite-${officialId}`}>
              {msg("officials.inviteEmail")}
            </label>
            <input
              id={`off-invite-${officialId}`}
              type="email"
              className="input h-11 w-full"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="submit" className="btn btn-primary min-h-11" disabled={busy}>
              {msg("officials.inviteSend")}
            </button>
            <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onClose}>
              {msg("officials.cancel")}
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-1.5 text-xs">
          <p role={result.email_sent ? "status" : "alert"} className={result.email_sent ? "text-lime-700" : "text-amber-700"}>
            {result.email_sent ? msg("officials.inviteSent") : msg("officials.inviteEmailFailed")}
          </p>
          {!result.email_sent && (
            <>
              <p className="text-slate-500">{msg("officials.inviteLink")}</p>
              <div className="flex items-center gap-2">
                {/* `ph-no-capture`: the one-time claim secret, kept out of PostHog replay (see invite-claim.tsx). */}
                <code className="ph-no-capture min-w-0 flex-1 truncate rounded bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                  {result.claim_url}
                </code>
                <button
                  type="button"
                  className="btn btn-ghost min-h-11 text-xs"
                  onClick={() => {
                    void navigator.clipboard.writeText(result.claim_url);
                    setCopied(true);
                  }}
                >
                  {copied ? msg("officials.copied") : msg("officials.copy")}
                </button>
              </div>
            </>
          )}
          <button type="button" className="btn btn-ghost min-h-11 text-xs" onClick={onClose}>
            {msg("officials.done")}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Pure state-transition for the role chip picker (v11.1) — exported so the
 * free-plan swap-not-stack rule is unit-testable without a DOM. Free plan
 * (multiAllowed=false) never holds two roles: picking a second chip SWAPS
 * the selection and reports blocked=true (the caller shows the UpgradeGate
 * pill), matching the server's assertRolesAllowed 1-role limit — the UI must
 * never let a free org submit a set that would 422.
 */
export function nextOfficialRoles(
  current: string[],
  role: string,
  multiAllowed: boolean,
): { roles: string[]; blocked: boolean } {
  if (current.includes(role)) {
    if (current.length === 1) return { roles: current, blocked: false }; // keep >= 1 role
    return { roles: current.filter((r) => r !== role), blocked: false };
  }
  if (multiAllowed) return { roles: [...current, role], blocked: false };
  if (current.length === 0) return { roles: [role], blocked: false };
  return { roles: [role], blocked: true }; // swap, never stack
}

/** The roles as chips to press, the chosen ones filled. Which press is allowed is the caller's to say. */
export function RoleChips({ roles, value, onToggle }: { roles: string[]; value: string[]; onToggle: (role: string) => void }) {
  const msg = useMsg();
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={msg("officials.roles")}>
      {roles.map((role) => (
        <button
          key={role}
          type="button"
          aria-pressed={value.includes(role)}
          onClick={() => onToggle(role)}
          className={`rounded-full border px-2.5 py-1 text-xs capitalize transition max-md:min-h-11 max-md:min-w-11 max-md:px-3.5 ${
            value.includes(role)
              ? "border-purple-600 bg-purple-600 text-white"
              : "border-slate-200 bg-white text-slate-600 hover:border-purple-300"
          }`}
        >
          {roleWord(role)}
        </button>
      ))}
    </div>
  );
}

/**
 * Role chip toggle group (v11.1): replaces the old free-text "space
 * separated roles" input. Free plan is single-role — picking a second chip
 * SWAPS the selection (never submits two) and surfaces the same UpgradeGate
 * pill every other Pro gate uses, so the UI never lets a free org 422 the
 * server's assertRolesAllowed check. Pro toggles freely. A small text input
 * appends a role not in the suggestion list.
 */
export function RoleChipPicker({
  value,
  onChange,
  suggestions,
  multiAllowed,
  viewerPlan,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  suggestions: string[];
  multiAllowed: boolean;
  viewerPlan: ViewerPlan;
}) {
  const msg = useMsg();
  const [custom, setCustom] = useState("");
  const [blocked, setBlocked] = useState(false);
  const chips = [...new Set([...suggestions, ...value])];

  function toggle(role: string) {
    const next = nextOfficialRoles(value, role, multiAllowed);
    onChange(next.roles);
    setBlocked(next.blocked);
  }

  function addCustom() {
    const role = custom.trim().toLowerCase().replace(/\s+/g, "_");
    if (!role) return;
    toggle(role);
    setCustom("");
  }

  return (
    <div className="space-y-1.5">
      <span className="label">{msg("officials.roles")}</span>
      <RoleChips roles={chips} value={value} onToggle={toggle} />
      <div className="flex items-center gap-2">
        <input
          className="input h-11 w-full sm:w-56"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          placeholder={msg("officials.roleCustomPlaceholder")}
          aria-label={msg("officials.roleCustomPlaceholder")}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustom();
            }
          }}
        />
        <button
          type="button"
          className="btn btn-ghost min-h-11 shrink-0 whitespace-nowrap"
          disabled={!custom.trim()}
          onClick={addCustom}
        >
          {msg("officials.roleCustomAdd")}
        </button>
      </div>
      {blocked && <UpgradeGate feature="officials.roles_multi" compact viewerPlan={viewerPlan} />}
    </div>
  );
}
