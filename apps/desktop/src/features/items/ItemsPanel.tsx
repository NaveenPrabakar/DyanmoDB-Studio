import { useEffect, useRef, useState } from "react";
import { Play, Plus, Pencil, Trash2, ChevronsDown, Table, Braces, Download, Upload, ListTree, FileText } from "lucide-react";
import type { ExportSource, Item, ItemsRequest } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { useTableDetails } from "../../hooks/useTableDetails";
import { ResultViewer, type ResultView } from "./ResultViewer";
import { ItemEditor } from "./ItemEditor";
import { ExportDialog } from "../transfer/ExportDialog";
import { ImportDialog } from "../transfer/ImportDialog";

const parseObject = (text: string, label: string): Record<string, unknown> | undefined => {
  if (!text.trim()) return undefined;
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch { /* fall through */ }
  throw new Error(`${label} must be a JSON object, e.g. {":id": "abc"}`);
};

const IconBtn = ({ icon: Icon, label, onClick, disabled }: { icon: typeof Play; label: string; onClick: () => void; disabled?: boolean }) => (
  <button onClick={onClick} disabled={disabled} className="flex items-center gap-1 rounded-sm border border-border bg-raised px-2 py-1 hover:bg-border/60"><Icon size={13} />{label}</button>
);

export function ItemsPanel({ table }: { table: string }) {
  const { data: details } = useTableDetails(table);
  const readOnly = useApp((s) => s.connection?.readOnly ?? true);
  const setStats = useApp((s) => s.setStats);
  const keyNames = details?.keys.map((k) => k.name) ?? [];

  const [mode, setMode] = useState<"scan" | "query">("scan");
  const [indexName, setIndexName] = useState("");
  const [keyCond, setKeyCond] = useState("");
  const [filter, setFilter] = useState("");
  const [valuesText, setValuesText] = useState("");
  const [namesText, setNamesText] = useState("");
  const [limit, setLimit] = useState(50);
  const [forward, setForward] = useState(true);
  const [items, setItems] = useState<Item[]>([]);
  const [lastKey, setLastKey] = useState<Item | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [view, setView] = useState<ResultView>("table");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportSrc, setExportSrc] = useState<ExportSource | null>(null);
  const [importing, setImporting] = useState(false);
  const [editor, setEditor] = useState<{ item: Item; isNew: boolean } | null>(null);

  // Everything about the request except paging; export reuses it to read all pages.
  const baseRequest = () => ({
    table, mode, forward,
    indexName: indexName || undefined,
    keyCondition: mode === "query" ? keyCond : undefined,
    filter: filter || undefined,
    names: parseObject(namesText, "Attribute names") as Record<string, string> | undefined,
    values: parseObject(valuesText, "Attribute values"),
  });
  const openExport = () => {
    try { setError(null); setExportSrc({ kind: "query", request: baseRequest() }); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  async function run(more = false) {
    setBusy(true);
    setError(null);
    try {
      const req: ItemsRequest = { ...baseRequest(), limit, startKey: more ? (lastKey ?? undefined) : undefined };
      const res = await studio.queryItems(req);
      if (!res.ok) throw new Error(res.error);
      const total = (more ? items.length : 0) + res.data.count;
      setItems((prev) => (more ? [...prev, ...res.data.items] : res.data.items));
      setLastKey(res.data.lastKey);
      if (!more) setSelected(null);
      setStats(table, { rows: total, scanned: res.data.scannedCount, ms: res.data.ms, cu: res.data.consumedCapacity });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const started = useRef(false);
  useEffect(() => { if (!started.current) { started.current = true; run(); } }, []); // first open loads a page

  const keyOf = (item: Item): Item => Object.fromEntries(keyNames.map((k) => [k, item[k]]));
  const newTemplate = (): Item => Object.fromEntries((details?.keys ?? []).map((k) => [k.name, k.attrType === "N" ? 0 : ""]));

  const save = async (item: Item, original?: Item): Promise<string | null> => {
    if (keyNames.some((k) => item[k] === undefined)) return `Item must include its key attribute(s): ${keyNames.join(", ")}`;
    if (original && JSON.stringify(keyOf(original)) !== JSON.stringify(keyOf(item)) && !confirm("The key changed, so this will create a NEW item and leave the original in place. Continue?")) return null;
    if (!original && !confirm("Writes replace any existing item with the same key. Save?")) return null;
    const res = await studio.putItem(table, item);
    if (!res.ok) return res.error;
    setEditor(null);
    run();
    return null;
  };

  const remove = async () => {
    if (selected === null) return;
    const key = keyOf(items[selected]);
    if (!confirm(`Delete this item?\n\n${JSON.stringify(key)}`)) return;
    const res = await studio.deleteItem(table, key);
    if (!res.ok) return setError(res.error);
    run();
  };

  const sel = selected !== null ? items[selected] : null;
  const input = "w-full font-mono text-[12px]";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-1.5 border-b border-border bg-bg/40 p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <IconBtn icon={Play} label="Run" onClick={() => run()} disabled={busy} />
          <IconBtn icon={Plus} label="Add" onClick={() => setEditor({ item: newTemplate(), isNew: true })} disabled={readOnly} />
          <IconBtn icon={Pencil} label={readOnly ? "View" : "Edit"} onClick={() => sel && setEditor({ item: sel, isNew: false })} disabled={!sel} />
          <IconBtn icon={Trash2} label="Delete" onClick={remove} disabled={readOnly || !sel} />
          <IconBtn icon={Download} label="Export" onClick={openExport} />
          <IconBtn icon={Upload} label="Import" onClick={() => setImporting(true)} disabled={readOnly} />
          <span className="mx-1 h-5 w-px bg-border" />
          <select value={mode} onChange={(e) => setMode(e.target.value as "scan" | "query")}><option value="scan">Scan</option><option value="query">Query</option></select>
          {(details?.indexes.length ?? 0) > 0 && (
            <select value={indexName} onChange={(e) => setIndexName(e.target.value)}>
              <option value="">Table (primary key)</option>
              {details!.indexes.map((i) => <option key={i.name} value={i.name}>{i.kind}: {i.name}</option>)}
            </select>
          )}
          {mode === "query" && <label className="flex items-center gap-1 text-muted"><input type="checkbox" checked={forward} onChange={(e) => setForward(e.target.checked)} className="accent-[rgb(var(--accent))]" />Ascending</label>}
          <label className="flex items-center gap-1 text-muted">Page size
            <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[25, 50, 100, 500].map((n) => <option key={n}>{n}</option>)}</select>
          </label>
          <div className="ml-auto flex overflow-hidden rounded-sm border border-border">
            {([["table", Table], ["json", Braces], ["tree", ListTree], ["documents", FileText]] as const).map(([v, Icon]) => (
              <button key={v} title={`${v[0].toUpperCase()}${v.slice(1)} view`} aria-label={`${v} result view`} onClick={() => setView(v)} className={`px-2 py-1 ${view === v ? "bg-accent text-white" : "bg-raised hover:bg-border/60"}`}><Icon size={13} /></button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {mode === "query" && <input className={`${input} col-span-2`} placeholder="Key condition, e.g. userId = :id AND begins_with(createdAt, :day)" value={keyCond} onChange={(e) => setKeyCond(e.target.value)} />}
          <input className={input} placeholder="Filter expression, e.g. #n = :name" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <input className={input} placeholder='Attribute values, e.g. {":id": "abc"}' value={valuesText} onChange={(e) => setValuesText(e.target.value)} />
          <input className={`${input} col-span-2`} placeholder='Attribute names (optional), e.g. {"#n": "name"}' value={namesText} onChange={(e) => setNamesText(e.target.value)} />
        </div>
        {error && <div className="rounded-sm bg-danger/15 px-2 py-1 text-danger">{error}</div>}
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-panel">
        <ResultViewer view={view} items={items} keyNames={keyNames} selected={selected} onSelect={setSelected} onOpen={(i) => setEditor({ item: items[i], isNew: false })} />
      </div>

      <div className="flex items-center justify-between border-t border-border bg-raised px-2 py-1">
        <span className="text-muted">{items.length.toLocaleString()} item{items.length === 1 ? "" : "s"} loaded{lastKey ? " · more available" : ""}</span>
        <button onClick={() => run(true)} disabled={!lastKey || busy} className="flex items-center gap-1 rounded-sm border border-border bg-panel px-2 py-0.5 hover:bg-border/60"><ChevronsDown size={13} />Load more</button>
      </div>

      {exportSrc && <ExportDialog source={exportSrc} name={table} onClose={() => setExportSrc(null)} />}
      {importing && <ImportDialog table={table} onClose={() => setImporting(false)} onDone={() => run()} />}
      {editor && (
        <ItemEditor initial={editor.item} isNew={editor.isNew} readOnly={readOnly} onClose={() => setEditor(null)}
          onSave={(item) => save(item, editor.isNew ? undefined : editor.item)} />
      )}
    </div>
  );
}
