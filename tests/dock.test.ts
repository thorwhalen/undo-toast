// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bindBottomDock } from '../src/dom/index.js';
import * as globalBuild from '../src/dom/global.js';

const dock = () => document.documentElement.style.getPropertyValue('--undo-toast-dock');
/** jsdom has no layout: give the bar a rect, as a browser would measure it. */
const place = (el: HTMLElement, top: number, height = 80) => {
  el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 0, width: 0, x: 0, y: top, toJSON() {} }) as DOMRect;
};
let bar: HTMLElement;
beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  bar = document.createElement('div');
  document.body.append(bar);
});
afterEach(() => {
  bar.remove();
  document.documentElement.style.removeProperty('--undo-toast-dock');
});

describe('bindBottomDock', () => {
  it('puts the toast above a sticky 80px bar: the dock is the viewport height minus the bar top', () => {
    place(bar, 720);
    const unbind = bindBottomDock(bar);
    expect(dock()).toBe('80px');
    unbind();
    expect(dock()).toBe('');
  });

  it('is 0 when the bar slid off the screen, and follows a resize', () => {
    place(bar, 800); // translated below the viewport
    const unbind = bindBottomDock(bar);
    expect(dock()).toBe('0px');
    place(bar, 640);
    window.dispatchEvent(new Event('resize'));
    expect(dock()).toBe('160px');
    unbind();
  });

  it('clamps a bar taller than the viewport, and takes a custom property', () => {
    place(bar, -50, 900);
    const unbind = bindBottomDock(bar, { property: '--my-dock' });
    expect(document.documentElement.style.getPropertyValue('--my-dock')).toBe('800px');
    unbind();
    expect(document.documentElement.style.getPropertyValue('--my-dock')).toBe('');
  });

  it('active: false binds nothing and never touches the property', () => {
    place(bar, 720);
    document.documentElement.style.setProperty('--undo-toast-dock', '33px');
    const unbind = bindBottomDock(bar, { active: false });
    expect(dock()).toBe('33px');
    unbind();
    expect(dock()).toBe('33px');
    expect(bindBottomDock(null)).toBeTypeOf('function');
  });

  it('cleans up by itself once the element has left the document', () => {
    place(bar, 720);
    bindBottomDock(bar);
    expect(dock()).toBe('80px');
    bar.remove();
    window.dispatchEvent(new Event('resize'));
    expect(dock()).toBe('');
  });

  it('binds a bar that is not in the page yet (create, bind, then append)', () => {
    const late = document.createElement('div');
    place(late, 720);
    const unbind = bindBottomDock(late);
    document.body.append(late);
    window.dispatchEvent(new Event('resize'));
    expect(dock()).toBe('80px');
    unbind();
    late.remove();
  });

  it('unbind twice is harmless, and the global build exports it', () => {
    place(bar, 720);
    const unbind = bindBottomDock(bar);
    unbind();
    unbind();
    expect(globalBuild.bindBottomDock).toBe(bindBottomDock);
  });
});
