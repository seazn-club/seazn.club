"use client";

// Club page → Contacts tab (W1 §4.2/§5.2): who to reach at the club. An editor adds, removes and names the primary one; a viewer reads them.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { useMsg } from "@/components/i18n/dict-provider";
import type { MessageKey } from "@/lib/messages";
import { useClubWrite } from "./use-club-write";

interface Contact {
  id: string;
  role_key: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
}

const ROLES = ["secretary", "chairman", "treasurer", "welfare", "manager", "other"] as const;

/** Role labels come from a fixed key set; an unknown role_key (an older import)
 *  degrades to "Other" rather than rendering a raw key. */
function roleLabelKey(role: string): MessageKey {
  return ((ROLES as readonly string[]).includes(role)
    ? `clubs.contact.role.${role}`
    : "clubs.contact.role.other") as MessageKey;
}

export function ContactsTab({
  club,
  canEdit,
  viewerPlan,
}: {
  club: { id: string; contacts: Contact[] };
  canEdit: boolean;
  viewerPlan: ViewerPlan;
}) {
  const msg = useMsg();
  const router = useRouter();
  const { busy, error, paywall, run } = useClubWrite();
  const [contact, setContact] = useState({ role_key: "secretary", full_name: "", email: "", phone: "" });

  async function change(work: () => Promise<unknown>) {
    if (await run(work)) router.refresh();
  }

  return (
    <div className="space-y-5">
      {paywall && <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <section className="card space-y-3 p-4" aria-label={msg("clubs.overview.contactsTitle")}>
        <h2 className="text-sm font-semibold text-slate-900">{msg("clubs.overview.contactsTitle")}</h2>
        {club.contacts.length === 0 && (
          <p className="text-sm text-slate-500">{msg(canEdit ? "clubs.overview.noContacts" : "clubs.contact.none")}</p>
        )}
        {club.contacts.length > 0 && (
          <ul className="space-y-2 text-sm">
            {club.contacts.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {msg(roleLabelKey(c.role_key))}
                </span>
                <span className="font-medium text-slate-800 [overflow-wrap:anywhere]">{c.full_name}</span>
                {c.is_primary && (
                  <span className="rounded-full bg-purple-50 px-2 py-0.5 text-xs font-medium text-purple-700">
                    {msg("clubs.contact.primary")}
                  </span>
                )}
                {c.email && <span className="text-slate-500 [overflow-wrap:anywhere]">{c.email}</span>}
                {c.phone && <span className="text-slate-500">{c.phone}</span>}
                {canEdit && (
                  <span className="ml-auto flex items-center gap-3">
                    {!c.is_primary && (
                      <button
                        type="button"
                        disabled={busy}
                        className="min-h-11 min-w-11 rounded px-1 py-2 text-xs font-medium text-purple-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-300"
                        onClick={() =>
                          void change(() =>
                            apiV1(`/api/v1/clubs/${club.id}/contacts/${c.id}`, {
                              method: "PATCH",
                              json: { is_primary: true },
                            }),
                          )
                        }
                      >
                        {msg("clubs.contact.makePrimary")}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      className="min-h-11 min-w-11 rounded px-1 py-2 text-xs font-medium text-red-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                      onClick={() =>
                        void change(() =>
                          apiV1(`/api/v1/clubs/${club.id}/contacts/${c.id}`, { method: "DELETE" }),
                        )
                      }
                    >
                      {msg("clubs.contact.remove")}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (
          <form
            className="flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!contact.full_name.trim()) return;
              void change(async () => {
                await apiV1(`/api/v1/clubs/${club.id}/contacts`, {
                  method: "POST",
                  json: {
                    role_key: contact.role_key,
                    full_name: contact.full_name.trim(),
                    email: contact.email.trim() || null,
                    phone: contact.phone.trim() || null,
                    is_primary: club.contacts.length === 0,
                  },
                });
                setContact({ role_key: "secretary", full_name: "", email: "", phone: "" });
              });
            }}
          >
            <label className="label flex flex-col gap-1 text-xs">
              {msg("clubs.contact.role")}
              <select
                className="input min-h-11"
                value={contact.role_key}
                onChange={(e) => setContact({ ...contact, role_key: e.target.value })}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {msg(`clubs.contact.role.${r}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="label flex flex-col gap-1 text-xs">
              {msg("clubs.contact.name")}
              <input
                className="input min-h-11"
                value={contact.full_name}
                required
                onChange={(e) => setContact({ ...contact, full_name: e.target.value })}
              />
            </label>
            <label className="label flex flex-col gap-1 text-xs">
              {msg("clubs.contact.email")}
              <input
                className="input min-h-11"
                type="email"
                value={contact.email}
                onChange={(e) => setContact({ ...contact, email: e.target.value })}
              />
            </label>
            <label className="label flex flex-col gap-1 text-xs">
              {msg("clubs.contact.phone")}
              <input
                className="input min-h-11"
                value={contact.phone}
                onChange={(e) => setContact({ ...contact, phone: e.target.value })}
              />
            </label>
            <button type="submit" className="btn btn-primary mb-1 min-h-11" disabled={busy}>
              {msg("clubs.contact.add")}
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
