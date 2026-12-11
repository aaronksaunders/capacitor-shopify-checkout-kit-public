// The chat's Markdown: paragraphs, lists, bold, italic and http(s) links, never raw HTML.
//
//   npx vitest run src/components/RichText.test.tsx   (in demo-app)
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RichText } from '../../react/RichText.js';

/** The HTML `text` renders to. */
const html = (text: string) => renderToStaticMarkup(createElement(RichText, { text }));

describe('RichText', () => {
  it('renders bold and italic without the asterisks', () => {
    expect(html('The **Complete** board is *very* good')).toBe(
      '<p><span>The <strong>Complete</strong> board is <em>very</em> good</span></p>',
    );
  });

  it('leaves asterisks that are not emphasis alone', () => {
    expect(html('2 * 3 * 4, and a* note')).toBe('<p><span>2 * 3 * 4, and a* note</span></p>');
  });

  it('makes a list of bullet and numbered lines after a lead-in', () => {
    expect(html('Key details:\n- **Ice** color\n* *light*\n1. fast')).toBe(
      '<p><span>Key details:</span></p><ul><li><strong>Ice</strong> color</li><li><em>light</em></li><li>fast</li></ul>',
    );
  });

  it('splits paragraphs on blank lines, keeps line breaks and drops heading marks', () => {
    expect(html('## Boards\nTwo of them\n\nPick one')).toBe(
      '<p><span>Boards</span><span><br/>Two of them</span></p><p><span>Pick one</span></p>',
    );
  });

  it('links http and https URLs, opened outside the app', () => {
    expect(html('[Size guide](https://shop.example/size) [old](http://shop.example/a)')).toBe(
      '<p><span><a href="https://shop.example/size" target="_blank" rel="noreferrer">Size guide</a> ' +
        '<a href="http://shop.example/a" target="_blank" rel="noreferrer">old</a></span></p>',
    );
  });

  it.each(['javascript:alert(1)', 'data:text/html,x', 'file:///etc/hosts', '/relative'])('does not link %s', (url) => {
    expect(html(`[tap](${url})`)).not.toContain('<a');
  });

  it('shows HTML as text', () => {
    const out = html('<img src=x onerror=alert(1)> **<b>x</b>**');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<b>');
    expect(out).toContain('&lt;img');
  });
});
