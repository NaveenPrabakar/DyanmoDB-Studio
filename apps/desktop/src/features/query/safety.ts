const withoutLiteralsAndComments = (statement: string) =>
  statement
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\r\n]*/g, " ");

export function statementTable(statement: string): string | null {
  const sql = withoutLiteralsAndComments(statement);
  const match = /\bfrom\s+("[^"]+"|[A-Za-z_][\w.$-]*)/i.exec(sql);
  return match ? match[1].replace(/^"|"$/g, "").replace(/""/g, '"') : null;
}

export function hasPartitionKeyEquality(statement: string, partitionKey: string): boolean {
  const sql = withoutLiteralsAndComments(statement);
  const where = /\bwhere\b([\s\S]*?)(?:\border\s+by\b|\blimit\b|\breturning\b|$)/i.exec(sql)?.[1];
  if (!where || /\bor\b/i.test(where)) return false;
  const quotedIdentifier = `"${partitionKey.replace(/"/g, '""')}"`;
  const identifier = /^[A-Za-z_][\w$]*$/.test(partitionKey)
    ? `(?:${quotedIdentifier}|${partitionKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`
    : quotedIdentifier;
  const condition = new RegExp(`(?:\\b[A-Za-z_][\\w$]*\\s*\\.\\s*)?(?:${identifier})\\s*=\\s*(?:\\?|:[A-Za-z_][\\w$]*|'(?:''|[^'])*'|[-+]?\\d+(?:\\.\\d+)?|true|false|null)`);
  return condition.test(where);
}

export interface AccessPathCandidate { source: string; partitionKey: string }
export interface QueryPlanHint {
  table: string;
  accessPath: string | null;
  partitionKey: string | null;
  likelyScan: boolean;
}

export function explainSelect(statement: string, table: string, candidates: AccessPathCandidate[]): QueryPlanHint {
  const match = candidates.find((candidate) => hasPartitionKeyEquality(statement, candidate.partitionKey));
  return {
    table,
    accessPath: match?.source ?? null,
    partitionKey: match?.partitionKey ?? null,
    likelyScan: !match,
  };
}
