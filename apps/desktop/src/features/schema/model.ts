export interface AccessPattern {
  name: string;
  partitionKey: string;
  sortKey?: string;
}

export interface ModelIndex {
  name: string;
  partitionKey: string;
  sortKey?: string;
  projection?: string;
}

export function accessPatternRoutes(
  pattern: AccessPattern,
  table: ModelIndex,
  indexes: ModelIndex[],
): string[] {
  if (!pattern.partitionKey.trim()) return [];
  return [table, ...indexes]
    .filter((index) =>
      index.partitionKey.trim() === pattern.partitionKey.trim() &&
      (!pattern.sortKey?.trim() || index.sortKey?.trim() === pattern.sortKey.trim()),
    )
    .map((index) => index.name);
}
