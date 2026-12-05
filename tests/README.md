Ad-hoc tests used while building (not wired into npm scripts yet; Vitest + Playwright setup is on the roadmap).

- `schema.test.ts`, `transfer.test.ts`, `oplog.test.ts`, `query-safety.test.ts`, `modeling.test.ts`: bundle with esbuild and run with node. They use fake DynamoDB clients.
  `npx esbuild tests/schema.test.ts --bundle --platform=node --format=esm --outfile=/tmp/t.mjs --banner:js="import{createRequire}from'module';const require=createRequire(import.meta.url);" && node /tmp/t.mjs`
- `mock-dynamodb.mjs`: a small stateful fake DynamoDB (port 8003) for browser tests.
- `e2e_schema.py`: Playwright script that drives the whole schema flow against that mock
  (run the mock, then `DATA_DIR=/tmp/d PORT=3995 node apps/desktop/dist-server/server.cjs`).
- `mock-dynamodb-items.mjs` + `e2e_oplog.py`: an item-keeping fake DynamoDB (port 8004) and the Playwright script that makes changes through the UI, reads the log, restores/undoes and checks the fake's data.
