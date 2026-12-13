import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Play, Plus, Pencil, Trash2, ChevronsDown, Table, Braces, Download, Upload, ListTree, FileText } from "lucide-react";
import type { EmbeddingModel, ExportSource, Item, ItemsRequest } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { useTableDetails } from "../../hooks/useTableDetails";
import { estimateReadCapacity } from "../../lib/readEstimate";
import { ResultViewer, type ResultView } from "./ResultViewer";
import { ItemEditor } from "./ItemEditor";
import { parseVectorInput } from "./vectorSearch";

const ExportDialog = lazy(() => import("../transfer/ExportDialog").then(({ ExportDialog }) => ({ default: ExportDialog })));
const ImportDialog = lazy(() => import("../transfer/ImportDialog").then(({ ImportDialog }) => ({ default: ImportDialog })));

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

  const [mode, setMode] = useState<"scan" | "query" | "vector">("scan");
  const [indexName, setIndexName] = useState("");
  const [vectorIndexName, setVectorIndexName] = useState("");
  const [vectorText, setVectorText] = useState("");
  const [embeddingText, setEmbeddingText] = useState("");
  const [vectorInputMode, setVectorInputMode] = useState<"text" | "vector">("text");
  const [embeddingModel, setEmbeddingModel] = useState<EmbeddingModel>("text-embedding-3-small");
  const [topK, setTopK] = useState(10);
  const [scores, setScores] = useState<number[]>([]);
  const [vectorInfo, setVectorInfo] = useState<string | null>(null);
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
  const selectedVectorIndex = details?.vectorIndexes.find((index) => index.name === vectorIndexName);
  const readTotals = useRef({ scanned: 0, capacity: 0 });
  const readEstimate = estimateReadCapacity(details?.sizeBytes);

  // Everything about the request except paging; export reuses it to read all pages.
  const baseRequest = () => ({
    table, mode: mode === "query" ? "query" as const : "scan" as const, forward,
    indexName: indexName || undefined,
    keyCondition: mode === "query" ? keyCond : undefined,
    filter: filter || undefined,
    names: parseObject(namesText, "Attribute names") as Record<string, string> | undefined,
    values: parseObject(valuesText, "Attribute values"),
  });
  const openExport = () => {
    try { setError(null); setExportSrc({ kind: "query", request: baseRequest() }); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };

  async function run(more = false, manual = false) {
    if (manual && mode === "scan") {
      const estimate = readEstimate
        ? `Rough whole-table baseline: ${readEstimate.toLocaleString()} RCU at eventual consistency, based on about ${details?.sizeBytes?.toLocaleString()} bytes.`
        : "A table-size estimate is unavailable.";
      if (!confirm(`This Scan reads evaluated items even when a filter hides them. Page size limits this request only; loading more keeps consuming read capacity.\n\n${estimate}\nDynamoDB rounds reads per item, so actual usage can be higher. Continue?`)) return;
    }
    setBusy(true);
    setError(null);
    setVectorInfo(null);
    try {
      if (mode === "vector") {
        if (!selectedVectorIndex) throw new Error("Select a vector index for this table.");
        const vector = vectorInputMode === "text"
          ? await studio.createEmbedding({
              text: embeddingText,
              model: embeddingModel,
              dimensions: selectedVectorIndex.dimensions,
            }).then((result) => {
              if (!result.ok) throw new Error(result.error);
              return result.data.vector;
            })
          : parseVectorInput(vectorText);
        if (vector.length !== selectedVectorIndex.dimensions) {
          throw new Error(`This index requires ${selectedVectorIndex.dimensions} dimensions; the pasted vector has ${vector.length}.`);
        }
        const res = await studio.searchVectors({ table, indexName: selectedVectorIndex.name, vector, topK });
        if (!res.ok) throw new Error(res.error);
        setItems(res.data.results.map((result) => result.item));
        setScores(res.data.results.map((result) => result.score));
        setLastKey(null);
        setSelected(null);
        setVectorInfo(`${res.data.results.length} results · ${res.data.ms} ms${res.data.vectorSearchRequestBytes === undefined ? "" : ` · ${res.data.vectorSearchRequestBytes} vector-search request bytes`}`);
        return;
      }
      setScores([]);
      const req: ItemsRequest = { ...baseRequest(), limit, startKey: more ? (lastKey ?? undefined) : undefined };
      const res = await studio.queryItems(req);
      if (!res.ok) throw new Error(res.error);
      const total = (more ? items.length : 0) + res.data.count;
      setItems((prev) => (more ? [...prev, ...res.data.items] : res.data.items));
      setLastKey(res.data.lastKey);
      if (!more) setSelected(null);
      if (!more) readTotals.current = { scanned: 0, capacity: 0 };
      readTotals.current.scanned += res.data.scannedCount;
      readTotals.current.capacity += res.data.consumedCapacity ?? 0;
      setStats(table, { rows: total, scanned: readTotals.current.scanned, ms: res.data.ms, cu: readTotals.current.capacity });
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
          <IconBtn icon={Play} label="Run" onClick={() => run(false, true)} disabled={busy} />
          <IconBtn icon={Plus} label="Add" onClick={() => setEditor({ item: newTemplate(), isNew: true })} disabled={readOnly} />
          <IconBtn icon={Pencil} label={readOnly ? "View" : "Edit"} onClick={() => sel && setEditor({ item: sel, isNew: false })} disabled={!sel} />
          <IconBtn icon={Trash2} label="Delete" onClick={remove} disabled={readOnly || !sel} />
          <IconBtn icon={Download} label="Export" onClick={openExport} disabled={mode === "vector"} />
          <IconBtn icon={Upload} label="Import" onClick={() => setImporting(true)} disabled={readOnly} />
          <span className="mx-1 h-5 w-px bg-border" />
          <select value={mode} onChange={(e) => setMode(e.target.value as "scan" | "query" | "vector")}><option value="scan">Scan</option><option value="query">Query</option><option value="vector">Vector search</option></select>
          {mode === "vector" ? (
            <select className="min-w-[220px]" value={vectorIndexName} onChange={(e) => setVectorIndexName(e.target.value)}>
              <option value="" disabled>{details?.vectorIndexes.length ? "Select vector index" : "No vector indexes found"}</option>
              {details?.vectorIndexes.map((index) => (
                <option key={index.name} value={index.name} disabled={!!index.status && index.status !== "ACTIVE"}>
                  {index.name} · {index.dimensions} dims · {index.distanceFunction}{index.status && index.status !== "ACTIVE" ? ` (${index.status})` : ""}
                </option>
              ))}
            </select>
          ) : (details?.indexes.length ?? 0) > 0 && (
            <select value={indexName} onChange={(e) => setIndexName(e.target.value)}>
              <option value="">Table (primary key)</option>
              {details!.indexes.map((i) => <option key={i.name} value={i.name}>{i.kind}: {i.name}</option>)}
            </select>
          )}
          {mode === "query" && <label className="flex items-center gap-1 text-muted"><input type="checkbox" checked={forward} onChange={(e) => setForward(e.target.checked)} className="accent-[rgb(var(--accent))]" />Ascending</label>}
          {mode !== "vector" && <label className="flex items-center gap-1 text-muted">Page size
            <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[25, 50, 100, 500].map((n) => <option key={n}>{n}</option>)}</select>
          </label>}
          {mode !== "vector" && <div className="ml-auto flex overflow-hidden rounded-sm border border-border">
            {([["table", Table], ["json", Braces], ["tree", ListTree], ["documents", FileText]] as const).map(([v, Icon]) => (
              <button key={v} title={`${v[0].toUpperCase()}${v.slice(1)} view`} aria-label={`${v} result view`} onClick={() => setView(v)} className={`px-2 py-1 ${view === v ? "bg-accent text-white" : "bg-raised hover:bg-border/60"}`}><Icon size={13} /></button>
            ))}
          </div>}
        </div>
        {mode === "scan" && (
          <div className="rounded-sm bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-500">
            A Scan reads evaluated items; filters do not reduce read capacity. Table size: {details?.sizeBytes == null ? "unknown" : `${(details.sizeBytes / 1024 / 1024).toFixed(1)} MB`}
            {readEstimate != null && <> · rough baseline {readEstimate.toLocaleString()} RCU at eventual consistency</>}
            {" "}· size and item count can be about 6 hours old; actual reads can be higher due to per-item rounding.
          </div>
        )}
        {mode === "vector" ? (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <select value={vectorInputMode} onChange={(e) => setVectorInputMode(e.target.value as "text" | "vector")}>
                <option value="text">Search from text</option><option value="vector">Paste embedding</option>
              </select>
              {vectorInputMode === "text" && (
                <>
                  <select value={embeddingModel} onChange={(e) => setEmbeddingModel(e.target.value as EmbeddingModel)} aria-label="Embedding model">
                    <option value="text-embedding-3-small" disabled={selectedVectorIndex !== undefined && selectedVectorIndex.dimensions > 1536}>text-embedding-3-small</option>
                    <option value="text-embedding-3-large" disabled={selectedVectorIndex !== undefined && selectedVectorIndex.dimensions > 3072}>text-embedding-3-large</option>
                    <option value="text-embedding-ada-002" disabled={selectedVectorIndex !== undefined && selectedVectorIndex.dimensions !== 1536}>text-embedding-ada-002</option>
                  </select>
                  <span className="text-[11px] text-muted">Text is sent to OpenAI using OPENAI_API_KEY; choose the same model used to build the index.</span>
                </>
              )}
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_120px] gap-1.5">
              <label className="min-w-0 text-[11px] text-muted">{vectorInputMode === "text" ? "Text to embed" : "Embedding JSON (dimension must match the vector index)"}
                <textarea className={`${input} mt-0.5 min-h-20 resize-y`} placeholder={vectorInputMode === "text" ? "Describe what you want to find…" : "[0.12, 0.85, 0.44, ...]"} value={vectorInputMode === "text" ? embeddingText : vectorText} onChange={(e) => vectorInputMode === "text" ? setEmbeddingText(e.target.value) : setVectorText(e.target.value)} />
              </label>
              <label className="text-[11px] text-muted">Top K (1-100)
                <input type="number" min={1} max={100} step={1} className={`${input} mt-0.5`} value={topK} onChange={(e) => setTopK(Number(e.target.value))} />
              </label>
            </div>
          </div>
        ) : <div className="grid grid-cols-2 gap-1.5">
          {mode === "query" && <input className={`${input} col-span-2`} placeholder="Key condition, e.g. userId = :id AND begins_with(createdAt, :day)" value={keyCond} onChange={(e) => setKeyCond(e.target.value)} />}
          <input className={input} placeholder="Filter expression, e.g. #n = :name" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <input className={input} placeholder='Attribute values, e.g. {":id": "abc"}' value={valuesText} onChange={(e) => setValuesText(e.target.value)} />
          <input className={`${input} col-span-2`} placeholder='Attribute names (optional), e.g. {"#n": "name"}' value={namesText} onChange={(e) => setNamesText(e.target.value)} />
        </div>}
        {error && <div className="rounded-sm bg-danger/15 px-2 py-1 text-danger">{error}</div>}
      </div>

      <div className="min-h-0 flex-1 overflow-auto bg-panel">
        <ResultViewer view={view} items={items} keyNames={keyNames} scores={mode === "vector" ? scores : undefined} selected={selected} onSelect={setSelected} onOpen={(i) => setEditor({ item: items[i], isNew: false })} />
      </div>

      <div className="flex items-center justify-between border-t border-border bg-raised px-2 py-1">
        <span className="text-muted">{mode === "vector" ? vectorInfo ?? `${items.length.toLocaleString()} nearest results` : `${items.length.toLocaleString()} item${items.length === 1 ? "" : "s"} loaded${lastKey ? " · more available" : ""}`}</span>
        {mode !== "vector" && <button onClick={() => run(true)} disabled={!lastKey || busy} className="flex items-center gap-1 rounded-sm border border-border bg-panel px-2 py-0.5 hover:bg-border/60"><ChevronsDown size={13} />Load more</button>}
      </div>

      <Suspense fallback={null}>
        {exportSrc && <ExportDialog source={exportSrc} name={table} onClose={() => setExportSrc(null)} />}
        {importing && <ImportDialog table={table} onClose={() => setImporting(false)} onDone={() => run()} />}
      </Suspense>
      {editor && (
        <ItemEditor initial={editor.item} isNew={editor.isNew} readOnly={readOnly} onClose={() => setEditor(null)}
          onSave={(item) => save(item, editor.isNew ? undefined : editor.item)} />
      )}
    </div>
  );
}
