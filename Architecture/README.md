# NoSQL Studio Architecture

This folder contains the architecture documentation and diagrams for NoSQL Studio.

## Database engine contracts

The shared engine union is `dynamodb | mongodb`. DynamoDB connection fields remain
in `ConnectionConfig`; MongoDB is represented separately by
`MongoDbConnectionConfig`.

Database adapters expose `capabilities`, an explicit map of supported and
unsupported operations. Unsupported operations throw `UnsupportedCapabilityError`
and must include the engine-specific reason. They must not report success-shaped
no-ops.

Current compatibility decisions:

- DynamoDB supports PartiQL, table keys, PITR, backups, vector search, indexes,
  documents, and import/export.
- MongoDB supports documents, aggregation pipelines, indexes, and import/export
  as adapters implement them.
- MongoDB does not imply DynamoDB PartiQL, table-key, PITR, backup, or vector
  search behavior.

## Diagrams

- [System Architecture](./system-architecture.svg)
- [Web Authentication Flow](./web-auth-flow.svg)
- [Docker Deployment](./docker-deployment.svg)

## Mermaid Sources

The SVG files are supported by the Mermaid sources below:

```mermaid
flowchart LR
    Browser[Browser UI] -->|Authenticated API| Server[Express Server]
    Electron[Electron Renderer] -->|Context-isolated IPC| Main[Electron Main]
    Server --> Adapter[DynamoDB Adapter]
    Main --> Adapter
    Adapter --> DynamoDB[(DynamoDB)]
    Server --> Storage[(DATA_DIR<br/>JSON and operation logs)]
    Main --> Keychain[(OS Keychain)]
```

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Server

    User->>UI: Enter STUDIO_AUTH_TOKEN
    UI->>Server: GET /api/auth/check with X-Studio-Auth
    Server->>Server: Timing-safe token comparison
    alt Valid
        Server-->>UI: 200 OK
        UI->>UI: Store token for browser session
        UI->>Server: Authenticated API requests
    else Invalid
        Server-->>UI: 401 Authentication required
    end
```

```mermaid
flowchart TB
    User[Local or authorized browser] -->|localhost or reverse proxy| Compose[Docker Compose]
    Compose --> Container[NoSQL Studio container]
    Container --> AWS[AWS DynamoDB]
    Container --> Volume[(studio-data volume)]
    Host[Host ~/.aws] -.read-only profile mount.-> Container
```

## Design Summary

- The React UI communicates with a privileged backend through Electron preload IPC or HTTP API routes.
- AWS SDK operations are performed only by the Electron main process or Docker server.
- Access keys are not sent back to the UI after saved connections are loaded.
- Desktop secrets use OS keychain-backed encrypted storage.
- Docker secrets use `STUDIO_SECRET` and AES-256-GCM.
- Web deployments can require `STUDIO_AUTH_TOKEN` for API and UI access.
- Read-only and schema-change permissions are enforced by the application before destructive operations.
