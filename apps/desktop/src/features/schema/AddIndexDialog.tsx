import { useMemo, useState } from "react";
import type { TableDetails } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { refreshTable } from "../../lib/queryClient";
import { Modal, btn, btnPrimary } from "../../components/Modal";
import { GsiFields, emptyGsi, toGsi } from "./gsi";

export function AddIndexDialog({ table, details, onClose }: { table: string; details: TableDetails; onClose: () => void }) {
  const [form, setForm] = useState(emptyGsi());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const known = useMemo(() => new Map(details.attributes.map((a) => [a.name, a.type])), [details]);

  async function add() {
    const r = toGsi(form);
    if ("error" in r) return setError(r.error);
    setBusy(true); setError(null);
    const res = await studio.alterTable(table, { kind: "addGsi", gsi: r.gsi });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    refreshTable(table);
    onClose();
  }
  return (
    <Modal title={`Add index to ${table}`} onClose={onClose}
      footer={<><button onClick={onClose} className={btn}>Cancel</button><button onClick={add} disabled={busy} className={btnPrimary}>{busy ? "Adding…" : "Add index"}</button></>}>
      <GsiFields value={form} onChange={setForm} known={known} />
      <div className="text-[12px] text-muted">The index fills in from existing items in the background (status CREATING). Your table stays fully usable, and DynamoDB allows one index change at a time.</div>
      {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
    </Modal>
  );
}
