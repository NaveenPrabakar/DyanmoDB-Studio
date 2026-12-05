import { useState } from "react";
import { Play, Eraser, ChevronsDown, Table, Braces, Download, Bookmark } from "lucide-react";
import type { ExportSource, Item } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { DataGrid } from "../items/DataGrid";
import { ItemEditor } from "../items/ItemEditor";
import { SqlEditor } from "./SqlEditor";
import { ExportDialog } from "../transfer/ExportDialog";
import { SaveQueryDialog } from "./SaveQueryDialog";
import { hasPartitionKeyEquality, statementTable } from "./safety";

const HISTORY_KEY = "nosql-studio.history";
const PAGE_SIZE_KEY = "nosql-studio.query-page-size";
const PAGE_SIZES = [25, 50, 100, 500] as const;
const partitionKeyCache = new Map<string, string>();
const loadHistory = (): string[] => { try { return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]"); } catch { return []; } };
const loadPageSize = (): number => {
  try {
    const saved = Number(localStorage.getItem(PAGE_SIZE_KEY));
    return PAGE_SIZES.includes(saved as (typeof PAGE_SIZES)[number]) ? saved : 100;
  } catch { return 100; }
};
const remember = (s: string): string[] => {
  const next = [s, ...loadHistory().filter((h) => h !== s)].slice(0, 50);
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  return next;
};
const isSelect = (s: string) => /^\s*select\b/i.test(s);

export function QueryTab({ id }: { id: string }) {
  const draft = useApp((s) => s.drafts[id] ?? "");
  const readOnly = useApp((s) => s.connection?.readOnly ?? true);
  const connection = useApp((s) => s.connection);
  const setStats = useApp((s) => s.setStats);
  const storedParams = useApp((s) => s.queryParams[id] ?? "");
  const setDraft = useApp((s) => s.setDraft);
  const setQueryParams = useApp((s) => s.setQueryParams);
  const queries = useApp((s) => s.queries);
  const saveQuery = useApp((s) => s.saveQuery);

  const [text, setText] = useState(draft);
  const [paramsText, setParamsText] = useState(storedParams);
  const [saving, setSaving] = useState(false);
  const [limit, setLimit] = useState(loadPageSize);
  const [items, setItems] = useState<Item[]>([]);
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [view, setView] = useState<"grid" | "json">("grid");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [viewing, setViewing] = useState<Item | null>(null);
  const [exportSrc, setExportSrc] = useState<ExportSource | null>(null);
  const [history, setHistory] = useState<string[]>(loadHistory);
  const savedId = id.startsWith("query:saved:") ? id.slice("query:saved:".length) : undefined;
  const existing = queries.find((q) => q.id === savedId);

  const parseParams = (): unknown[] | undefined => {
    if (!paramsText.trim()) return undefined;
    let v: unknown;
    try { v = JSON.parse(paramsText); } catch { throw new Error('Parameters must be a JSON array for the ? placeholders, e.g. ["abc", 42]'); }
    if (!Array.isArray(v)) throw new Error('Parameters must be a JSON array, e.g. ["abc", 42]');
    return v;
  };
  const openExport = () => {
    try { setError(null); setExportSrc({ kind: "statement", statement: text.trim(), parameters: parseParams() }); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  async function run(more = false) {
    const statement = text.trim();
    if (!statement || busy) return;
    const select = isSelect(statement);
    if (!more && !select && !confirm(`This is a write statement and can modify data:\n\n${statement}\n\nRun it?`)) return;
    let safetyNote: string | null = null;
    if (!more && select) {
      const table = statementTable(statement);
      if (!table) {
        safetyNote = "Could not identify the target table; the scan warning may be unavailable.";
      } else {
        const cacheKey = `${connection?.id}:${connection?.region}:${connection?.endpoint ?? ""}:${table}`;
        let partitionKey = partitionKeyCache.get(cacheKey);
        if (!partitionKey) {
          try {
            const schema = await studio.describeTable(table);
            if (schema.ok) {
              partitionKey = schema.data.keys.find((key) => key.type === "HASH")?.name;
              if (partitionKey) partitionKeyCache.set(cacheKey, partitionKey);
              else safetyNote = `Could not identify the partition key for "${table}"; the scan warning may be unavailable.`;
            } else {
              safetyNote = `Could not verify the partition key for "${table}": ${schema.error}`;
            }
          } catch (e) {
            safetyNote = `Could not verify the partition key for "${table}": ${e instanceof Error ? e.message : String(e)}`;
          }
        }
        if (partitionKey && !hasPartitionKeyEquality(statement, partitionKey)) {
          if (!confirm(`This SELECT has no recognized equality condition on partition key "${partitionKey}" for "${table}". It may scan the full table and consume substantial read capacity.\n\nPage size limits each request's returned results; it does not guarantee a cap on total read capacity. Continue?`)) return;
          safetyNote = `Potential full-table scan on "${table}". Page size is per request, not a total capacity limit.`;
        }
      }
    }
    setBusy(true); setError(null); setMessage(null);
    try {
      const parameters = parseParams();
      const res = await studio.executeStatement({ statement, parameters, limit, nextToken: more ? (nextToken ?? undefined) : undefined });
      if (!res.ok) throw new Error(res.error);
      const d = res.data;
      setItems((prev) => (more ? [...prev, ...d.items] : d.items));
      setNextToken(d.nextToken);
      if (!more) setSelected(null);
      setStats(id, { rows: (more ? items.length : 0) + d.items.length, ms: d.ms, cu: d.consumedCapacity });
      if (select) {
        const capacity = d.consumedCapacity == null ? "capacity unavailable" : `${d.consumedCapacity} capacity units`;
        setMessage(`${d.items.length} rows returned in ${d.ms} ms · ${capacity}${more ? " · additional page" : ""}${safetyNote ? ` · ${safetyNote}` : ""}`);
      } else if (d.items.length === 0) setMessage(`Statement executed in ${d.ms} ms.`);
      setHistory(remember(statement));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-bg/40 p-2">
        <button onClick={() => run()} disabled={busy} title="Run (Ctrl+Enter)" className="flex items-center gap-1 rounded-sm bg-accent px-2.5 py-1 text-white"><Play size={13} />Run</button>
        <button onClick={() => { setText(""); setDraft(id, ""); }} className="flex items-center gap-1 rounded-sm border border-border bg-raised px-2 py-1 hover:bg-border/60"><Eraser size={13} />Clear</button>
        <button onClick={openExport} disabled={!isSelect(text.trim())} title="Export every row this SELECT returns" className="flex items-center gap-1 rounded-sm border border-border bg-raised px-2 py-1 hover:bg-border/60"><Download size={13} />Export</button>
        <button onClick={() => setSaving(true)} disabled={!text.trim()} className="flex items-center gap-1 rounded-sm border border-border bg-raised px-2 py-1 hover:bg-border/60"><Bookmark size={13} />{existing ? "Update" : "Save"}</button>
        <select value="" onChange={(e) => { if (e.target.value) { setText(e.target.value); setDraft(id, e.target.value); } }} className="max-w-[260px]">
          <option value="">History ({history.length})…</option>
          {history.map((h, i) => <option key={i} value={h}>{h.replace(/\s+/g, " ").slice(0, 80)}</option>)}
        </select>
        <label className="flex items-center gap-1 text-muted" title="Applies to each request; Load more may issue more requests. This is not a total capacity cap.">Page size
          <select value={limit} onChange={(e) => {
            const size = Number(e.target.value);
            setLimit(size);
            try { localStorage.setItem(PAGE_SIZE_KEY, String(size)); } catch { /* storage unavailable */ }
          }}>{PAGE_SIZES.map((n) => <option key={n}>{n}</option>)}</select>
        </label>
        <input className="min-w-[160px] flex-1 font-mono text-[12px]" placeholder='Parameters for ? placeholders, e.g. ["abc", 42]' value={paramsText} onChange={(e) => { setParamsText(e.target.value); setQueryParams(id, e.target.value); }} />
        <span className="text-[11px] text-muted">{readOnly ? "Read-only: SELECT only" : "Read / write"}</span>
        <div className="flex overflow-hidden rounded-sm border border-border">
          {([["grid", Table], ["json", Braces]] as const).map(([v, Icon]) => (
            <button key={v} title={v === "grid" ? "Grid view" : "JSON view"} onClick={() => setView(v)} className={`px-2 py-1 ${view === v ? "bg-accent text-white" : "bg-raised hover:bg-border/60"}`}><Icon size={13} /></button>
          ))}
        </div>
      </div>

      <div className="h-[200px] min-h-[90px] resize-y overflow-hidden border-b border-border"><SqlEditor value={text} onChange={(v) => { setText(v); setDraft(id, v); }} onRun={() => run()} /></div>

      {error && <div className="bg-danger/15 px-3 py-1.5 text-danger">{error}</div>}
      {message && <div className={`${message.includes("Potential full-table scan") || message.includes("Could not ") ? "bg-amber-500/15 text-amber-500" : "bg-ok/15 text-ok"} px-3 py-1.5`}>{message}</div>}

      <div className="min-h-0 flex-1 overflow-auto">
        {view === "grid"
          ? <DataGrid items={items} keyNames={[]} selected={selected} onSelect={setSelected} onOpen={(i) => setViewing(items[i])} />
          : <pre className="p-3 font-mono text-[12px]">{JSON.stringify(items, null, 2)}</pre>}
      </div>

      <div className="flex items-center justify-between border-t border-border bg-raised px-2 py-1">
        <span className="text-muted">{items.length.toLocaleString()} row{items.length === 1 ? "" : "s"}{nextToken ? " · more available" : ""} · page size {limit} per request · Ctrl+Enter to run</span>
        <button onClick={() => run(true)} disabled={!nextToken || busy} className="flex items-center gap-1 rounded-sm border border-border bg-panel px-2 py-0.5 hover:bg-border/60"><ChevronsDown size={13} />Load more</button>
      </div>

      {exportSrc && <ExportDialog source={exportSrc} name="query-results" onClose={() => setExportSrc(null)} />}
      {saving && <SaveQueryDialog statement={text} parameters={(() => {
        try {
          if (!paramsText.trim()) return undefined;
          const parsed = JSON.parse(paramsText);
          return Array.isArray(parsed) ? parsed : undefined;
        } catch { return undefined; }
      })()} existing={existing} onSave={saveQuery} onClose={() => setSaving(false)} />}
      {viewing && <ItemEditor initial={viewing} isNew={false} readOnly onSave={async () => null} onClose={() => setViewing(null)} />}
    </div>
  );
}
