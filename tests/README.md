Run the unit tests with `npm test`. The runner bundles each TypeScript test with esbuild and executes it in a
separate Node process. Unit tests use fake DynamoDB adapters/clients and do not require AWS credentials.

- `mock-dynamodb.mjs` and `mock-dynamodb-items.mjs` provide local DynamoDB-protocol fakes for browser tests.
- `e2e_schema.py` and `e2e_oplog.py` drive the app in Playwright against those mocks. GitHub Actions builds the web app,
  starts the mock and app servers, and runs both browser suites on every push and pull request.

For MongoDB integration tests, start the pinned local service and run the suite from the repository root.

```powershell
docker compose -f tests/mongodb.compose.yml up -d --wait
npm run test:mongodb
docker compose -f tests/mongodb.compose.yml down
```

The suite uses a temporary database. See the [MongoDB guide](../Architecture/MongoDB/README.md) for configuration and supported workflows.
