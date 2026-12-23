"use client";

// What an editor can do with an official as a whole: their roles, their name, how many matches a day they are given, and deleting them.
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useMsg } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { OfficialRolesDialog, useOfficialWrites } from "@/components/v2/official-dialogs";
import { apiV1 } from "@/lib/client-v1";
import type { ViewerPlan } from "@/lib/viewer-plan";

export function OfficialActions({
  official,
  canRename,
  rolesMultiAllowed,
  viewerPlan,
  listHref,
}: {
  official: { id: string; display_name: string; role_keys: string[]; max_per_day: number | null };
  /** Without a record behind them. With one, their name is changed with the rest of it (`person-actions.tsx`). */
  canRename: boolean;
  rolesMultiAllowed: boolean;
  viewerPlan: ViewerPlan;
  /** Where the page goes once they are deleted: the list it was opened from. */
  listHref: string;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [dialog, setDialog] = useState<"roles" | "rename" | "limit" | null>(null);
  const { busy, refusal, clear, write, saveRoles, remove } = useOfficialWrites(viewerPlan);
  const patch = async (json: { display_name: string } | { max_per_day: number | null }) => {
    if (await write(() => apiV1(`/api/v1/officials/${official.id}`, { method: "PATCH", json }))) setDialog(null);
  };
  const show = (next: typeof dialog) => {
    clear();
    setDialog(next);
  };
  /** A save on its way cannot be called back, and its refusal is said in the dialog: the dialog stays until it answers. */
  const close = () => {
    if (!busy) show(null);
  };
  return (
    <div data-testid="official-actions" className="mt-5 border-t border-purple-100 pt-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => show("roles")} className="btn btn-primary min-h-11">
          {msg("officials.editRoles")}
        </button>
        {canRename && (
          <button type="button" disabled={busy} onClick={() => show("rename")} className="btn btn-ghost min-h-11">
            {msg("officials.page.rename")}
          </button>
        )}
        <button type="button" disabled={busy} onClick={() => show("limit")} className="btn btn-ghost min-h-11">
          {msg("officials.page.limit")}
        </button>
        <button
          type="button"
          disabled={busy}
          // `replace`: Back must not bring back the page of somebody who is gone.
          onClick={() => remove(official, () => router.replace(listHref))}
          className="btn btn-ghost min-h-11 text-red-600 hover:bg-red-50"
        >
          {msg("officials.delete")}
        </button>
      </div>
      {!dialog && refusal && <div className="mt-3">{refusal}</div>}
      {dialog === "roles" && (
        <OfficialRolesDialog
          official={official}
          roles={official.role_keys}
          busy={busy}
          refusal={refusal}
          rolesMultiAllowed={rolesMultiAllowed}
          viewerPlan={viewerPlan}
          onSave={async (roles) => {
            if (await saveRoles(official.id, roles)) setDialog(null);
          }}
          onClose={close}
        />
      )}
      {dialog === "rename" && (
        <RenameDialog
          official={official}
          busy={busy}
          refusal={refusal}
          onSave={(display_name) => patch({ display_name })}
          onClose={close}
        />
      )}
      {dialog === "limit" && (
        <LimitDialog
          official={official}
          busy={busy}
          refusal={refusal}
          onSave={(max_per_day) => patch({ max_per_day })}
          onClose={close}
        />
      )}
    </div>
  );
}

/** The name they are listed and assigned under. */
function RenameDialog({
  official,
  busy,
  refusal,
  onSave,
  onClose,
}: {
  official: { display_name: string };
  busy: boolean;
  refusal: ReactNode;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const msg = useMsg();
  const id = useId();
  const [typed, setTyped] = useState(official.display_name);
  const name = typed.trim();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (name) void onSave(name);
  }
  return (
    <Modal
      title={msg("officials.page.rename.title", { name: official.display_name })}
      closeLabel={msg("sheets.close")}
      closeSize="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onClose}>
            {msg("officials.cancel")}
          </button>
          <button type="submit" form={id} className="btn btn-primary min-h-11" disabled={busy || !name}>
            {msg("officials.page.rename.save")}
          </button>
        </>
      }
    >
      <form id={id} className="space-y-3" data-testid="official-rename" onSubmit={submit}>
        <label className="block">
          <span className="label">{msg("officials.name")}</span>
          <input required maxLength={200} autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} className="input h-11" />
        </label>
        {refusal}
      </form>
    </Modal>
  );
}

/** How many matches a day automatic assigning gives them; an empty field is no limit. */
function LimitDialog({
  official,
  busy,
  refusal,
  onSave,
  onClose,
}: {
  official: { display_name: string; max_per_day: number | null };
  busy: boolean;
  refusal: ReactNode;
  onSave: (limit: number | null) => Promise<void>;
  onClose: () => void;
}) {
  const msg = useMsg();
  const id = useId();
  const [typed, setTyped] = useState(official.max_per_day?.toString() ?? "");
  // The browser holds the field to `min`, `max` and whole numbers, and says so in its own words.
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void onSave(typed === "" ? null : Number(typed));
  }
  return (
    <Modal
      title={msg("officials.page.limit.title", { name: official.display_name })}
      closeLabel={msg("sheets.close")}
      closeSize="lg"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={onClose}>
            {msg("officials.cancel")}
          </button>
          <button type="submit" form={id} className="btn btn-primary min-h-11" disabled={busy}>
            {msg("officials.page.limit.save")}
          </button>
        </>
      }
    >
      <form id={id} className="space-y-3" data-testid="official-limit" onSubmit={submit}>
        <label className="block">
          <span className="label">{msg("officials.page.limit.field")}</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={999}
            step={1}
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-describedby={`${id}-hint`}
            className="input h-11 w-28"
          />
        </label>
        <p id={`${id}-hint`} className="text-sm text-slate-600">
          {msg("officials.page.limit.hint")}
        </p>
        {refusal}
      </form>
    </Modal>
  );
}
