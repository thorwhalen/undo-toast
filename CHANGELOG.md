# Changelog

## Unreleased

- `offer` throws for a `commit` that its advice never runs (say `reversal: 'deferred'`, or use the `send` preset), and for advice that commits when there is no `commit`. Before, the deferred action was dropped without a sign.
- A burst with one `key` no longer merges a deferred offer with one that is not: the new offer replaces the earlier one, which sends its deferred action, and whose Undo goes with it.
- A `commit` that answers `false` or `{ ok: false }` counts as failed: `onError` is told, as for one that throws.
- `offerFromHistory` undoes the entry its action recorded when the history has `entries` and `undoEntry` (acture-undo does). When a later change is on top, the undo fails and says so instead of taking back that change.
- The text of an offer counts towards its reading time without repeating it in the context, so a timed toast with a long message stays longer (20 s at most).
- A replacing offer no longer inherits the hover, focus and touch holds of the toast it removes.
- `flush` (page close) also sends a deferred action that waits behind an undo still running.
- The DOM toast writes its text only when it changed.
