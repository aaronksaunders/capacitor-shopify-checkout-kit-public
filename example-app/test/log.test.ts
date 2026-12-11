// The on-screen event log (log.ts). Run with `npm test` in example-app/.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearLog, log, logError } from '../src/log';

/** Just the DOM surface log.ts touches. */
class FakeElement {
  /** CSS classes set by log.ts. */
  className = '';
  /** Text set by log.ts. */
  textContent = '';
  /** Appended and prepended nodes. */
  children: FakeElement[] = [];
  /** Adds children at the end. */
  append(...nodes: FakeElement[]) {
    this.children.push(...nodes);
  }
  /** Adds a child at the start. */
  prepend(node: FakeElement) {
    this.children.unshift(node);
  }
  /** Removes all children. */
  replaceChildren() {
    this.children = [];
  }
}

let list: FakeElement;

/** Heading and parsed payload of the entry at `index`, newest first. */
function entry(index = 0): { heading: string; payload: unknown } {
  const [heading, body] = list.children[index].children;
  return { heading: heading.textContent, payload: body ? JSON.parse(body.textContent) : undefined };
}

beforeEach(() => {
  list = new FakeElement();
  vi.stubGlobal('document', {
    getElementById: (id: string) => (id === 'event-log' ? list : null),
    createElement: () => new FakeElement(),
  });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-02T03:04:05.006Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('log', () => {
  it('adds a timestamped heading without a payload block', () => {
    log('checkoutDismiss');
    expect(list.children[0].children).toHaveLength(1);
    expect(entry()).toEqual({ heading: '03:04:05.006 checkoutDismiss', payload: undefined });
  });

  it('shows the newest entry first and pretty prints the payload', () => {
    log('first');
    log('second', { a: 1 });
    expect(entry(0).heading).toContain('second');
    expect(entry(1).heading).toContain('first');
    expect(list.children[0].children[1].textContent).toBe('{\n  "a": 1\n}');
    expect(list.children[0].children[1].className).toBe('payload');
  });

  it('does not truncate payloads other than checkout', () => {
    const url = 'x'.repeat(300);
    log('checkoutLinkClick', { url });
    expect(entry().payload).toEqual({ url });
  });

  it('shows primitive and null payloads', () => {
    log('a', null);
    log('b', 'checkout');
    expect(entry(1).payload).toBeNull();
    expect(entry(0).payload).toBe('checkout');
  });

  it('truncates long strings, long arrays and deep objects in a checkout', () => {
    log('checkoutStart', {
      checkout: {
        id: 'i'.repeat(121),
        status: 's'.repeat(120),
        count: 2,
        empty: null,
        totals: [1, 2, 3],
        line_items: [1, 2, 3, 4, 5],
        buyer: { a: { b: { c: 1 } } },
      },
    });
    expect(entry().payload).toEqual({
      checkout: {
        id: `${'i'.repeat(120)}…`,
        status: 's'.repeat(120),
        count: 2,
        empty: null,
        totals: [1, 2, 3],
        line_items: [1, 2, 3, '… 2 more'],
        buyer: { a: { b: '{…}' } },
      },
    });
  });

  it('fails loudly when the log element is missing', () => {
    vi.stubGlobal('document', { getElementById: () => null, createElement: () => new FakeElement() });
    expect(() => log('x')).toThrow('Missing element #event-log');
  });
});

describe('logError', () => {
  it('logs the message and code of a plugin rejection', () => {
    logError('present', Object.assign(new Error('Invalid checkout url'), { code: 'INVALID_URL' }));
    expect(entry()).toEqual({
      heading: '03:04:05.006 present rejected',
      payload: { message: 'Invalid checkout url', code: 'INVALID_URL' },
    });
  });

  it.each([
    ['boom', 'boom'],
    [undefined, 'undefined'],
    [null, 'null'],
  ])('handles the thrown value %j', (thrown, message) => {
    logError('preload', thrown);
    expect(entry().payload).toEqual({ message });
  });
});

describe('clearLog', () => {
  it('removes every entry', () => {
    log('a');
    clearLog();
    expect(list.children).toHaveLength(0);
  });
});
