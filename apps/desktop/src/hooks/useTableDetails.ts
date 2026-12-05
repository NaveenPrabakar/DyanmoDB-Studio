import { useQuery } from "@tanstack/react-query";
import type { TableDetails } from "@nosql-studio/shared-types";
import { studio } from "../lib/studio";

export function useTableDetails(name: string | null) {
  return useQuery<TableDetails>({
    queryKey: ["table", name],
    enabled: !!name,
    // While the table or an index is still being created/changed, keep checking until it settles.
    refetchInterval: (q) => {
      const d = q.state.data;
      return d && ((d.status && d.status !== "ACTIVE") || d.indexes.some((i) => i.status && i.status !== "ACTIVE")) ? 3000 : false;
    },
    queryFn: async () => {
      const res = await studio.describeTable(name!);
      if (!res.ok) throw new Error(res.error);
      return res.data;
    },
  });
}
