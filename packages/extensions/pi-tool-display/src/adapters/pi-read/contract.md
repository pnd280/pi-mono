# pi-read adapter contract

[pi-read adapter](README.md) · [Adapter development](../../../docs/adapters.md)

Adapter maintainers use this contract when they change argument or result handling. [Selective read cards](../../../docs/tools.md#selective-read) describes what users see.

## Arguments and results

Use [read arguments](../../../../pi-read/README.md#usage); optional `null` values, including selection coordinates, count as omitted, and numeric `offset` and `limit` strings count as numbers, to match Pi normalisation. Unknown top-level fields are ignored for display, matching read execution, without changing retained arguments. Known fields and nested `selection` remain validated; unknown selection fields are rejected.

Result provenance and native source windows use the producer-owned [`pi-read/result` contract](../../../../pi-read/docs/result.md). A validated preview supplies the executed selection, so a retained selection that only Pi's coercion accepted, such as `"2"` or `2.8`, still highlights. Without a validated preview, the retained selection must validate. Display rejects invalid contracts rather than recovering them, never infers a selection from preview text, and hides only the recorded preview. With a supported result, the call heading labels the executed selection; before a result, it labels only a retained selection that validates.

In automatic mode, incompatible arguments or results use the shared [invalid-input fallback](../../../docs/renderers.md#invalid-and-partial-input).

## Display

Targets share [native path normalisation](../native/contract.md#display) without rewriting retained arguments.

The shared interpretation supplies per-block highlights from the raw source part after native diagnostics are separated. Terminal sanitisation and tab expansion remain display policy. Trailer recognition has the native [text-envelope provenance limits](../native/contract.md#text-envelope-provenance).
