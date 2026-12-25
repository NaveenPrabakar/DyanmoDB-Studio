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
