# Redis contracts

[NoSQL Studio home](../../README.md) · [Shared architecture](../README.md)

## Scope

The Redis contract targets standalone Redis. Cluster topology and module-specific types are outside its scope. Redis is not yet available in the connection dialog or registered as a runtime adapter.

## Model

- `RedisConnectionOptions` specifies the logical database number and standalone topology. URI-based connections use the shared connection configuration.
- `RedisValue` distinguishes strings, hashes, lists, sets, sorted sets, and streams. `RedisBytes` represents UTF-8 or base64 data.
- Scan pages carry Redis cursors. Stream reads carry entry IDs. Expiration is expressed in milliseconds, with separate persistent and keep-existing states.
- Versioned transfer records retain the key, value type and expiration information.

## Adapter boundary

`RedisOperations` defines key scanning, inspection, writes, expiration, stream access and transfer. `RedisDatabaseAdapter` supplies explicit failures for table, PartiQL, vector and managed recovery operations. A concrete Redis implementation and runtime registration are planned for subsequent tickets.

`getEngineCapabilities` describes the contract for each engine. These descriptors are independent of runtime adapter registration. Use `requireEngineCapability` or `requireRedisOperations` when selecting an engine-specific operation.
