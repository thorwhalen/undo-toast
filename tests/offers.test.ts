import { describe, expect, it, vi } from 'vitest';
import { advise, createUndoOffers } from '../src/index.js';

/** A fake clock: `tick(ms)` advances it and fires due timers. */
function fakeTimers() {
  let now = 0;
  let seq = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => (due.set(++seq, { at: now + ms, fn }), seq),
      clearTimeout: (h: unknown) => void due.delete(h as number),
      now: () => now,
    },
    tick(ms: number) {
      now += ms;
      for (const [id, t] of [...due].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at <= now && due.has(id)) {
          due.delete(id);
          t.fn();
        }
      }
    },
  };
}

describe('createUndoOffers', () => {
  it('keeps a toast that is the only way back until closed or replaced', () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    offers.offer({ message: 'Removed', undo: () => {}, context: 'remove-item' });
    clock.tick(3_600_000);
    expect(offers.current()?.message).toBe('Removed');
    offers.offer({ message: 'Archived', undo: () => {}, context: 'archive' });
    expect(offers.current()?.message).toBe('Archived');
  });

  it('shows a timed offer for its duration, then forgets it', () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    offers.offer({ message: 'Removed', undo: () => {}, context: { hasUndoStack: true } });
    expect(offers.current()?.message).toBe('Removed');
    clock.tick(9_999);
    expect(offers.current()).not.toBeNull();
    clock.tick(1);
    expect(offers.current()).toBeNull();
  });

  it('pauses while held and resumes with at least resumeMinMs left', () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    offers.offer({ message: 'Removed', undo: () => {}, context: { hasTrash: true } });
    clock.tick(9_000);
    offers.hold('hover', true);
    expect(offers.current()?.paused).toBe(true);
    clock.tick(60_000);
    expect(offers.current()).not.toBeNull();
    offers.hold('focus', true);
    offers.hold('hover', false);
    clock.tick(60_000);
    expect(offers.current()).not.toBeNull(); // still focused
    offers.hold('focus', false);
    clock.tick(3_999);
    expect(offers.current()).not.toBeNull();
    clock.tick(1);
    expect(offers.current()).toBeNull();
  });

  it('runs undo once, guards repeat presses, and does not show a second toast', async () => {
    const undo = vi.fn(async () => {});
    const offers = createUndoOffers();
    offers.offer({ message: 'Removed', undo });
    const first = offers.undo();
    expect(offers.current()?.status).toBe('undoing');
    expect(await offers.undo()).toBe(false);
    expect(await first).toBe(true);
    expect(undo).toHaveBeenCalledTimes(1);
    expect(offers.current()).toBeNull();
  });

  it('keeps a failed undo on screen, without a timer, for a retry', async () => {
    const clock = fakeTimers();
    const onError = vi.fn();
    const offers = createUndoOffers({ timers: clock.timers, onError });
    let fail = true;
    offers.offer({ message: 'Removed', undo: () => { if (fail) throw new Error('offline'); } });
    expect(await offers.undo()).toBe(false);
    expect(offers.current()?.status).toBe('failed');
    expect(onError).toHaveBeenCalledWith(expect.any(Error), 'undo');
    clock.tick(60_000);
    expect(offers.current()?.status).toBe('failed');
    fail = false;
    expect(await offers.undo()).toBe(true);
    expect(offers.current()).toBeNull();
  });

  it('commits a deferred action on expiry, on close, when replaced and on flush, never after undo', async () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    const commit = vi.fn();

    offers.offer({ message: 'Sent', undo: () => {}, commit, context: 'send' });
    clock.tick(14_999);
    expect(commit).not.toHaveBeenCalled();
    clock.tick(1);
    expect(commit).toHaveBeenCalledTimes(1);

    offers.offer({ message: 'Sent', undo: () => {}, commit, context: 'send' });
    offers.close();
    expect(commit).toHaveBeenCalledTimes(2);

    offers.offer({ message: 'Sent', undo: () => {}, commit, context: 'send' });
    offers.offer({ message: 'Removed', undo: () => {} });
    expect(commit).toHaveBeenCalledTimes(3);

    offers.offer({ message: 'Sent', undo: () => {}, commit, context: 'send' });
    offers.flush();
    expect(commit).toHaveBeenCalledTimes(4);

    offers.offer({ message: 'Sent', undo: () => {}, commit, context: 'send' });
    await offers.undo();
    clock.tick(60_000);
    expect(commit).toHaveBeenCalledTimes(4);
  });

  it('closing a compensating offer just hides it', () => {
    const undo = vi.fn();
    const offers = createUndoOffers();
    offers.offer({ message: 'Removed', undo });
    offers.close();
    expect(offers.current()).toBeNull();
    expect(undo).not.toHaveBeenCalled();
  });

  it('coalesces a burst under one key, and one undo takes it all back, newest first', async () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    const order: number[] = [];
    const advice = advise({ frequency: 'frequent', hasUndoStack: true });
    for (const n of [1, 2, 3]) {
      offers.offer({ message: (c) => `${c} removed`, undo: () => void order.push(n), advice, key: 'remove' });
      clock.tick(5_000);
    }
    expect(offers.current()?.message).toBe('3 removed');
    expect(offers.current()?.count).toBe(3);
    await offers.undo();
    expect(order).toEqual([3, 2, 1]);
  });

  it('does nothing when no toast is advised, and refuses an irreversible action', () => {
    const offers = createUndoOffers();
    expect(offers.offer({ message: 'Starred', undo: () => {}, context: 'toggle' })).toBeNull();
    expect(offers.current()).toBeNull();
    expect(() => offers.offer({ message: 'Paid', undo: () => {}, context: 'pay' })).toThrow(/calls for 'confirm'/);
  });

  it('notifies subscribers and keeps the snapshot stable between changes', () => {
    const offers = createUndoOffers();
    const listener = vi.fn();
    const off = offers.subscribe(listener);
    offers.offer({ message: 'Removed', undo: () => {} });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(offers.current()).toBe(offers.current());
    off();
    offers.close();
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('createUndoOffers, after review', () => {
  it('never commits a deferred action once Undo was pressed, even if the undo failed', async () => {
    const commit = vi.fn();
    const offers = createUndoOffers({ onError: () => {} });
    offers.offer({ message: 'Sent', undo: () => { throw new Error('x'); }, commit, context: 'send' });
    await offers.undo();
    offers.close();
    offers.flush();
    offers.offer({ message: 'Sent', undo: () => false, commit, context: 'send' });
    await offers.undo();
    offers.offer({ message: 'Other', undo: () => {} });
    expect(commit).not.toHaveBeenCalled();
  });

  it('treats false and { ok: false } as a failed undo', async () => {
    const offers = createUndoOffers({ onError: () => {} });
    offers.offer({ message: 'A', undo: () => false });
    expect(await offers.undo()).toBe(false);
    expect(offers.current()?.status).toBe('failed');
    offers.offer({ message: 'B', undo: () => ({ ok: false }) });
    expect(await offers.undo()).toBe(false);
    offers.offer({ message: 'C', undo: () => ({ ok: true }) });
    expect(await offers.undo()).toBe(true);
  });

  it('carries the page hold over to a replacing offer; a pointer still there holds the new toast again', () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    offers.hold('hidden', true);
    offers.offer({ message: 'A', undo: () => {}, context: { hasTrash: true } });
    expect(offers.current()?.paused).toBe(true);
    offers.hold('hidden', false);
    offers.hold('hover', true);
    offers.offer({ message: 'B', undo: () => {}, context: { hasTrash: true } });
    offers.hold('hover', true); // the renderer, for the pointer now over the new element (react.test.tsx)
    clock.tick(60_000);
    expect(offers.current()?.message).toBe('B');
    offers.hold('hover', false);
    clock.tick(10_000);
    expect(offers.current()).toBeNull();
  });

  it('a toast that leaves takes its focus, hover and touch holds with it (#14)', async () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    const ctx = { hasUndoStack: true, reversal: 'compensating' } as const;
    for (const reason of ['focus', 'hover', 'touch'] as const) {
      offers.offer({ message: 'A', undo: () => {}, context: ctx });
      offers.hold(reason, true); // the click that focuses Close...
      offers.close(); // ...removes the toast: no focusout is ever sent
      offers.offer({ message: 'B', undo: () => {}, context: ctx });
      expect(offers.current()?.paused).toBe(false);
      clock.tick(12_000);
      expect(offers.current()).toBeNull();
    }
    // the same after an undo
    offers.offer({ message: 'C', undo: () => ({ ok: true }), context: ctx });
    offers.hold('focus', true);
    expect(await offers.undo()).toBe(true);
    offers.offer({ message: 'D', undo: () => {}, context: ctx });
    expect(offers.current()?.paused).toBe(false);
    // the page's own hold is not the toast's to release
    offers.close();
    offers.hold('hidden', true);
    offers.offer({ message: 'E', undo: () => {}, context: ctx });
    offers.close();
    offers.offer({ message: 'F', undo: () => {}, context: ctx });
    expect(offers.current()?.paused).toBe(true);
  });

  it('queues an offer that arrives during an undo, so the undo failure stays visible', async () => {
    let fail!: (e: Error) => void;
    const offers = createUndoOffers({ onError: () => {} });
    offers.offer({ message: 'A', undo: () => new Promise((_, reject) => { fail = reject; }) });
    const pending = offers.undo();
    offers.offer({ message: 'B', undo: () => {} });
    expect(offers.current()?.message).toBe('A');
    fail(new Error('offline'));
    expect(await pending).toBe(false);
    expect(offers.current()?.status).toBe('failed');
    offers.close();
    expect(offers.current()?.message).toBe('B');
  });

  it('a retry after a partial failure does not undo the same entry twice', async () => {
    const offers = createUndoOffers({ onError: () => {} });
    const calls: number[] = [];
    let failOne = true;
    const advice = advise({ frequency: 'frequent', hasUndoStack: true });
    offers.offer({ message: (n) => `${n}`, undo: () => { if (failOne) { failOne = false; throw new Error('x'); } calls.push(1); }, advice, key: 'k' });
    offers.offer({ message: (n) => `${n}`, undo: () => void calls.push(2), advice, key: 'k' });
    expect(await offers.undo()).toBe(false);
    expect(await offers.undo()).toBe(true);
    expect(calls).toEqual([2, 1]);
  });

  it('re-advises a merged burst with its count', () => {
    const offers = createUndoOffers();
    const context = { frequency: 'frequent', hasTrash: true } as const;
    offers.offer({ message: 'x', undo: () => {}, context, key: 'k' });
    expect(offers.current()?.advice.durationMs).toBe(10_000);
    offers.offer({ message: 'x', undo: () => {}, context, key: 'k' });
    expect(offers.current()?.advice.durationMs).toBe(15_000);
  });
});

describe('createUndoOffers, holds and texts of a replacing offer', () => {
  it('a replaced toast takes its focus, hover and touch holds with it; the hidden page still holds', () => {
    const clock = fakeTimers();
    const offers = createUndoOffers({ timers: clock.timers });
    const context = { hasTrash: true } as const;
    for (const reason of ['focus', 'hover', 'touch'] as const) {
      offers.offer({ message: 'A', undo: () => {}, context });
      offers.hold(reason, true);
      offers.offer({ message: 'B', undo: () => {}, context }); // A's element goes: no leave event is ever sent
      expect(offers.current()?.paused).toBe(false);
      clock.tick(10_000);
      expect(offers.current()).toBeNull();
    }
    offers.offer({ message: 'A', undo: () => {}, context });
    offers.hold('hidden', true);
    offers.offer({ message: 'B', undo: () => {}, context });
    expect(offers.current()?.paused).toBe(true);
  });

  it('a burst merged into the same toast keeps its holds (the element stays)', () => {
    const offers = createUndoOffers();
    const context = { hasTrash: true, frequency: 'frequent' } as const;
    offers.offer({ message: 'x', undo: () => {}, context, key: 'k' });
    offers.hold('hover', true);
    offers.offer({ message: 'x', undo: () => {}, context, key: 'k' });
    expect(offers.current()?.count).toBe(2);
    expect(offers.current()?.paused).toBe(true);
  });

  it('gives a long message its reading time without repeating it in the context', () => {
    const offers = createUndoOffers();
    const long = Array.from({ length: 30 }, () => 'word').join(' ');
    const duration = (input: { message: string | ((n: number) => string); context: Parameters<typeof advise>[0] }) => {
      offers.offer({ undo: () => {}, ...input });
      return offers.current()?.advice.durationMs;
    };
    expect(duration({ message: long, context: { hasTrash: true } })).toBe(15_000);
    expect(duration({ message: () => long, context: { hasTrash: true } })).toBe(15_000);
    expect(duration({ message: long, context: 'move-to-trash' })).toBe(15_000);
    expect(duration({ message: long, context: { hasTrash: true, message: 'Removed' } })).toBe(10_000); // the context's own wins
    expect(duration({ message: long, context: { hasTrash: true, message: undefined } })).toBe(15_000);
    expect(duration({ message: long, context: 'remove-item' })).toBeNull(); // a persistent toast stays persistent
    expect(duration({ message: 5 as unknown as string, context: { hasTrash: true } })).toBe(10_000); // from a page without types
  });
});

describe('createUndoOffers, a deferred action is never lost without a sign', () => {
  it('refuses a commit the advice never runs, and advice that commits with nothing to run', () => {
    const offers = createUndoOffers();
    const commit = vi.fn();
    expect(() => offers.offer({ message: 'Sent', undo: () => {}, commit })).toThrow(/never runs it/);
    expect(() => offers.offer({ message: 'Starred', undo: () => {}, commit, context: 'toggle' })).toThrow(/never runs it/);
    expect(() => offers.offer({ message: 'Sent', undo: () => {}, context: 'send' })).toThrow(/no `commit` to run/);
    expect(offers.current()).toBeNull();
    // committing only on expiry, or only on close, is the host's to choose
    for (const overrides of [{ onClose: 'forget' }, { onExpire: 'forget' }] as const) {
      const advice = advise('send', {}, { overrides });
      expect(offers.offer({ message: 'Sent', undo: () => {}, commit, advice })).not.toBeNull();
    }
  });

  it('answers null, and leaves the sending to the caller, when a deferred action needs no toast', () => {
    const offers = createUndoOffers();
    const commit = vi.fn();
    expect(offers.offer({ message: 'Sent', undo: () => {}, commit, advice: advise('send', {}, { overrides: { surface: 'none' } }) })).toBeNull();
    expect(commit).not.toHaveBeenCalled();
  });

  it('does not merge a burst whose parts end differently: the deferred part is sent', () => {
    const offers = createUndoOffers();
    const commit = vi.fn();
    offers.offer({ message: 'A', undo: () => {}, commit, context: { reversal: 'deferred', frequency: 'frequent' }, key: 'k' });
    offers.offer({ message: 'B', undo: () => {}, context: { reversal: 'compensating', frequency: 'frequent', hasTrash: true }, key: 'k' });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(offers.current()).toMatchObject({ message: 'B', count: 1 });
  });

  it('a refused offer leaves the one showing alone', () => {
    const offers = createUndoOffers();
    offers.offer({ message: 'A', undo: () => {} });
    expect(() => offers.offer({ message: 'B', undo: () => {}, context: 'send' })).toThrow();
    expect(offers.current()?.message).toBe('A');
  });

  it('tells onError about a commit that answers false or not ok, as it does for one that throws', async () => {
    const onError = vi.fn();
    const offers = createUndoOffers({ onError });
    const send = (commit: () => unknown) => {
      offers.offer({ message: 'Sent', undo: () => {}, commit, context: 'send' });
      offers.close();
    };
    send(() => false);
    send(async () => ({ ok: false }));
    send(() => Promise.reject(new Error('offline')));
    send(() => { throw new Error('offline'); });
    await new Promise((r) => setTimeout(r, 0));
    expect(onError.mock.calls.map(([, phase]) => phase)).toEqual(['commit', 'commit', 'commit', 'commit']);
    onError.mockClear();
    send(() => undefined);
    send(async () => ({ ok: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(onError).not.toHaveBeenCalled();
  });

  it('flush sends an offer waiting behind an undo that is still running', async () => {
    const offers = createUndoOffers();
    const first = vi.fn();
    const second = vi.fn();
    let finish!: () => void;
    offers.offer({ message: 'A', undo: () => new Promise<void>((r) => { finish = r; }), commit: first, context: 'send' });
    const undoing = offers.undo();
    offers.offer({ message: 'B', undo: () => {}, commit: second, context: 'send' });
    offers.flush();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled(); // its Undo was pressed
    offers.flush(); // sent once, however often the page says it is closing
    expect(offers.current()).toBeNull();
    finish();
    await undoing;
    expect(second).toHaveBeenCalledTimes(1);
  });
});
