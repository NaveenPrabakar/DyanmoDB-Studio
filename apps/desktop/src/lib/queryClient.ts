import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
export const refreshTable = (table: string) => queryClient.invalidateQueries({ queryKey: ["table", table] });
