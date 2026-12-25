import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Item } from "@nosql-studio/shared-types";
import { DataGrid } from "./DataGrid";

export type ResultView = "table" | "json" | "tree" | "documents";

const isBranch = (value: unknown) => value !== null && typeof value === "object";
const scalar = (value: unknown) => value === null ? "null" : typeof value === "string" ? JSON.stringify(value) : String(value);

function TreeNode({ label, value, depth = 0 }: { label: string; value: unknown; depth?: number }) {
  const [open, setOpen] = useState(depth < 2);
  if (!isBranch(value)) return (
    <div className="flex items-start gap-1 py-0.5 font-mono text-[12px]" style={{ paddingLeft: depth * 16 }}>
      <span className="w-4 shrink-0" /><span className="text-accent">{label}</span><span className="text-muted">:</span><span className="break-all">{scalar(value)}</span>
    </div>
  );
  const entries = Array.isArray(value) ? value.map((v, i) => [`[${i}]`, v] as const) : Object.entries(value);
  return (
    <div>
      <button onClick={() => setOpen(!open)} className="flex items-center gap-1 py-0.5 text-left font-mono text-[12px]" style={{ paddingLeft: depth * 16 }}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <span className="text-accent">{label}</span><span className="text-muted">{Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}</span>
      </button>
      {open && entries.map(([key, child]) => <TreeNode key={`${depth}:${key}`} label={key} value={child} depth={depth + 1} />)}
    </div>
  );
}

function DocumentTabs({ items, keyNames, scores, selected, onSelect }: {
  items: Item[]; keyNames: string[]; scores?: number[]; selected: number | null; onSelect: (index: number) => void;
}) {
  const [active, setActive] = useState(0);
  const index = Math.min(selected ?? active, Math.max(items.length - 1, 0));
  const label = (item: Item, i: number) => {
    const key = keyNames.map((name) => `${name}=${scalar(item[name])}`).join(", ");
    return key ? `${i + 1}: ${key}` : `Document ${i + 1}`;
  };
  if (!items.length) return <div className="grid h-full place-items-center text-muted">No items</div>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div role="tablist" aria-label="Result documents" className="flex shrink-0 overflow-x-auto border-b border-border bg-raised">
        {items.map((item, i) => (
          <button key={i} role="tab" aria-selected={index === i} onClick={() => { setActive(i); onSelect(i); }}
            className={`max-w-[260px] shrink-0 truncate border-r border-border px-3 py-1 text-[12px] ${index === i ? "bg-panel text-accent" : "hover:bg-border/40"}`}>
            {label(item, i)}{scores ? ` · score ${scores[i]}` : ""}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="min-h-0 flex-1 overflow-auto p-2">
        {scores && <div className="mb-2 text-[12px] text-muted">Score: {scores[index]}</div>}
        <TreeNode label="document" value={items[index]} />
      </div>
    </div>
  );
}

export function ResultViewer({ view, items, keyNames, scores, selected, onSelect, onOpen }: {
  view: ResultView; items: Item[]; keyNames: string[]; scores?: number[]; selected: number | null;
  onSelect: (index: number) => void; onOpen: (index: number) => void;
}) {
  if (view === "table") return <DataGrid items={items} keyNames={keyNames} scores={scores} selected={selected} onSelect={onSelect} onOpen={onOpen} />;
  if (view === "json") return <pre className="p-3 font-mono text-[12px]">{JSON.stringify(scores ? items.map((item, i) => ({ score: scores[i], item })) : items, null, 2)}</pre>;
  if (view === "documents") return <DocumentTabs items={items} keyNames={keyNames} scores={scores} selected={selected} onSelect={onSelect} />;
  if (!items.length) return <div className="grid h-full place-items-center text-muted">No items</div>;
  return <div className="p-2"><TreeNode label="results" value={scores ? items.map((item, i) => ({ score: scores[i], item })) : items} /></div>;
}
