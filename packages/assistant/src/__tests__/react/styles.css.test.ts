/**
 * The chat stylesheet (react/styles.css): nothing in it may reach the app's other screens, no class of
 * the web demo's stylesheet may get lost, its `--sa-*` variables must theme it with the same default
 * look, and it must have the dark-mode and reduced-motion blocks.
 *
 * The file is read from disk because Vitest replaces imported CSS, `?raw` included, with nothing.
 *
 * Run: npx vitest run src/__tests__/react/styles.css.test.ts (in packages/assistant).
 */
// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The text of a file, given relative to this one. */
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The stylesheet under test. */
const chatCss = read('../../react/styles.css');

/** A style rule: one selector of its list, its declarations and the at-rules around it. */
interface Rule {
  /** One selector. */
  selector: string;
  /** The text between the braces. */
  body: string;
  /** The preludes of the enclosing at-rules, outermost first. */
  within: string[];
}

/** Splits a selector list at the commas that are not inside parentheses. */
function selectors(list: string): string[] {
  return list
    .split(/,(?![^(]*\))/)
    .map((selector) => selector.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

/** The style rules and `@keyframes` names of a stylesheet that has no braces inside strings. */
function parse(css: string): { rules: Rule[]; keyframes: string[] } {
  const rules: Rule[] = [];
  const keyframes: string[] = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  /** Reads blocks from `from` up to the closing brace of the enclosing block; returns its position. */
  function walk(from: number, within: string[]): number {
    let start = from;
    for (let i = from; i < text.length; i++) {
      if (text[i] === '}') return i;
      if (text[i] === ';') start = i + 1;
      if (text[i] !== '{') continue;
      const prelude = text.slice(start, i).trim().replace(/\s+/g, ' ');
      if (/^@(media|supports)\b/.test(prelude)) {
        i = walk(i + 1, [...within, prelude]);
      } else {
        let depth = 1;
        let end = i + 1;
        for (; depth > 0 && end < text.length; end++) {
          if (text[end] === '{') depth++;
          if (text[end] === '}') depth--;
        }
        const body = text.slice(i + 1, end - 1);
        if (prelude.startsWith('@keyframes ')) keyframes.push(prelude.slice('@keyframes '.length));
        else for (const selector of selectors(prelude)) rules.push({ selector, body, within });
        i = end - 1;
      }
      start = i + 1;
    }
    return text.length;
  }
  walk(0, []);
  return { rules, keyframes };
}

/** Every class name in the web demo's styles.css, except `.landing*` and `.shell`, which are dropped. */
const OLD_CLASSES = `added assistant b-add b-foot b-noimg b-price b-tag b-text b-title b-total b-variant bad badge
  best-for brand brand-icon brand-logo bundle c-links c-none c-product c-text c-values cart cart-btn cart-head
  cart-item category-result checkout chip chip-icon compare composer done dots error good inline-picker loading
  monogram more msg muted off on open opt-add opt-body opt-btn opt-error opt-group opt-img opt-photo opt-price
  opt-price-now opt-selected opt-stock opt-title opt-values options-card p-actions p-add p-price p-store p-title
  p-variant pick pick-badge product product-card product-grid products row row-label running shelf-title short
  sk-btn sk-img sk-line sk-lines sk-tile skeleton skeleton-card soldout sr-only suggestions swatch thread typing
  user warn welcome`.split(/\s+/);

/** The parsed stylesheet. */
const { rules, keyframes } = parse(chatCss);

/** The declarations of every rule with exactly this selector and these enclosing at-rules. */
function declarations(selector: string, ...within: string[]): string {
  return rules
    .filter((rule) => rule.selector === selector && rule.within.join('|') === within.join('|'))
    .map((rule) => rule.body.replace(/\s+/g, ' ').trim())
    .join(' ');
}

/** The prelude of the dark-mode block. */
const DARK = '@media (prefers-color-scheme: dark)';
/** The prelude of the motion block. */
const MOTION = '@media (prefers-reduced-motion: no-preference)';

describe('styles.css scope', () => {
  it('starts every selector with the .sa-chat root', () => {
    expect(rules.length).toBeGreaterThan(100);
    const unscoped = rules.map((rule) => rule.selector).filter((s) => !/^\.sa-chat(?![\w-])/.test(s));
    expect(unscoped).toEqual([]);
  });

  it('has no document-wide selector', () => {
    // `*` is fine further down a selector (`.sa-chat .products.row > *`), never as its start.
    expect(rules.filter((rule) => /(^|[\s>+~])(body|html)(?![\w-])|:root|^\*/.test(rule.selector))).toEqual([]);
  });

  it('names its keyframes sa-*, and every animation uses one of them', () => {
    expect([...keyframes].sort()).toEqual(['sa-blink', 'sa-rise', 'sa-shimmer', 'sa-spin']);
    const used = rules.flatMap((rule) => [...rule.body.matchAll(/\banimation:\s*([\w-]+)/g)].map((m) => m[1]));
    expect([...new Set(used)].sort()).toEqual(['sa-blink', 'sa-rise', 'sa-shimmer', 'sa-spin']);
  });
});

describe('styles.css keeps the web demo look', () => {
  it('has a rule for every class of the old stylesheet', () => {
    const present = new Set(
      rules.flatMap((rule) => [...rule.selector.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1])),
    );
    expect(OLD_CLASSES.filter((name) => !present.has(name))).toEqual([]);
  });

  it('drops the rules that the Ionic frame replaces', () => {
    const all = rules.map((rule) => rule.selector).join('\n');
    expect(all).not.toMatch(/\.landing|\.shell|(^|\s)(header|main|footer)(?![\w-])/m);
    expect(declarations('.sa-chat .thread')).not.toMatch(/flex: 1;|overflow-y/);
    expect(declarations('.sa-chat button')).toBe('font: inherit;');
    expect(declarations('.sa-chat input')).toBe('font: inherit;');
  });

  it('renames the footer element to .sa-footer', () => {
    expect(declarations('.sa-chat .sa-footer')).toContain('text-align: center;');
  });

  it('keeps the old light token values', () => {
    const tokens = declarations('.sa-chat');
    for (const token of [
      '--bg: var(--sa-bg, #f7f6f3);',
      '--panel: var(--sa-panel, #ffffff);',
      '--text: var(--sa-text, #1d1d1b);',
      '--muted: var(--sa-muted, #6b6b66);',
      '--line: var(--sa-line, #e6e4df);',
      '--card-radius: var(--sa-radius, 14px);',
      '--card-max: 560px;',
      '--tap: 44px;',
      '--skeleton: #ecebe7;',
      '--skeleton-hi: #f7f6f3;',
    ]) {
      expect(tokens).toContain(token);
    }
  });

  it("takes the accent from the app's variable, then the store's colour, then the host's primary", () => {
    expect(declarations('.sa-chat')).toContain(
      '--brand: var(--sa-accent, var(--sa-store-accent, var(--ion-color-primary, #2f55e4)));',
    );
    expect(declarations('.sa-chat')).toContain(
      '--brand-text: var(--sa-accent-text, var(--sa-store-accent-text, var(--ion-color-primary-contrast, #ffffff)));',
    );
    expect(declarations('.sa-chat')).toContain('font-family: var(--sa-font, ui-sans-serif,');
  });

  it('never sets a --sa-* variable itself, so that the app can from any ancestor', () => {
    expect(rules.filter((rule) => /(^|[;{\s])--sa-[\w-]+\s*:/.test(rule.body))).toEqual([]);
  });

  it('maps the surface tokens to the app dark tokens in dark mode, leaving the brand alone', () => {
    const dark = declarations('.sa-chat', DARK);
    for (const token of [
      '--bg: var(--sa-bg, var(--rl-surface, #16181d));',
      '--panel: var(--sa-panel, var(--rl-surface-raised, #1d2027));',
      '--text: var(--sa-text, var(--ion-text-color, #fff));',
      '--muted: var(--sa-muted, var(--rl-text-muted, #9ca3af));',
      '--line: var(--sa-line, rgba(255, 255, 255, 0.12));',
      '--skeleton: #262a33;',
      '--skeleton-hi: #30343e;',
    ]) {
      expect(dark).toContain(token);
    }
    expect(dark).not.toContain('--brand');
    // Both blocks have the same specificity, so the dark one has to come second.
    expect(chatCss.indexOf(DARK)).toBeGreaterThan(chatCss.indexOf('--bg: var(--sa-bg, #f7f6f3)'));
  });

  it('animates only when motion is not reduced', () => {
    const animated = rules.filter((rule) => /\banimation(-delay)?:/.test(rule.body));
    expect(animated.length).toBeGreaterThan(0);
    expect(animated.filter((rule) => !rule.within.includes(MOTION))).toEqual([]);
  });

  it('keeps bold bundle headings, which Ionic typography would make medium', () => {
    expect(declarations('.sa-chat .bundle h3')).toContain('font-weight: bold;');
  });
});

describe('styles.css in a mobile app', () => {
  it('places the cart drawer below the header and inside a narrow screen', () => {
    const cart = declarations('.sa-chat .cart');
    expect(cart).toContain('top: var(--sa-cart-top, calc(var(--ion-safe-area-top, 0px) + 56px));');
    expect(cart).toContain('width: min(320px, calc(100vw - 32px));');
    expect(cart).toContain('z-index: 20;');
  });

  it('writes the cart pill, starter chips and drawer close button in the text colour', () => {
    // iOS paints a button with no colour of its own system blue; the web demo's were dark.
    for (const selector of ['.sa-chat .cart-btn', '.sa-chat .suggestions button', '.sa-chat .cart-head button']) {
      expect(declarations(selector)).toContain('color: var(--text);');
    }
  });

  it('leaves the comparison row labels room for "AVAILABILITY" on one line', () => {
    // 110px less 12px padding each side is too narrow for it in iOS's font: it broke before the "Y".
    expect(declarations('.sa-chat .compare .row-label')).toContain('width: 110px;');
    expect(declarations('.sa-chat .compare th.row-label')).toBe('padding-inline: 8px;');
  });

  it("makes the drawer checkout a full-width button, as the web demo's link looked", () => {
    expect(declarations('.sa-chat button.checkout')).toContain('width: 100%;');
    expect(declarations('.sa-chat button.checkout')).toContain('border: 0;');
  });

  it('highlights the picked column with a solid colour where color-mix is missing', () => {
    // A fallback line in the same rule would not work: a declaration with var() is never rejected
    // at parse time, so the mixed colour has to be behind @supports.
    expect(declarations('.sa-chat .compare .pick')).toBe('background: var(--panel);');
    expect(declarations('.sa-chat .compare .pick', '@supports (color: color-mix(in srgb, red, blue))')).toBe(
      'background: color-mix(in srgb, var(--brand) 8%, var(--panel));',
    );
  });
});
