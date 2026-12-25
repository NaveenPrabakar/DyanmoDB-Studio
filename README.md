# NoSQL Studio

<p align="center">
  <img src="./Images/logo.png" alt="NoSQL Studio logo" width="520">
</p>

## MongoDB integration tests

The integration suite uses an isolated, randomly named database and removes it after the run. It requires Docker Compose and Node.js 22 or newer.

```powershell
docker compose -f tests/mongodb.compose.yml up -d --wait
npm run test:mongodb
docker compose -f tests/mongodb.compose.yml down
```

The pinned test service listens on `127.0.0.1:27018`. Set `MONGODB_TEST_URI` to use another local MongoDB instance. The regular `npm test` suite does not require MongoDB.

<p align="center">
  <strong>A desktop and Docker workbench for DynamoDB</strong>
</p>

```mermaid
flowchart LR
    A[Browse tables] --> B[Query and edit]
    B --> C[Import or export]
    C --> D[Manage safely]

    D --> E[(DynamoDB)]
    D --> F[(Operation log)]

    style A fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style B fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style C fill:#1e293b,stroke:#34d399,color:#f8fafc
    style D fill:#1e293b,stroke:#fbbf24,color:#f8fafc
    style E fill:#172554,stroke:#60a5fa,color:#dbeafe
    style F fill:#172554,stroke:#60a5fa,color:#dbeafe
```

## Start here

```mermaid
flowchart TD
    X{Choose a runtime} -->|Windows desktop| D[Electron app]
    X -->|Browser via Docker| C[Docker container]
    D --> Q[Connect to AWS or DynamoDB Local]
    C --> Q
    Q --> T[(DynamoDB)]

    style X fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style D fill:#172554,stroke:#60a5fa,color:#dbeafe
    style C fill:#172554,stroke:#60a5fa,color:#dbeafe
    style Q fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style T fill:#1e293b,stroke:#34d399,color:#f8fafc
```

### Windows desktop

```powershell
npm install
npm run dev
npm run typecheck
```

Build the Windows installer:

```powershell
npm run package:win -w @nosql-studio/desktop
```

The installer is written to `release/`.

The web build lazy-loads query, table, transfer, and AI features. CI checks that the initial JavaScript stays below 450 KiB gzip and that no individual JavaScript chunk exceeds 900 KiB gzip.

### Docker

```powershell
docker compose up --build
```

Open `http://localhost:3000`.

```mermaid
sequenceDiagram
    participant Host
    participant Compose
    participant Studio
    participant DynamoDB

    Host->>Compose: docker compose up
    Compose->>Studio: Start server on localhost:3000
    Host->>Studio: Open browser
    Studio->>DynamoDB: Signed AWS SDK requests
```

No AWS account? Start DynamoDB Local:

```powershell
docker run -p 8000:8000 amazon/dynamodb-local
```

Then select **DynamoDB Local** in the connect dialog.

## Docker configuration

| Setting | Purpose |
|---|---|
| `AWS_ACCESS_KEY_ID` | AWS access key |
| `AWS_SECRET_ACCESS_KEY` | AWS secret key |
| `AWS_SESSION_TOKEN` | Temporary AWS session token |
| `AWS_REGION` | Default region |
| `OPENAI_API_KEY` | DyanoPilot OpenAI provider |
| `GEMINI_API_KEY` | DyanoPilot Gemini provider |
| `STUDIO_AUTH_TOKEN` | Protects browser and API access |
| `STUDIO_SECRET` | Encrypts saved access keys |
| `PORT` | Server port; default `3000`, range `1`–`65535` |
| `RATE_LIMIT_WINDOW_MS` | API request-limit window in milliseconds; default `60000`, range `1`–`86400000` |
| `RATE_LIMIT_MAX` | Maximum POST requests and auth checks per window and client IP; default `240`, range `1`–`1000000` |
| `AUTH_RATE_LIMIT_WINDOW_MS` | Failed authentication window in milliseconds; default `60000`, range `1`–`86400000` |
| `AUTH_RATE_LIMIT_MAX` | Failed authentication attempts per window and client IP; default `5`, range `1`–`1000` |
| `MAX_UPLOAD_MB` | Import upload limit; default `512`, range `1`–`10240` |

Numeric settings are validated when the server starts. Invalid, fractional, or out-of-range values stop startup with an error naming the setting.

Web mode currently supports one active browser session at a time because its database adapter and connection permissions are process-wide. The authenticated browser receives an HttpOnly session cookie; other browser sessions are refused until the active session has been idle for 30 minutes. On expiry, the server closes its database connection before admitting another session. This restriction applies only to web mode; the desktop app is unchanged.

Set values in the Windows environment or `.env`.

```mermaid
flowchart LR
    P[.env or host environment] --> C[Docker Compose]
    C --> S[Studio server]
    C --> V[(studio-data volume)]
    H[Host ~/.aws] -.read-only.-> S
    S --> D[(AWS or DynamoDB Local)]

    style P fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style C fill:#172554,stroke:#60a5fa,color:#dbeafe
    style S fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style V fill:#1e293b,stroke:#fbbf24,color:#f8fafc
    style H fill:#1e293b,stroke:#f472b6,color:#f8fafc
    style D fill:#1e293b,stroke:#34d399,color:#f8fafc
```

## What you can do

| Browser | Editor | Transfer | Administration |
|---|---|---|---|
| Tables and indexes | Monaco PartiQL | JSON / JSONL | Create tables |
| Scan or key query | Completion | CSV / BSON | Add or delete indexes |
| Vector search | Parameters | PartiQL INSERT | TTL and capacity |
| Table / JSON / tree views | Query history | Import preview | Backups and PITR |

```mermaid
mindmap
  root((NoSQL Studio))
    Explore
      Tables
      Items
      Indexes
      Vector search
    Develop
      PartiQL
      Saved queries
      Parameters
      DyanoPilot
    Move data
      JSON
      JSON Lines
      CSV
      BSON
    Protect
      Read-only mode
      Schema gate
      Confirmation
      Operation log
```

## Query workflow

```mermaid
flowchart LR
    E[Write PartiQL] --> P{Read or write?}
    P -->|SELECT| X[Execute]
    P -->|INSERT / UPDATE / DELETE| Y[Confirm]
    Y --> X
    X --> R[Table / JSON / tree / tabs]
    R --> O[Export pages]

    style E fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style P fill:#172554,stroke:#60a5fa,color:#dbeafe
    style X fill:#1e293b,stroke:#34d399,color:#f8fafc
    style Y fill:#1e293b,stroke:#fb7185,color:#f8fafc
    style R fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style O fill:#1e293b,stroke:#fbbf24,color:#f8fafc
```

- Open **Toolbar → New PartiQL query** or **File → New Query**.
- Use `Ctrl+Enter` to run and `?` parameters with a JSON array.
- Select table, JSON, tree, or per-document result views.
- **Explain (estimate)** gives a local partition-key heuristic, not an execution plan.
- Read-only connections can run `SELECT` only.
- Saved queries are stored with their parameters, folders, and favorites.

## Import and export

```mermaid
flowchart LR
    I[Source file] --> V[Preview and validate]
    V -->|Valid| W[Batch DynamoDB writes]
    V -->|Invalid| X[Skip / report]

    D[(DynamoDB)] --> S[Stream pages]
    S --> T[Temporary export]
    T --> F[JSON / JSONL / CSV / BSON / PartiQL]

    style I fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style V fill:#172554,stroke:#60a5fa,color:#dbeafe
    style W fill:#1e293b,stroke:#34d399,color:#f8fafc
    style X fill:#1e293b,stroke:#fb7185,color:#f8fafc
    style D fill:#1e293b,stroke:#34d399,color:#f8fafc
    style S fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style T fill:#1e293b,stroke:#fbbf24,color:#f8fafc
    style F fill:#1e293b,stroke:#38bdf8,color:#f8fafc
```

**Import:** JSON array, JSON Lines, BSON, or PartiQL INSERT lines.

**Export:** JSON, JSON Lines, CSV, BSON, or DynamoDB PartiQL INSERT.

Exports stream to a temporary file. Full exports and unlimited row exports require confirmation because they consume DynamoDB read capacity.

## Connections and secrets

```mermaid
flowchart TD
    A[Connection profile] --> B{Credential source}
    B --> C[Access key]
    B --> D[AWS profile]
    B --> E[Default credentials]
    B --> F[DynamoDB Local]

    C --> G{Runtime}
    D --> G
    E --> G
    F --> G

    G -->|Desktop| H[OS keychain]
    G -->|Docker| I[STUDIO_SECRET + AES-256-GCM]

    style A fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style B fill:#172554,stroke:#60a5fa,color:#dbeafe
    style C fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style D fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style E fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style F fill:#1e293b,stroke:#34d399,color:#f8fafc
    style G fill:#172554,stroke:#60a5fa,color:#dbeafe
    style H fill:#1e293b,stroke:#f472b6,color:#f8fafc
    style I fill:#1e293b,stroke:#fbbf24,color:#f8fafc
```

- Saved connections live in `connections.json`.
- Desktop access keys use the OS keychain.
- Docker access keys use `STUDIO_SECRET` and AES-256-GCM.
- Duplicate, import, and export connection profiles; portable exports never include secrets.
- Tag profiles **Development**, **Staging**, or **Production**.
- Production writes stay locked until explicitly unlocked for the session.
- HTTPS verifies certificates; an optional PEM CA can replace the system CA set.
- SSH tunnels run in the app host and can use an OpenSSH agent or identity file.

## Safety model

```mermaid
flowchart LR
    U[Requested change] --> R{Read-only?}
    R -->|Yes| B[Reject]
    R -->|No| S{Schema change?}
    S -->|Yes| G{Schema switch enabled?}
    S -->|No| C{Destructive?}
    G -->|No| B
    G -->|Yes| C
    C -->|Yes| X[Type exact name / confirm]
    C -->|No| W[Execute]
    X --> W
    W --> L[Operation log]

    style U fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style R fill:#172554,stroke:#60a5fa,color:#dbeafe
    style S fill:#172554,stroke:#60a5fa,color:#dbeafe
    style G fill:#172554,stroke:#60a5fa,color:#dbeafe
    style C fill:#172554,stroke:#60a5fa,color:#dbeafe
    style B fill:#1e293b,stroke:#fb7185,color:#f8fafc
    style X fill:#1e293b,stroke:#fb7185,color:#f8fafc
    style W fill:#1e293b,stroke:#34d399,color:#f8fafc
    style L fill:#1e293b,stroke:#fbbf24,color:#f8fafc
```

Open **Allow schema changes** for table, index, backup, and recovery management.

The operation log records writes, deletes, imports, schema changes, recovery actions, and connections. It supports item restore where DynamoDB data is still available.

## DyanoPilot

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Provider

    User->>UI: Ask DynamoDB question
    UI->>UI: Add table metadata and current query
    UI->>Provider: Send OpenAI or Gemini request
    Provider-->>UI: Query or explanation
    UI-->>User: Review suggestion
    User->>UI: Apply PartiQL manually
```

- Open **DyanoPilot** from a PartiQL query tab.
- Providers: OpenAI or Gemini.
- Docker uses `OPENAI_API_KEY` / `GEMINI_API_KEY`.
- Desktop OpenAI keys are held in memory only.
- DyanoPilot never executes generated queries.

## Architecture

<p align="center">
  <img src="./Architecture/system-architecture.svg" alt="NoSQL Studio system architecture" width="820">
</p>

```mermaid
flowchart LR
    UI[React UI] -->|IPC or HTTP| BACKEND[Privileged backend]
    BACKEND --> CORE[Database core]
    CORE --> ADAPTER[DynamoDB adapter]
    ADAPTER --> DB[(DynamoDB)]
    BACKEND --> STORE[(Connections / queries / logs)]

    style UI fill:#1e293b,stroke:#38bdf8,color:#f8fafc
    style BACKEND fill:#1e293b,stroke:#a78bfa,color:#f8fafc
    style CORE fill:#1e293b,stroke:#f472b6,color:#f8fafc
    style ADAPTER fill:#1e293b,stroke:#34d399,color:#f8fafc
    style DB fill:#172554,stroke:#60a5fa,color:#dbeafe
    style STORE fill:#1e293b,stroke:#fbbf24,color:#f8fafc
```

- AWS operations stay in the Electron main process or Docker server.
- The UI receives no saved access keys.
- Database engines implement `DatabaseAdapter` from `packages/database-core`.
- Register a new adapter without changing the UI.

More diagrams: [Architecture](./Architecture/README.md).

## Build from GitHub Actions

1. Open **Actions → Build Windows installer**.
2. Run the workflow.
3. Download `NoSQL-Studio-Windows-Installer`.

## Status

```mermaid
flowchart LR
    DONE[Implemented] --> NEXT[Next]
    DONE --> D[Desktop and Docker]
    DONE --> Q[PartiQL and exports]
    DONE --> S[Schema and recovery]
    DONE --> L[Operation log]
    NEXT --> R[Streams and triggers]

    style DONE fill:#1e293b,stroke:#34d399,color:#f8fafc
    style NEXT fill:#1e293b,stroke:#fbbf24,color:#f8fafc
    style D fill:#172554,stroke:#60a5fa,color:#dbeafe
    style Q fill:#172554,stroke:#60a5fa,color:#dbeafe
    style S fill:#172554,stroke:#60a5fa,color:#dbeafe
    style L fill:#172554,stroke:#60a5fa,color:#dbeafe
    style R fill:#1e293b,stroke:#fb7185,color:#f8fafc
```
