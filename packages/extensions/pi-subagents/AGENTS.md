# [pi-subagents](README.md) development

- Talk to children only through `ChildConnection`, never Pi's `RpcClient`: it cannot answer child dialogs or stop process trees, and its environment merging breaks fixture isolation.
- `src/contract.ts` is a contract with the pi-tool-display adapter: keep it and its imports free of I/O, registration, and Pi runtime code.
- [Implementation constraints](docs/testing.md#implementation-constraints): before editing tools, lifecycle or capacity, delivery or usage, history or coordination, processes or jobs, untrusted input, or fixtures.
- [Pi reliance](docs/testing.md#recheck-on-a-pi-upgrade): before editing code that reads Pi's CLI arguments, RPC records, or session files, and on a Pi upgrade.
