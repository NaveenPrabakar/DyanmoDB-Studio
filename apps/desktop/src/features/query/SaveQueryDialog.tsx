import { useState } from "react";
import type { SavedQuery } from "@nosql-studio/shared-types";
import { Modal, btn, btnPrimary } from "../../components/Modal";

export function SaveQueryDialog({ statement, parameters, existing, onSave, onClose }: {
  statement: string;
  parameters: unknown[] | undefined;
  existing?: SavedQuery;
  onSave: (input: { id?: string; name: string; folder?: string; statement: string; parameters?: unknown[]; favorite?: boolean }) => Promise<string | null>;
  onClose: () => void;
}) {
  const [name, setName] = useState(existing?.name ?? "");
  const [folder, setFolder] = useState(existing?.folder === "Unfiled" ? "" : existing?.folder ?? "");
  const [favorite, setFavorite] = useState(existing?.favorite ?? false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setError(null);
    const err = await onSave({ id: existing?.id, name, folder, statement, parameters, favorite });
    setBusy(false);
    if (err) setError(err); else onClose();
  };
  return (
    <Modal title={existing ? "Update saved query" : "Save query"} onClose={onClose} width={480}
      footer={<><button onClick={onClose} className={btn}>Cancel</button><button disabled={!name.trim() || busy} onClick={save} className={btnPrimary}>{busy ? "Saving…" : existing ? "Update" : "Save"}</button></>}>
      <label className="block">Name<input autoFocus className="mt-1 w-full" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && save()} /></label>
      <label className="block">Folder <span className="text-[12px] text-muted">(optional)</span><input className="mt-1 w-full" placeholder="Unfiled" value={folder} onChange={(e) => setFolder(e.target.value)} /></label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={favorite} onChange={(e) => setFavorite(e.target.checked)} />Favorite</label>
      <pre className="max-h-36 overflow-auto rounded-sm border border-border bg-bg p-2 font-mono text-[12px]">{statement}</pre>
      {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
    </Modal>
  );
}
