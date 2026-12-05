import type { GsiSpec, KeyType } from "@nosql-studio/shared-types";

export interface GsiForm { name: string; pk: string; pkType: KeyType; sk: string; skType: KeyType; projection: "ALL" | "KEYS_ONLY" }
export const emptyGsi = (): GsiForm => ({ name: "", pk: "", pkType: "S", sk: "", skType: "S", projection: "ALL" });

export function toGsi(f: GsiForm): { gsi: GsiSpec } | { error: string } {
  if (!f.name.trim()) return { error: "Give every index a name." };
  if (!f.pk.trim()) return { error: `Index "${f.name.trim()}": enter a partition key.` };
  return { gsi: { name: f.name.trim(), partitionKey: { name: f.pk.trim(), type: f.pkType }, sortKey: f.sk.trim() ? { name: f.sk.trim(), type: f.skType } : undefined, projection: f.projection } };
}

const TYPES: [KeyType, string][] = [["S", "String"], ["N", "Number"], ["B", "Binary"]];
export function TypeSelect({ value, onChange, disabled, label }: { value: KeyType; onChange: (t: KeyType) => void; disabled?: boolean; label: string }) {
  return <select aria-label={label} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value as KeyType)}>{TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>;
}

/** `known` maps attributes the table already declares to their type, so a clash can't be typed by accident. */
export function GsiFields({ value, onChange, known }: { value: GsiForm; onChange: (v: GsiForm) => void; known?: Map<string, KeyType> }) {
  const set = (patch: Partial<GsiForm>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-2">
      <label className="block"><span className="text-muted">Index name</span><input aria-label="Index name" className="mt-0.5 w-full" placeholder="e.g. by-email" value={value.name} onChange={(e) => set({ name: e.target.value })} /></label>
      <div className="grid grid-cols-[1fr_110px] gap-2">
        <label><span className="text-muted">Partition key</span><input aria-label="Index partition key" className="mt-0.5 w-full" value={value.pk} onChange={(e) => set({ pk: e.target.value, pkType: known?.get(e.target.value) ?? (known?.has(value.pk) ? "S" : value.pkType) })} /></label>
        <label><span className="text-muted">Type</span><div className="mt-0.5"><TypeSelect label="Index partition key type" value={known?.get(value.pk) ?? value.pkType} disabled={known?.has(value.pk)} onChange={(t) => set({ pkType: t })} /></div></label>
        <label><span className="text-muted">Sort key (optional)</span><input aria-label="Index sort key" className="mt-0.5 w-full" value={value.sk} onChange={(e) => set({ sk: e.target.value, skType: known?.get(e.target.value) ?? (known?.has(value.sk) ? "S" : value.skType) })} /></label>
        <label><span className="text-muted">Type</span><div className="mt-0.5"><TypeSelect label="Index sort key type" value={known?.get(value.sk) ?? value.skType} disabled={!value.sk.trim() || known?.has(value.sk)} onChange={(t) => set({ skType: t })} /></div></label>
      </div>
      {known && (value.pk && known.has(value.pk) || value.sk && known.has(value.sk)) && <div className="text-[12px] text-muted">That attribute already exists on the table, so its type is fixed.</div>}
      <label className="block"><span className="text-muted">Copy into the index</span>
        <select aria-label="Projection" className="mt-0.5 w-full" value={value.projection} onChange={(e) => set({ projection: e.target.value as GsiForm["projection"] })}>
          <option value="ALL">All attributes (fast reads, more storage)</option>
          <option value="KEYS_ONLY">Keys only (smaller; fetch the rest from the table)</option>
        </select></label>
    </div>
  );
}
