import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Database, Folder, RefreshCw, Table2 } from "lucide-react";
import { useApp } from "../../stores/app";

export function MongoBrowser({ filter = "" }: { filter?: string }) {
  const { connection, mongoCatalog, loadMongoCatalog, openTable, activeTab } = useApp();
  const [expanded, setExpanded] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState("");
  const [enterName, setEnterName] = useState(false);

  async function load(database?: string) {
    setBusy(true);
    setError(null);
    try { setError(await loadMongoCatalog(database)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  useEffect(() => { void load(); }, [connection?.id]);

  return (
    <div className="px-2 py-1">
      <div className="flex items-center gap-1">
        <button onClick={() => setExpanded(!expanded)} className="flex items-center gap-1 text-left">
          {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          <Database size={14} className="text-accent" /> Databases
        </button>
        <button disabled={busy} onClick={() => void load()} title="Refresh database browser" className="ml-auto rounded p-1 hover:bg-border">
          <RefreshCw size={13} className={busy ? "animate-spin" : ""} />
        </button>
      </div>
      {expanded && <div className="ml-4 space-y-1 py-1">
        {mongoCatalog && <>
          <select aria-label="MongoDB database" disabled={busy} value={mongoCatalog.database}
            onChange={(e) => {
              if (e.target.value === ":") setEnterName(true);
              else { setEnterName(false); void load(e.target.value); }
            }} className="w-full rounded border border-border bg-raised px-1 py-1">
            {mongoCatalog.databases.map((db) => <option key={db} value={db}>{db}</option>)}
            <option value=":">Enter database name…</option>
          </select>
          {mongoCatalog.databaseListWarning && <p className="text-[11px] text-muted">{mongoCatalog.databaseListWarning}</p>}
        </>}
        {enterName && <form onSubmit={(e) => {
          e.preventDefault();
          if (custom.trim()) { void load(custom.trim()); setEnterName(false); setCustom(""); }
        }} className="flex gap-1">
          <input aria-label="Database name" value={custom} onChange={(e) => setCustom(e.target.value)} className="min-w-0 flex-1 border border-border bg-panel" />
          <button disabled={busy || !custom.trim()}>Open</button>
        </form>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        {busy && <p className="text-muted">Loading…</p>}
        {mongoCatalog && <>
          <div className="flex items-center gap-1 text-muted"><Folder size={13} /> Collections ({mongoCatalog.collections.length})</div>
          {!mongoCatalog.collections.length && <p className="text-muted">No collections in this database.</p>}
          {mongoCatalog.collections.filter((c) => c.name.toLowerCase().includes(filter.trim().toLowerCase())).map((c) => <button key={c.name} onDoubleClick={() => openTable(c.name)}
            onClick={() => openTable(c.name)} title={`${c.type}${c.estimatedCount === undefined ? "" : ` · about ${c.estimatedCount.toLocaleString()} documents`}`}
            className={`flex w-full items-center gap-1 rounded px-1 py-1 text-left hover:bg-border/40 ${activeTab === c.name ? "bg-accent/25" : ""}`}>
            <Table2 size={13} className="shrink-0 text-accent" />
            <span className="truncate">{c.name}</span>
            {c.estimatedCount !== undefined && <span className="ml-auto text-[11px] text-muted">~{c.estimatedCount.toLocaleString()}</span>}
          </button>)}
        </>}
      </div>}
    </div>
  );
}
