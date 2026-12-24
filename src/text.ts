/** How an offer's text reaches the advice, shared by the store and the adapters. */

import type { ActionContext, PresetName } from './spec.js';

/**
 * What to add to `context` so that the text shown counts towards the reading time: nothing when the
 * context brings a message of its own. A caller without types may pass a text that is no string.
 */
export function readingText(context: PresetName | ActionContext, text: unknown): ActionContext {
  return typeof context === 'object' && context?.message !== undefined ? {} : { message: String(text ?? '') };
}
