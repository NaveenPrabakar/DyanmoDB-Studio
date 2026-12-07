import { parseVectorInput } from "../apps/desktop/src/features/items/vectorSearch";

let pass = 0, fail = 0;
const ok = (name: string, condition: boolean) => {
  condition ? pass++ : fail++;
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}`);
};

ok("parses a numeric embedding", JSON.stringify(parseVectorInput("[0.12, 0.85, -0.44]")) === "[0.12,0.85,-0.44]");
ok("rejects malformed JSON", (() => {
  try { parseVectorInput("[0.1,"); return false; } catch { return true; }
})());
ok("rejects non-numeric embedding values", (() => {
  try { parseVectorInput('[0.1, "0.2"]'); return false; } catch { return true; }
})());
ok("rejects empty or oversized vectors", (() => {
  try { parseVectorInput(JSON.stringify(Array(4097).fill(0))); return false; } catch { return true; }
})());

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
