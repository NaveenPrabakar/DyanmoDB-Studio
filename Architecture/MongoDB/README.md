# MongoDB in NoSQL Studio

[NoSQL Studio home](../../README.md) · [Shared architecture](../README.md) · [DynamoDB](../DynamoDB/README.md)

## Architecture

The MongoDB adapter uses the MongoDB Node.js driver in the Electron main process or web server. The workbench calls the shared service through IPC or the web API.

```mermaid
flowchart LR
    UI[React Object Explorer and collection tabs] --> Bridge[Electron IPC or web API]
    Bridge --> Service[Studio service]
    Service --> Core[DatabaseAdapter interface]
    Core --> Mongo[MongoDbAdapter]
    Mongo --> Driver[MongoDB Node.js driver]
    Driver --> DB[(MongoDB server or Atlas)]
    Service --> Store[(Connections and operation log)]
```

- `packages/mongodb-adapter` implements MongoDB operations and manages cursors and aggregation requests.
- `packages/database-core` defines the adapter interface and registry.
- `apps/desktop/core/service.ts` registers the MongoDB and DynamoDB adapters.
- `packages/shared-types` contains the request and response types used by the UI and service.

## Local development and deployment

Use Node.js 22 or newer and install the workspace dependencies with `npm ci`. Start the desktop app with `npm run dev`, or start the web app with `docker compose up --build` and open [localhost:3000](http://localhost:3000).

For a disposable local MongoDB instance, start the pinned Compose service from the repository root.

```powershell
docker compose -f tests/mongodb.compose.yml up -d --wait
```

In the desktop app, select **Connections → MongoDB** and enter `mongodb://127.0.0.1:27018/studio`. For a web container, the host address refers to the container itself. Start both services on the same Compose network instead.

```powershell
docker compose -f docker-compose.yml -f tests/mongodb.compose.yml up --build --wait
```

Use `mongodb://mongodb:27017/studio` in the web connection dialog with this combined setup. The test service uses temporary storage and is intended for local development. Stop the same Compose stack when finished.

## Example workflow

Open a collection in Object Explorer. In **Documents**, enter a filter such as `{"status":"active"}`, a sort such as `{"createdAt":-1}`, and an optional projection such as `{"status":1}`. Run the find and load additional pages as needed. Open a document to inspect its Extended JSON representation.

For aggregation, open **Aggregation** and enter a JSON pipeline such as `[{"$match":{"status":"active"}},{"$limit":20}]`. The result limit bounds the displayed results. Use **Indexes** for collection index management.

## Capabilities and limitations

MongoDB uses collection documents and JSON filters. DynamoDB PartiQL, table billing, managed backups, point-in-time recovery and DynamoDB vector search are unavailable through the MongoDB adapter. Aggregation output stages are unavailable in the workbench, and aggregation results are time limited. Imports and exports support JSON, JSON Lines and BSON.

## Integration tests

```powershell
docker compose -f tests/mongodb.compose.yml up -d --wait
npm run test:mongodb
docker compose -f tests/mongodb.compose.yml down
```

The suite uses a randomly named local database and removes it after the run. Set `MONGODB_TEST_URI` to use another local instance. CI runs the suite against the pinned Compose service. The regular `npm test` command runs unit tests without a MongoDB server.

## Browsing and documents

```mermaid
sequenceDiagram
    participant UI as Object Explorer
    participant Service as Studio service
    participant Adapter as MongoDB adapter
    participant DB as MongoDB
    UI->>Service: Request database catalog
    Service->>Adapter: mongoCatalog
    Adapter->>DB: List collections and available databases
    DB-->>Adapter: Catalog metadata
    Adapter-->>UI: Databases and collections
    UI->>Service: Find documents with filter, sort and projection
    Service->>Adapter: mongoFind
    Adapter->>DB: Open cursor
    Adapter-->>UI: Document page and continuation token
```

- Choose **MongoDB** in Connections and supply a MongoDB connection URI.
- Expand the connection in Object Explorer, select a database, and open a collection.
- Use JSON or Extended JSON for filters, sorting and projection. Load additional pages within the selected limit.
- Open documents to view or edit them. Existing document identifiers remain unchanged during replacement.
- The collection tabs provide document, aggregation and index views.

## Aggregation and indexes

```mermaid
flowchart LR
    P[JSON pipeline] --> A[MongoDB adapter]
    A --> D[(Collection)]
    D --> R[Limited results]
    R --> V[Document, table, JSON or tree view]
```

Aggregation results have a configurable limit and a time limit. A running aggregation can be cancelled. Index management supports listing, creating and dropping indexes through the collection’s **Indexes** tab.

## Data transfer

MongoDB collection imports and exports support JSON, JSON Lines and BSON. Extended JSON preserves BSON types in JSON representations. Exports use the current filter, sort and projection and require a document limit. Imports skip duplicate identifiers.

DynamoDB PartiQL and table-specific operations belong to the [DynamoDB guide](../DynamoDB/README.md).
