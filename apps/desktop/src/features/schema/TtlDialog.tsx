import { useState } from "react";
import type { TableDetails } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { refreshTable } from "../../lib/queryClient";
import { Modal, btn, btnPrimary } from "../../components/Modal";

export function TtlDialog({ table, details, onClose }: { table: string; details: TableDetails; onClose: () => void }) {
  const [enabled, setEnabled] = useState(details.ttl?.enabled ?? false);
  const [attribute, setAttribute] = useState(details.ttl?.attribute ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true); setError(null);
    const res = await studio.alterTable(table, { kind: "ttl", enabled, attribute: attribute.trim() || undefined });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    refreshTable(table);
    onClose();
  }
  return (
    <Modal title={`Time to live for ${table}`} onClose={onClose} width={460}
      footer={<><button onClick={onClose} className={btn}>Cancel</button><button onClick={save} disabled={busy || (enabled && !attribute.trim())} className={btnPrimary}>{busy ? "Saving…" : "Save"}</button></>}>
      <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Automatically delete expired items</label>
      <label className="block"><span className="text-muted">Expiry attribute</span>
        <input aria-label="Expiry attribute" className="mt-0.5 w-full" placeholder="e.g. expiresAt" value={attribute} disabled={!enabled && !!details.ttl?.attribute} onChange={(e) => setAttribute(e.target.value)} /></label>
      <div className="text-[12px] text-muted">The attribute must be a Number holding a Unix time in seconds. Expired items are removed in the background, usually within a couple of days of expiring, and until then they still show up in reads.</div>
      {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
    </Modal>
  );
}
