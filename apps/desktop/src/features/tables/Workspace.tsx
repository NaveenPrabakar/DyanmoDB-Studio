import { lazy, Suspense } from "react";
import { X, Table2, SquareTerminal, History, PanelsTopLeft, Plug } from "lucide-react";
import { useApp, isQueryTab, LOG_TAB } from "../../stores/app";

const MongoCollectionTab = lazy(() => import("./MongoCollectionTab").then(({ MongoCollectionTab }) => ({ default: MongoCollectionTab })));
const TableTab = lazy(() => import("./TableTab").then(({ TableTab }) => ({ default: TableTab })));
const QueryTab = lazy(() => import("../query/QueryTab").then(({ QueryTab }) => ({ default: QueryTab })));
const OperationLog = lazy(() => import("../oplog/OperationLog").then(({ OperationLog }) => ({ default: OperationLog })));

export function Workspace() {
  const { connection, openTabs, activeTab, setActiveTab, closeTab, queries, setShowConnect, newQuery } = useApp();
  const tabLabel = (t: string) => {
    if (t === LOG_TAB) return "Operation Log";
    if (t.startsWith("query:saved:")) {
      const query = queries.find((q) => `query:saved:${q.id}` === t);
      return query?.name ?? "Saved Query";
    }
    return isQueryTab(t) ? `Query ${t.split(":")[1]}` : t;
  };
  return (
    <main className="workbench-pane flex min-h-0 min-w-0 flex-col">
      <div role="tablist" aria-label="Workspace tabs" className="flex h-9 shrink-0 items-end gap-1 overflow-x-auto border-b border-border bg-raised px-2 pt-1">
        {openTabs.length === 0 && <span className="pane-heading self-center px-1">Workspace</span>}
        {openTabs.map((t) => (
          <div key={t} onClick={() => setActiveTab(t)}
            role="tab" aria-selected={t === activeTab} tabIndex={0} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setActiveTab(t); } }}
            className={`workspace-tab flex h-8 shrink-0 cursor-default items-center gap-1.5 rounded-t border border-b-0 px-2 ${t === activeTab ? "border-border bg-panel font-medium" : "border-transparent text-muted hover:bg-border/40"}`}>
            {t === LOG_TAB ? <History size={13} className="text-amber-500" /> : isQueryTab(t) ? <SquareTerminal size={13} className="text-ok" /> : <Table2 size={13} className="text-accent" />} {tabLabel(t)}
            <button aria-label={`Close ${tabLabel(t)}`} onClick={(e) => { e.stopPropagation(); closeTab(t); }} className="rounded-sm p-0.5 hover:bg-border"><X size={12} /></button>
          </div>
        ))}
      </div>
      {openTabs.length === 0 && <div className="grid flex-1 place-items-center p-6">
        <div className="max-w-sm text-center">
          <div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-xl border border-border bg-raised text-accent"><PanelsTopLeft size={24} /></div>
          <h1 className="text-lg font-semibold">Workspace</h1>
          <p className="mt-1 text-muted">{connection?.engine === "redis" ? `Connected to Redis database ${connection.redis?.database ?? 0}. Key browsing will be available with the Redis explorer.` : connection ? `Open a ${connection.engine === "mongodb" ? "collection" : "table"} in Object Explorer to inspect its data.` : "Connect to a database to browse objects and open a workspace."}</p>
          <div className="mt-4 flex justify-center">
            {!connection ? <button onClick={() => setShowConnect(true)} className="flex items-center gap-2 rounded bg-accent px-3 py-1.5 text-white dark:text-slate-950"><Plug size={15} />Connections</button> :
              connection.engine === "dynamodb" && <button onClick={() => newQuery()} className="flex items-center gap-2 rounded bg-accent px-3 py-1.5 text-white dark:text-slate-950"><SquareTerminal size={15} />New query</button>}
          </div>
        </div>
      </div>}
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
