# Private-file integration

[Storage and recovery](../../docs/storage.md)

Extension records such as saved prompts must stay readable only by their owner, even when two Pi processes write them. The [private-files module](index.ts) enforces permissions and ACLs, resolves directory scopes, coordinates writers through locks, and replaces files atomically.

## Behaviour

- Directories use mode `0700` and files use mode `0600`.
- Reads may repair permissions and ACLs.
- Checks reject foreign ownership and final-path symlinks. Files also reject hard links and nonregular types.
- Native Windows has no POSIX owner IDs, so there the module trusts the user profile's inherited ACL instead, and refuses storage outside the profile. The [native Windows rules](transactions.md#native-windows) give the details.
- Replacement is atomic across process crashes, but power-loss durability is not guaranteed.
- Network filesystems and cross-machine coordination are unsupported.

More detail:

- [Filesystem assumptions](transactions.md#filesystem-assumptions): storage locations and platform support.
- [Scoped directories](transactions.md#scoped-directories): creating a storage directory and deriving a storage key.
- [Serialised transactions](transactions.md#serialised-transactions): writing records, cancelling writes, and interpreting transaction results.
- [Windows storage decision](../../docs/adr/0001-windows-private-storage.md): the Windows threat model.

## Usage

```ts
import { boundedRead } from "./private-files/index.ts";

// Buffer, or undefined when the file is missing. Validate it before use.
const raw = await boundedRead(path, 1024 * 1024);
```

The [repository](../storage/repository.ts) is the complete example of a `PrivateFileTransactions` setup; [serialised transactions](transactions.md#serialised-transactions) gives the parameters, the `committed`, `unchanged`, and `failed` results, and shutdown with `WriteLifetime`.

## Caller responsibilities

- Translate raw OS exceptions and cleanup errors before you display them, because they can expose paths. Only the module's [PrivateFileError diagnostics](errors.ts) use fixed messages.
- Translate write warnings for display, and do not retry a `committed` result because it carries warnings or cleanup errors.

Related: [storage and recovery](../../docs/storage.md) owns the saved-prompt schema, limits, and recovery on top of this module, which the [model](../model.ts) and [collection rules](../storage/collection.ts) implement.

## Validation

Run the [isolated storage platform checks](../../docs/validation.md#storage-permissions-and-writes).
