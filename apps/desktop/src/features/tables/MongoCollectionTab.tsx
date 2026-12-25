import { useEffect, useState } from "react";
import type { Item } from "@nosql-studio/shared-types";
import { RefreshCw } from "lucide-react";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { ResultViewer, type ResultView } from "../items/ResultViewer";

export function MongoCollectionTab({ collection }: { collection: string }) {
  const info = useApp((s) => s.mongoCatalog?.collections.find((c) => c.name === collection));
  const [items, setItems] = useState<Item[]>([]);
  const [view, setView] = useState<ResultView>("documents");
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      const res = await studio.queryItems({ table: collection, mode: "scan", limit: 50 });
      if (!res.ok) throw new Error(res.error);
      setItems(res.data.items);
      setSelected(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  useEffect(() => { void refresh(); }, [collection]);
  return <div className="flex min-h-0 flex-1 flex-col bg-panel">
    <div className="flex items-center gap-3 border-b border-border px-3 py-2">
      <span className="font-medium">Documents</span>
      {(["documents", "table", "json", "tree"] as const).map((v) => <button key={v} onClick={() => setView(v)}
        className={view === v ? "text-accent" : "text-muted hover:text-fg"}>{v}</button>)}
      <button disabled={busy} onClick={() => void refresh()} title="Refresh documents" className="ml-auto p-1">
        <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
      </button>
    </div>
    <div className="border-b border-border px-3 py-1 text-[12px] text-muted">
      {info?.type ?? "Collection"} · {items.length} documents shown (first 50)
      {info?.estimatedCount !== undefined && ` · approximately ${info.estimatedCount.toLocaleString()} total`}
    </div>
    {error && <div role="alert" className="p-3 text-danger">{error}</div>}
    <div className="min-h-0 flex-1 overflow-auto">
      <ResultViewer view={view} items={items} keyNames={["_id"]} selected={selected} onSelect={setSelected}
        onOpen={(i) => { setSelected(i); setView("documents"); }} />
    </div>
  </div>;
}
