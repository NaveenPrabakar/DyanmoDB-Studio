import { useState } from "react";
import type { TableDetails } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { refreshTable } from "../../lib/queryClient";
import { Modal, btn, btnPrimary } from "../../components/Modal";

export function BillingDialog({ table, details, onClose }: { table: string; details: TableDetails; onClose: () => void }) {
  const [onDemand, setOnDemand] = useState(!details.provisioned);
  const [read, setRead] = useState(String(details.provisioned?.read ?? 5));
  const [write, setWrite] = useState(String(details.provisioned?.write ?? 5));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true); setError(null);
    const res = await studio.alterTable(table, { kind: "billing", billing: onDemand ? { mode: "on-demand" } : { mode: "provisioned", read: Number(read), write: Number(write) } });
    setBusy(false);
    if (!res.ok) return setError(res.error);
    refreshTable(table);
    onClose();
  }
  return (
    <Modal title={`Capacity for ${table}`} onClose={onClose} width={460}
      footer={<><button onClick={onClose} className={btn}>Cancel</button><button onClick={save} disabled={busy} className={btnPrimary}>{busy ? "Saving…" : "Save"}</button></>}>
      <label className="flex items-center gap-2"><input type="radio" name="bill" checked={onDemand} onChange={() => setOnDemand(true)} />On-demand</label>
      <label className="flex items-center gap-2"><input type="radio" name="bill" checked={!onDemand} onChange={() => setOnDemand(false)} />Provisioned</label>
      {!onDemand && (
        <div className="grid grid-cols-2 gap-2 pl-6">
          <label><span className="text-muted">Read units</span><input aria-label="Read units" className="mt-0.5 w-full" value={read} onChange={(e) => setRead(e.target.value)} /></label>
          <label><span className="text-muted">Write units</span><input aria-label="Write units" className="mt-0.5 w-full" value={write} onChange={(e) => setWrite(e.target.value)} /></label>
          {details.indexes.some((i) => i.kind === "GSI") && !details.provisioned && <div className="col-span-2 text-[12px] text-muted">Existing indexes get the same capacity.</div>}
        </div>
      )}
      <div className="text-[12px] text-muted">DynamoDB only lets you switch between on-demand and provisioned once every 24 hours, and the table shows UPDATING while it changes.</div>
      {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
    </Modal>
  );
}
