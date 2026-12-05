import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { useTableDetails } from "../../hooks/useTableDetails";
import { ItemsPanel } from "../items/ItemsPanel";
import { IndexesPanel } from "../schema/IndexesPanel";
import { DetailsPanel } from "../schema/DetailsPanel";

const SUBTABS = [["data", "Data"], ["indexes", "Indexes"], ["details", "Details"]] as const;

export function TableTab({ table }: { table: string }) {
  const [sub, setSub] = useState<(typeof SUBTABS)[number][0]>("data");
  const { data, error, isLoading, isFetching, refetch } = useTableDetails(table);
  const settling = data && ((data.status && data.status !== "ACTIVE") || data.indexes.some((i) => i.status && i.status !== "ACTIVE"));
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel">
      <div className="flex items-center gap-4 border-b border-border px-3">
        {SUBTABS.map(([id, label]) => (
          <button key={id} onClick={() => setSub(id)} className={`border-b-2 py-1.5 ${sub === id ? "border-accent font-medium text-accent" : "border-transparent text-muted hover:text-fg"}`}>{label}</button>
        ))}
        <div className="ml-auto flex items-center gap-2 text-[12px] text-muted">
          {settling && <span className="text-accent">Table is updating, checking every few seconds…</span>}
          {sub !== "data" && <button onClick={() => refetch()} title="Refresh" aria-label="Refresh table details" className="rounded-sm p-1 hover:bg-border"><RefreshCw size={13} className={isFetching ? "animate-spin" : ""} /></button>}
        </div>
      </div>

      {sub === "data" && <ItemsPanel table={table} />}
      {sub !== "data" && (
        <div className="min-h-0 flex-1 overflow-auto p-4">
          {isLoading && <div className="text-muted">Loading…</div>}
          {error && <div className="text-danger">{(error as Error).message}</div>}
          {data && sub === "indexes" && <IndexesPanel table={table} details={data} />}
          {data && sub === "details" && <DetailsPanel table={table} details={data} />}
        </div>
      )}
    </div>
  );
}
