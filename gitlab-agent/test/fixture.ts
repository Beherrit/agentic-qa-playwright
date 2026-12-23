import { readFileSync } from 'node:fs';
import { Project, type Plan } from '../src/contracts.ts';

const config = Project.parse(JSON.parse(readFileSync(new URL('./demo-project.json', import.meta.url), 'utf8')));
export const project = { ...config, suites: { ...config.suites, browser: config.browsers.playwright } };
const titles = ['free delivery starts at fifty', 'returns a zero delivery fee at fifty', 'shows free delivery at fifty'];
const page = 'tests/pages/checkout.js';
export const fixture: Plan = {
  analysis: {
    review: [], covered: [], remaining: [],
    gaps: (['unit', 'api', 'browser'] as const).map((layer, i) => ({
      id: 'G' + (i + 1), layer, source: 'src/price.js', behavior: titles[i], expected: 'The fee is zero.',
      ...(layer === 'browser' ? { journey: 'delivery-threshold' } : {}),
    })),
  },
  tests: {
    cases: [
      { id: 'G1', path: 'tests/unit/price.test.js', title: titles[0], page: null, content: `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveryFee } from '../../src/price.js';

test('free delivery starts at fifty', () => {
  assert.equal(deliveryFee(49), 5);
  assert.equal(deliveryFee(50), 0);
});` },
      { id: 'G2', path: 'tests/api/price.spec.js', title: titles[1], page: null, content: `import { test, expect } from '@playwright/test';

test('returns a zero delivery fee at fifty', async ({ request }) => {
  const response = await request.get('/api/delivery?subtotal=50');
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual({ fee: 0 });
});` },
      { id: 'G3', path: 'tests/e2e/price.spec.js', title: titles[2], page, content: `import { test, expect } from '@playwright/test';
import { Checkout } from '../pages/checkout.js';

test('shows free delivery at fifty', async ({ page }) => {
  const checkout = new Checkout(page);
  await checkout.open();
  await checkout.setSubtotal(50);
  await expect(checkout.delivery).toHaveText('Delivery fee: $0');
});` },
    ],
    pages: [{ path: page, content: `export class Checkout {
  constructor(page) {
    this.page = page;
    this.subtotal = page.getByLabel('Subtotal');
    this.delivery = page.getByLabel('Delivery');
  }

  async open() { await this.page.goto('/'); }
  async setSubtotal(value) { await this.subtotal.fill(String(value)); }
}` }],
  },
  sabo: {
    blockers: [],
    faults: titles.map((_, i) => ({ id: 'G' + (i + 1), line: 2, from: '>=', to: '>', reason: 'Charge at the exact threshold' })),
  },
};
