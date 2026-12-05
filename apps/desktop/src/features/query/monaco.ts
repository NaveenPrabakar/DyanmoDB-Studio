// Monaco, bundled locally (no CDN, so it works offline and under the app's CSP).
import * as core from "monaco-editor/esm/vs/editor/edcore.main";
import "monaco-editor/esm/vs/basic-languages/sql/sql.contribution"; // PartiQL is close enough to SQL for highlighting
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import { useApp } from "../../stores/app";

export const monaco = core as unknown as typeof import("monaco-editor");

(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = { getWorker: () => new EditorWorker() };

const KEYWORDS = ["SELECT", "FROM", "WHERE", "AND", "OR", "NOT", "IN", "BETWEEN", "ORDER BY", "ASC", "DESC", "INSERT INTO", "VALUE", "UPDATE", "SET", "REMOVE", "DELETE FROM",
  "begins_with", "contains", "attribute_type", "size", "EXISTS", "MISSING", "IS MISSING", "IS NOT MISSING"];

let registered = false;
export function setupMonaco() {
  if (registered) return;
  registered = true;
  monaco.languages.registerCompletionItemProvider("sql", {
    triggerCharacters: ['"', " "],
    provideCompletionItems(model, pos) {
      const word = model.getWordUntilPosition(pos);
      const range = { startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
      const afterQuote = model.getValueInRange({ startLineNumber: pos.lineNumber, endLineNumber: pos.lineNumber, startColumn: Math.max(1, word.startColumn - 1), endColumn: word.startColumn }) === '"';
      const { CompletionItemKind } = monaco.languages;
      return {
        suggestions: [
          ...KEYWORDS.map((k) => ({ label: k, kind: CompletionItemKind.Keyword, insertText: k, range })),
          ...useApp.getState().tables.map((t) => ({ label: t, detail: "table", kind: CompletionItemKind.Struct, insertText: afterQuote ? `${t}"` : `"${t}"`, range })),
        ],
      };
    },
  });
}
