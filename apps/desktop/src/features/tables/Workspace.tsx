import { lazy, Suspense } from "react";
import { X, Table2, SquareTerminal, History } from "lucide-react";
import { useApp, isQueryTab, LOG_TAB } from "../../stores/app";

const MongoCollectionTab = lazy(() => import("./MongoCollectionTab").then(({ MongoCollectionTab }) => ({ default: MongoCollectionTab })));
const TableTab = lazy(() => import("./TableTab").then(({ TableTab }) => ({ default: TableTab })));
const QueryTab = lazy(() => import("../query/QueryTab").then(({ QueryTab }) => ({ default: QueryTab })));
const OperationLog = lazy(() => import("../oplog/OperationLog").then(({ OperationLog }) => ({ default: OperationLog })));

export function Workspace() {
  const { connection, openTabs, activeTab, setActiveTab, closeTab, queries } = useApp();
  const tabLabel = (t: string) => {
    if (t === LOG_TAB) return "Operation Log";
    if (t.startsWith("query:saved:")) {
      const query = queries.find((q) => `query:saved:${q.id}` === t);
      return query?.name ?? "Saved Query";
    }
    return isQueryTab(t) ? `Query ${t.split(":")[1]}` : t;
  };
  return (
    <main className="flex min-h-0 min-w-0 flex-col bg-bg">
      <div className="flex h-8 items-end gap-px overflow-x-auto border-b border-border bg-raised px-1 pt-1">
        {openTabs.map((t) => (
          <div key={t} onClick={() => setActiveTab(t)}
            className={`flex h-7 cursor-default items-center gap-1.5 rounded-t-sm border border-b-0 px-2 ${t === activeTab ? "border-border bg-panel font-medium" : "border-transparent text-muted hover:bg-border/40"}`}>
            {t === LOG_TAB ? <History size={13} className="text-amber-500" /> : isQueryTab(t) ? <SquareTerminal size={13} className="text-ok" /> : <Table2 size={13} className="text-accent" />} {tabLabel(t)}
            <button onClick={(e) => { e.stopPropagation(); closeTab(t); }} className="rounded-sm p-0.5 hover:bg-border"><X size={12} /></button>
          </div>
        ))}
      </div>
      {openTabs.length === 0 && <div className="grid flex-1 place-items-center text-muted">Open a {connection?.engine === "mongodb" ? "collection" : "table"} from the Server Browser to start exploring.</div>}
      {/* Tabs stay mounted so each keeps its query and results while hidden. */}
      {openTabs.map((t) => (
        <div key={t} className={t === activeTab ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
          <Suspense fallback={<div className="grid flex-1 place-items-center text-muted">Loading…</div>}>
            {t === LOG_TAB ? <OperationLog active={t === activeTab} /> : isQueryTab(t) ? <QueryTab id={t} /> : connection?.engine === "mongodb" ? <MongoCollectionTab collection={t} /> : <TableTab table={t} />}
          </Suspense>
        </div>
      ))}
    </main>
  );
}
