import { describe, expect, it } from 'vitest';
import { advise, PRESETS, RULES, TIMING, resolveContext } from '../src/index.js';

const rules = (a: ReturnType<typeof advise>) => a.reasons.map((r) => r.rule);

describe('advise', () => {
  it('defaults to a toast that stays while it is the only way back, with a Close (never "Dismiss")', () => {
    const a = advise();
    expect(a.surface).toBe('toast');
    expect(a.durationMs).toBeNull();
    expect(rules(a)).toContain('only-way-back');
    expect(a.closeLabel).toBe('Close notification');
    expect(a.undoLabel).toBe('Undo');
    expect(a.onClose).toBe('forget');
    expect(a.pauseOn).toEqual(['hover', 'focus', 'touch', 'hidden']);
  });

  it('asks for a confirmation, not a toast, when nothing can take the action back', () => {
    const a = advise('pay');
    expect(a.surface).toBe('confirm');
    expect(rules(a)).toEqual(['irreversible']);
  });

  it('shows nothing when the result is its own feedback', () => {
    expect(advise('toggle').surface).toBe('none');
    // ...but not when the change is costly
    expect(advise({ resultStaysInView: true, cost: 'high' }).surface).toBe('toast');
  });

  it('keeps an often-failing action pending instead', () => {
    expect(advise({ failsOften: true }).surface).toBe('pending');
  });

  it('times the toast (10 s) only when undo is also reachable elsewhere', () => {
    expect(advise('remove-item', { hasUndoStack: true }).durationMs).toBe(TIMING.actionMs);
    expect(advise('remove-item', { hasTrash: true }).durationMs).toBe(TIMING.actionMs);
  });

  it('adds reading time to a timed toast for long messages, capped, and never times a persistent one', () => {
    const long = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    expect(advise({ message: long, hasTrash: true }).durationMs).toBe(TIMING.actionMs + 20 * TIMING.msPerExtraWord);
    const huge = Array.from({ length: 500 }, () => 'w').join(' ');
    expect(advise({ message: huge, hasTrash: true }).durationMs).toBe(TIMING.maxMs);
    expect(advise({ message: huge }).durationMs).toBeNull();
  });

  it('gives costly and bulk actions a longer window, and warns when the toast is the only way back', () => {
    const a = advise('bulk-delete', { count: 12 });
    expect(a.durationMs).toBeNull();
    expect(a.warnings.join(' ')).toMatch(/trash/);
    const b = advise('delete-work', { hasTrash: true });
    expect(b.warnings).toEqual([]);
    expect(b.durationMs).toBe(TIMING.highCostMs);
  });

  it('commits a deferred action on expiry and on close, in a finite window the user may set', () => {
    const a = advise('send', { keepNotices: true });
    expect(a.onExpire).toBe('commit');
    expect(a.onClose).toBe('commit');
    expect(a.durationMs).toBe(TIMING.highCostMs);
    expect(rules(a)).not.toContain('keep-notices');
    expect(advise({ reversal: 'deferred' }).durationMs).toBe(TIMING.deferredMs);
    expect(advise({ reversal: 'deferred' }, {}, { timing: { deferredMs: 30_000 } }).durationMs).toBe(30_000);
  });

  it('honours the user setting to keep notices until closed (WCAG 2.2.1)', () => {
    expect(advise('remove-item', { keepNotices: true, hasUndoStack: true }).durationMs).toBeNull();
  });

  it("leaves Ctrl/Cmd+Z to the app's own undo history", () => {
    expect(advise().hotkeys.undo).toBe('$mod+z');
    expect(advise({ hasUndoStack: true }).hotkeys.undo).toBeNull();
  });

  it('coalesces frequent actions', () => {
    expect(advise({ frequency: 'frequent' }).coalesce).toBe(true);
  });

  it('takes timing, rule and field overrides, and says so', () => {
    expect(advise({ hasTrash: true }, {}, { timing: { actionMs: 5000 } }).durationMs).toBe(5000);
    const a = advise({}, {}, { overrides: { undoLabel: 'Undo send' } });
    expect(a.undoLabel).toBe('Undo send');
    expect(rules(a).at(-1)).toBe('override');
    const custom = advise({}, {}, { rules: [...RULES, { id: 'mine', when: () => true, then: () => ({ durationMs: 1 }), why: 'test', source: 'test' }] });
    expect(custom.durationMs).toBe(1);
  });

  it('every reason cites a source, and every preset resolves', () => {
    for (const name of Object.keys(PRESETS)) {
      const a = advise(name as keyof typeof PRESETS);
      for (const r of a.reasons) expect(r.source).toMatch(/§\d|caller/);
    }
  });

  it('rejects unknown fields and values with the choices', () => {
    expect(() => resolveContext({ cost: 'huge' } as never)).toThrow(/"low", "high"/);
    expect(() => resolveContext({ costt: 'low' } as never)).toThrow(/unknown context field "costt"/);
    expect(() => advise('nope' as never)).toThrow(/presets are remove-item/);
  });
});

describe('bulk actions: confirm unless one Undo takes it all back', () => {
  it("asks first, with the count in the verb, when the bulk action is only recoverable by hand (reversal 'manual')", () => {
    const a = advise({ reversal: 'manual', count: 12 });
    expect(a.surface).toBe('confirm');
    expect(a.durationMs).toBeNull();
    expect(rules(a)).toEqual(['bulk-confirm']);
    expect(advise('bulk-move-to-trash', { reversal: 'manual', count: 12 }).confirmLabel).toBe('Move 12 items to Trash');
    expect(advise({ reversal: 'manual', count: 500 }).typeToConfirm).toBe(false); // recoverable: a plain confirmation
    expect(advise({ reversal: 'manual', count: 30, verb: 'Add to playlist' }).confirmLabel).toBe('Add to playlist (30)');
    expect(advise({ reversal: 'manual', count: 12 }).confirmLabel).toBeNull();
  });

  it('gives a timed toast, and says why, when one Undo takes the whole bulk action back', () => {
    const a = advise('bulk-delete', { count: 12, hasTrash: true });
    expect(a.surface).toBe('toast');
    expect(a.durationMs).toBe(TIMING.highCostMs);
    expect(rules(a)).toContain('bulk-one-step-undo');
    const b = advise('bulk-move-to-trash', { count: 12 });
    expect(b.surface).toBe('toast');
    expect(b.durationMs).toBe(TIMING.highCostMs);
  });

  it('handles one manual item: in place only when cheap and in view, otherwise confirm', () => {
    expect(advise({ reversal: 'manual', cost: 'high', verb: 'Remove' })).toMatchObject({ surface: 'confirm', confirmLabel: 'Remove' });
    expect(advise({ reversal: 'manual', resultStaysInView: true }).surface).toBe('none');
    expect(advise('add-to-collection', { reversal: 'manual' }).surface).toBe('confirm');
  });

  it('words the label for one item, and lets the host replace it or force a confirm', () => {
    expect(advise('bulk-move-to-trash', { reversal: 'manual', count: 1 }).confirmLabel).toBe('Move 1 item to Trash');
    expect(advise('delete-permanently', { count: 40 }).confirmLabel).toBe('Delete 40 items permanently');
    expect(advise('remove-item', { verb: 'Remove' }, { overrides: { surface: 'confirm' } }).confirmLabel).toBe('Remove');
    expect(advise('pay', { count: 2 }, { label: (c) => `Payer (${c.count})` }).confirmLabel).toBe('Payer (2)');
  });

  it('always confirms Delete permanently and Empty Trash, typed above the threshold', () => {
    const few = advise('delete-permanently', { count: 3, verb: 'Delete {count} tracks permanently' });
    expect(few).toMatchObject({ surface: 'confirm', typeToConfirm: false, confirmLabel: 'Delete 3 tracks permanently' });
    expect(advise('empty-trash', { count: TIMING.confirmTypeAbove + 1 }).typeToConfirm).toBe(true);
    expect(advise('empty-trash', { count: 50 }, { timing: { confirmTypeAbove: 100 } }).typeToConfirm).toBe(false);
  });

  it('ships the trash and collection presets', () => {
    for (const name of ['move-to-trash', 'bulk-move-to-trash', 'add-to-collection', 'delete-permanently', 'empty-trash']) {
      expect(PRESETS).toHaveProperty(name);
    }
    expect(advise('move-to-trash').durationMs).toBe(TIMING.actionMs);
    expect(advise('add-to-collection', { count: 30 }).surface).toBe('toast');
    // Adding takes nothing away: no "add a trash" warning for a bulk add (#9).
    expect(advise('add-to-collection', { count: 30 }).warnings).toEqual([]);
    expect(advise('remove-item', { count: 30 }).warnings.join(' ')).toMatch(/add a trash/);
    const why = advise('add-to-collection', { count: 30 }).reasons.map((r) => r.why).join(' ');
    expect(why).not.toMatch(/Give the app an undo history or a trash/);
    expect(advise('add-to-collection', { count: 30, reversal: 'manual' }).surface).toBe('confirm');
  });
});

describe('what one Undo does not make safe: effects and unseen targets', () => {
  const ids = (a: ReturnType<typeof advise>) => a.reasons.map((r) => r.rule);

  it('an effect Undo cannot refund promotes by one step, with its reason and the estimate', () => {
    const a = advise({ reversal: 'compensating', count: 37, effects: ['compute'], estimate: 'about 3 min' });
    expect([a.surface, a.typeToConfirm, a.estimate]).toEqual(['confirm', false, 'about 3 min']);
    expect(ids(a)).toContain('effect-not-refundable');
    expect(a.confirmLabel).toBeNull(); // no verb given: the host writes one
    expect(advise({ reversal: 'compensating', effects: ['money'], resultStaysInView: true }).surface).toBe('confirm'); // none -> confirm
    const typed = advise({ reversal: 'none', count: 3, effects: ['external'] });
    expect([typed.surface, typed.typeToConfirm, typed.confirmValue]).toEqual(['confirm', true, { value: '3', inputMode: 'numeric' }]); // confirm -> typed
    expect(advise({ reversal: 'compensating', count: 2 }).estimate).toBeNull();
  });

  it('unseen targets promote a one-step-undo action to a confirmation that names them; an irreversible one to typed', () => {
    const a = advise({ reversal: 'compensating', count: 37, unseen: 20 });
    expect([a.surface, a.typeToConfirm, a.confirmNote]).toEqual(['confirm', false, '20 of the 37 are not shown now.']);
    expect(ids(a)).toContain('unseen-targets');
    const irr = advise({ reversal: 'none', count: 5, unseen: 1 });
    expect([irr.typeToConfirm, irr.confirmNote]).toEqual([true, '1 of the 5 is not shown now.']);
    expect(advise({ reversal: 'compensating', count: 37, unseen: 0 }).surface).toBe('toast');
  });

  it('count alone never promotes an action one Undo can take back', () => {
    for (const count of [1, 37, 495, 100000]) {
      for (const reversal of ['compensating', 'deferred'] as const) expect(advise({ reversal, count }).surface).toBe('toast');
    }
  });

  it('the typed confirmation asks for the count, not a phrase', () => {
    const a = advise('delete-permanently', { count: 495 });
    expect([a.surface, a.typeToConfirm, a.confirmValue]).toEqual(['confirm', true, { value: '495', inputMode: 'numeric' }]);
    expect(advise('delete-permanently', { count: 3 }).confirmValue).toBeNull();
    const both = advise({ reversal: 'compensating', count: 12, effects: ['money'], unseen: 2 }); // two steps: confirm, then typed
    expect([both.surface, both.typeToConfirm, both.confirmValue?.value]).toEqual(['confirm', true, '12']);
  });

  it('validates effects, dedupes, and promotions are replaceable', () => {
    expect(() => resolveContext({ effects: ['bitcoin'] as never })).toThrow(/effects.*money.*compute.*external/);
    expect(resolveContext({ effects: ['money', 'money'] }).effects).toEqual(['money']);
    expect(advise({ reversal: 'compensating', effects: ['money'] }, {}, { promotions: [] }).surface).toBe('toast');
  });

  it('a deferred action is not promoted by an effect (nothing happens until the window ends)', () => {
    const a = advise('send', { effects: ['external'] });
    expect([a.surface, a.onExpire]).toEqual(['toast', 'commit']);
    expect(ids(a)).not.toContain('effect-not-refundable');
  });

  it('a promotion that changed nothing leaves no reason; reasons keep their order', () => {
    const pending = advise({ reversal: 'compensating', failsOften: true, effects: ['money'] });
    expect(pending.surface).toBe('pending');
    expect(ids(pending)).not.toContain('effect-not-refundable');
    const typed = advise({ reversal: 'none', count: 50, effects: ['money'] });
    expect(ids(typed)).toEqual(['irreversible']);
    const both = advise({ reversal: 'compensating', count: 5, unseen: 2, effects: ['money'] });
    expect(ids(both).slice(-2)).toEqual(['unseen-targets', 'effect-not-refundable']);
  });

  it('overrides cannot leave a stale confirmValue or note, and the default list is not shared', () => {
    const off = advise({ reversal: 'none', count: 50 }, {}, { overrides: { typeToConfirm: false } });
    expect(off.confirmValue).toBeNull();
    const toast = advise({ reversal: 'compensating', count: 5, unseen: 2 }, {}, { overrides: { surface: 'toast' } });
    expect(toast.confirmNote).toBeNull();
    (resolveContext({}).effects as string[]).push('money');
    expect(resolveContext({}).effects).toEqual([]);
    expect(() => advise({ count: 3, unseen: 5 })).toThrow(/cannot exceed/);
  });
});
