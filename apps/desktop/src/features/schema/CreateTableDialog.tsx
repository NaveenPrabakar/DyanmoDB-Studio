import { useMemo, useState } from "react";
import { Plus, Trash2, CheckCircle2, AlertTriangle } from "lucide-react";
import type { CreateTableSpec, KeyType } from "@nosql-studio/shared-types";
import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { Modal, btn, btnPrimary } from "../../components/Modal";
import { GsiFields, TypeSelect, emptyGsi, toGsi, type GsiForm } from "./gsi";
import { accessPatternRoutes, type AccessPattern, type ModelIndex } from "./model";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function CreateTableDialog({ onClose }: { onClose: () => void }) {
  const { refreshTables, openTable } = useApp();
  const [name, setName] = useState("");
  const [pk, setPk] = useState(""); const [pkType, setPkType] = useState<KeyType>("S");
  const [hasSk, setHasSk] = useState(false); const [sk, setSk] = useState(""); const [skType, setSkType] = useState<KeyType>("S");
  const [onDemand, setOnDemand] = useState(true); const [read, setRead] = useState("5"); const [write, setWrite] = useState("5");
  const [protect, setProtect] = useState(false);
  const [gsis, setGsis] = useState<GsiForm[]>([]);
  const [patterns, setPatterns] = useState<AccessPattern[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setError(null);
    const parsed = gsis.map(toGsi);
    const bad = parsed.find((r) => "error" in r);
    if (bad && "error" in bad) return setError(bad.error);
    const spec: CreateTableSpec = {
      name: name.trim(),
      partitionKey: { name: pk.trim(), type: pkType },
      sortKey: hasSk ? { name: sk.trim(), type: skType } : undefined,
      billing: onDemand ? { mode: "on-demand" } : { mode: "provisioned", read: Number(read), write: Number(write) },
      deletionProtection: protect || undefined,
      gsis: parsed.flatMap((r) => ("gsi" in r ? [r.gsi] : [])),
    };
    setBusy("Creating…");
    const res = await studio.createTable(spec);
    if (!res.ok) { setBusy(null); return setError(res.error); }
    setBusy("Waiting for the table to become ACTIVE…"); // Data can't be read until it is
    for (const deadline = Date.now() + 90_000; Date.now() < deadline; await sleep(1500)) {
      const d = await studio.describeTable(spec.name);
      if (d.ok && d.data.status === "ACTIVE") break;
    }
    await refreshTables();
    openTable(spec.name);
    onClose();
  }

  const working = busy !== null;
  const modelIndexes = useMemo<ModelIndex[]>(() => [
    { name: "Table", partitionKey: pk, sortKey: hasSk ? sk : undefined },
    ...gsis.flatMap((g) => {
      const result = toGsi(g);
      return "gsi" in result ? [{ name: result.gsi.name, partitionKey: result.gsi.partitionKey.name, sortKey: result.gsi.sortKey?.name, projection: result.gsi.projection }] : [];
    }),
  ], [pk, sk, hasSk, gsis]);
  return (
    <Modal title="Create table" onClose={() => !working && onClose()} width={600}
      footer={<><button onClick={onClose} disabled={working} className={btn}>Cancel</button><button onClick={create} disabled={working || !name.trim() || !pk.trim() || (hasSk && !sk.trim())} className={btnPrimary}>{busy ?? "Create table"}</button></>}>
      <label className="block"><span className="text-muted">Table name</span><input aria-label="Table name" autoFocus className="mt-0.5 w-full" placeholder="e.g. Orders" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="grid grid-cols-[1fr_110px] gap-2">
        <label><span className="text-muted">Partition key</span><input aria-label="Partition key" className="mt-0.5 w-full" value={pk} onChange={(e) => setPk(e.target.value)} /></label>
        <label><span className="text-muted">Type</span><div className="mt-0.5"><TypeSelect label="Partition key type" value={pkType} onChange={setPkType} /></div></label>
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={hasSk} onChange={(e) => setHasSk(e.target.checked)} />Add a sort key</label>
      {hasSk && (
        <div className="grid grid-cols-[1fr_110px] gap-2">
          <label><span className="text-muted">Sort key</span><input aria-label="Sort key" className="mt-0.5 w-full" value={sk} onChange={(e) => setSk(e.target.value)} /></label>
          <label><span className="text-muted">Type</span><div className="mt-0.5"><TypeSelect label="Sort key type" value={skType} onChange={setSkType} /></div></label>
        </div>
      )}
      <div className="space-y-1.5 border-t border-border pt-3">
        <div className="text-muted">Capacity</div>
        <label className="flex items-center gap-2"><input type="radio" name="cap" checked={onDemand} onChange={() => setOnDemand(true)} />On-demand <span className="text-muted">(pay per request, nothing to size)</span></label>
        <label className="flex items-center gap-2"><input type="radio" name="cap" checked={!onDemand} onChange={() => setOnDemand(false)} />Provisioned</label>
        {!onDemand && (
          <div className="grid grid-cols-2 gap-2 pl-6">
            <label><span className="text-muted">Read units</span><input aria-label="Read units" className="mt-0.5 w-full" value={read} onChange={(e) => setRead(e.target.value)} /></label>
            <label><span className="text-muted">Write units</span><input aria-label="Write units" className="mt-0.5 w-full" value={write} onChange={(e) => setWrite(e.target.value)} /></label>
            <div className="col-span-2 text-[12px] text-muted">Indexes get the same capacity as the table.</div>
          </div>
        )}
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={protect} onChange={(e) => setProtect(e.target.checked)} />Turn on deletion protection</label>

      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex items-center justify-between"><span className="text-muted">Global secondary indexes ({gsis.length})</span>
          <button onClick={() => setGsis([...gsis, emptyGsi()])} className={`${btn} flex items-center gap-1 !py-1`}><Plus size={13} />Add index</button></div>
        {gsis.map((g, i) => (
          <div key={i} className="relative border border-border bg-bg/40 p-3">
            <button onClick={() => setGsis(gsis.filter((_, j) => j !== i))} aria-label="Remove this index" className="absolute right-2 top-2 rounded-sm p-1 text-muted hover:bg-border hover:text-fg"><Trash2 size={13} /></button>
            <GsiFields value={g} onChange={(v) => setGsis(gsis.map((x, j) => (j === i ? v : x)))} />
          </div>
        ))}
        <div className="text-[12px] text-muted">Local secondary indexes can only be defined when a table is created, and aren't offered here yet.</div>
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-medium">Access patterns ({patterns.length})</div>
            <div className="text-[12px] text-muted">Describe how the app will read data. We’ll check whether the table keys or a GSI support each pattern directly.</div>
          </div>
          <button onClick={() => setPatterns([...patterns, { name: "", partitionKey: "", sortKey: "" }])} className={`${btn} flex shrink-0 items-center gap-1 !py-1`}><Plus size={13} />Add</button>
        </div>
        {patterns.map((pattern, i) => {
          const routes = accessPatternRoutes(pattern, modelIndexes[0], modelIndexes.slice(1));
          return (
            <div key={i} className="space-y-2 border border-border bg-bg/40 p-3">
              <div className="flex items-center gap-2">
                <input aria-label="Access pattern name" className="min-w-0 flex-1" placeholder="e.g. Get orders for a customer" value={pattern.name} onChange={(e) => setPatterns(patterns.map((p, n) => n === i ? { ...p, name: e.target.value } : p))} />
                <button onClick={() => setPatterns(patterns.filter((_, n) => n !== i))} aria-label="Remove access pattern" className="rounded-sm p-1 text-muted hover:bg-border hover:text-danger"><Trash2 size={13} /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label><span className="text-muted">Partition key attribute</span><input aria-label="Access pattern partition key" className="mt-0.5 w-full" placeholder={pk || "e.g. customerId"} value={pattern.partitionKey} onChange={(e) => setPatterns(patterns.map((p, n) => n === i ? { ...p, partitionKey: e.target.value } : p))} /></label>
                <label><span className="text-muted">Sort key attribute <span className="text-muted">(optional)</span></span><input aria-label="Access pattern sort key" className="mt-0.5 w-full" placeholder="e.g. createdAt" value={pattern.sortKey ?? ""} onChange={(e) => setPatterns(patterns.map((p, n) => n === i ? { ...p, sortKey: e.target.value } : p))} /></label>
              </div>
              {pattern.partitionKey.trim() && (routes.length
                ? <div className="flex items-center gap-1 text-[12px] text-ok"><CheckCircle2 size={13} />Supported by {routes.join(", ")}</div>
                : <div className="flex items-center gap-1 text-[12px] text-amber-500"><AlertTriangle size={13} />No direct key match. Consider adding a GSI or revising the access pattern.</div>)}
            </div>
          );
        })}
      </div>
      <div className="space-y-1 border-t border-border pt-3">
        <div className="font-medium">Design preview</div>
        <div className="rounded-sm border border-border bg-bg/40 p-3 font-mono text-[12px]">
          <div>Table: {name.trim() || "(unnamed)"}</div>
          <div>Partition key: {pk.trim() || "(not set)"} ({pkType})</div>
          <div>Sort key: {hasSk ? `${sk.trim() || "(not set)"} (${skType})` : "none"}</div>
          <div>Capacity: {onDemand ? "on-demand" : `provisioned ${read} read / ${write} write`}</div>
          <div>Deletion protection: {protect ? "enabled" : "disabled"}</div>
          <div>Indexes: {modelIndexes.length - 1}{modelIndexes.length - 1 < gsis.length ? " (complete index fields to include them)" : ""}</div>
          {modelIndexes.length > 1 && <ul className="list-inside list-disc">
            {modelIndexes.slice(1).map((index, i) => <li key={`${index.name}:${i}`}>{index.name}: {index.partitionKey}{index.sortKey ? ` + ${index.sortKey}` : ""} ({index.projection})</li>)}
          </ul>}
          <div>Access patterns: {patterns.length ? `${patterns.filter((p) => accessPatternRoutes(p, modelIndexes[0], modelIndexes.slice(1)).length > 0).length}/${patterns.length} directly covered` : "none defined"}</div>
          {patterns.length > 0 && <ul className="mt-1 list-inside list-disc">
            {patterns.map((p, i) => <li key={i}>{p.name.trim() || `Pattern ${i + 1}`}: {p.partitionKey.trim() || "(partition key not set)"}{p.sortKey?.trim() ? ` + ${p.sortKey.trim()}` : ""} → {accessPatternRoutes(p, modelIndexes[0], modelIndexes.slice(1)).join(", ") || "no direct key match"}</li>)}
          </ul>}
        </div>
      </div>
      {error && <div className="rounded-sm bg-danger/15 p-2 text-danger">{error}</div>}
    </Modal>
  );
}
