// Unit tests for recognising a link in the chat to one of the store's products.
//
//   npx vitest run src/__tests__/react/productLinks.test.ts   (in packages/assistant)
import { describe, expect, it } from 'vitest';

import { productLink } from '../../react/productLinks.js';

/** The hosts the store is known by. */
const HOSTS = ['shop.myshopify.com', 'www.shop.example'];

describe('productLink', () => {
  it.each([
    ['https://shop.myshopify.com/products/the-board', 'the-board'],
    ['https://shop.example/products/the-board/', 'the-board'],
    ['https://www.shop.example/products/the-board', 'the-board'],
    ['http://SHOP.myshopify.com/products/the-board#reviews', 'the-board'],
    ['https://shop.myshopify.com/collections/winter/products/the-board', 'the-board'],
    ['https://shop.myshopify.com/en-ca/products/the-board', 'the-board'],
    ['https://shop.myshopify.com/fr/products/the-board?utm_source=chat', 'the-board'],
    ['https://shop.myshopify.com/products/caf%C3%A9-board', 'café-board'],
  ])('reads the product of %s', (url, handle) => {
    expect(productLink(url, HOSTS)).toEqual({ handle });
  });

  it('keeps the variant the link names', () => {
    expect(productLink('https://shop.myshopify.com/products/the-board?variant=123&utm=x', HOSTS)).toEqual({
      handle: 'the-board',
      variantId: '123',
    });
    expect(productLink('https://shop.myshopify.com/products/the-board?variant=abc', HOSTS)).toEqual({
      handle: 'the-board',
    });
  });

  it.each([
    'https://shop.myshopify.com/',
    'https://shop.myshopify.com/collections/winter',
    'https://shop.myshopify.com/policies/refund-policy',
    'https://shop.myshopify.com/pages/products/size-guide',
    'https://shop.myshopify.com/products/',
    'https://shop.myshopify.com/products/the-board/reviews',
    'https://shop.myshopify.com/products/%E0%A4%A',
    'https://elsewhere.example/products/the-board',
    'mailto:help@shop.example',
    '/products/the-board',
    'not a url',
  ])('leaves %s to the browser', (url) => {
    expect(productLink(url, HOSTS)).toBeNull();
  });

  it('ignores hosts that are not set', () => {
    const url = 'https://shop.myshopify.com/products/the-board';
    expect(productLink(url, ['', 'shop.myshopify.com'])).toEqual({ handle: 'the-board' });
    expect(productLink(url, [''])).toBeNull();
  });
});
