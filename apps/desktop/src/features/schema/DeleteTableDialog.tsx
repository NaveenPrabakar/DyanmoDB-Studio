import { studio } from "../../lib/studio";
import { useApp } from "../../stores/app";
import { queryClient } from "../../lib/queryClient";
import { ConfirmByTyping } from "./ConfirmByTyping";

export function DeleteTableDialog({ table, onClose }: { table: string; onClose: () => void }) {
  const { closeTab, refreshTables } = useApp();
  return (
    <ConfirmByTyping title={`Delete table ${table}`} expected={table} action="Delete table" onClose={onClose}
      message={<>This permanently deletes <b>{table}</b> and <b>every item in it</b>, along with its indexes. It can't be undone. If you might need the data, export it first.</>}
      onRun={async (typed) => {
        const res = await studio.deleteTable(table, typed);
        if (!res.ok) return res.error;
        closeTab(table);
        queryClient.removeQueries({ queryKey: ["table", table] });
        await refreshTables();
        return null;
      }} />
  );
}
