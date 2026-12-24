/**
 * Offers from the undo machinery the fleet already has, typed by shape only (no import of zodal or
 * acture), so when either changes, this file changes and the apps that use it do not.
 *
 * - `offerFromMutationFeedback`: zodal's `createMutations({ onFeedback })` in `undoable` mode.
 * - `offerFromHistory`: acture-undo's `createUndoHistory(...)` (Ctrl/Cmd+Z history).
 */

import { advise, type Advice } from './advise.js';
import type { OfferInput } from './offers.js';
import type { ActionContext, PresetName } from './spec.js';
import { readingText } from './text.js';

/** The part of zodal's `MutationFeedback` this needs. */
export interface MutationFeedbackLike {
  kind: string;
  /** Seconds left in the window (on `scheduled`). */
  seconds?: number;
  /** Cancel the scheduled mutation; `false` when it is too late. */
  undo?: () => boolean;
  mutation?: { kind?: string; itemId?: string };
}

/**
 * The offer for a zodal undoable mutation, or null for any feedback other than `scheduled`. zodal
 * owns the window's timer, so the toast lasts exactly as long and does not promise a pause zodal
 * cannot keep (i2mint/zodal#146 asks zodal for one). A too-late undo shows as a failure.
 *
 * @example onFeedback: (f) => { const o = offerFromMutationFeedback(f, { message: 'Row deleted' }); if (o) offerUndo(o); }
 */
export function offerFromMutationFeedback(
  feedback: MutationFeedbackLike,
  { message, context = {} }: { message: OfferInput['message']; context?: ActionContext },
): OfferInput | null {
  if (feedback.kind !== 'scheduled' || !feedback.undo || feedback.seconds === undefined) return null;
  const undo = feedback.undo;
  const advice: Advice = advise({ ...context, reversal: 'deferred' }, {}, {
    overrides: { durationMs: feedback.seconds * 1000, pauseOn: [], onExpire: 'forget', onClose: 'forget' },
  });
  return { message, undo: () => undo(), advice };
}

/** The part of acture-undo's `UndoHistory` this needs. */
export interface UndoHistoryLike {
  undo(): { readonly ok: boolean } | boolean | void;
  /** The entries, oldest first. With `undoEntry`, it binds the offer to the entry just recorded. */
  entries?(): readonly unknown[];
  /** Undo exactly this entry, or answer `{ ok: false }` when it is no longer the last one applied. */
  undoEntry?(entry: unknown): { readonly ok: boolean };
}

/**
 * The offer for the action an undo history just recorded: Undo rolls that entry back, and the advice
 * knows the app owns Ctrl/Cmd+Z (so the toast is timed, and leaves that key alone). When another
 * change came after it, or Ctrl/Cmd+Z already took it, the undo fails and says so, rather than
 * taking back that change. A history without `entries` and `undoEntry` can only roll back its newest
 * entry, whatever that is by then.
 *
 * It takes the newest entry at the moment of the call, so call it once the dispatch has resolved
 * (inside a command, or in an effect that runs before the entry is recorded, the newest entry is an
 * earlier action's), and only for an action that recorded one.
 *
 * @example await registry.dispatch('app.segment.remove', { id }); offerUndo(offerFromHistory(history, { message: '“Intro” removed', context: 'remove-item' }));
 */
export function offerFromHistory(
  history: UndoHistoryLike,
  { message, context = {}, key }: { message: OfferInput['message']; context?: PresetName | ActionContext; key?: string },
): OfferInput {
  const text = typeof message === 'function' ? message(1) : message;
  const advice = advise(context, { ...readingText(context, text), hasUndoStack: true });
  let undo: OfferInput['undo'] = () => history.undo();
  if (history.entries && history.undoEntry) {
    const entry = history.entries().at(-1);
    undo = () => history.undoEntry!(entry);
  }
  return { message, undo, advice, ...(key === undefined ? {} : { key }) };
}
