import test from 'node:test';
import assert from 'node:assert/strict';
import { listingInput, parsePrice, protectionFee } from '../src/market-rules.mjs';

test('Italian currency is converted to integer cents without floating point rounding', () => {
  assert.equal(parsePrice(' 12,09 '), 1209);
  assert.equal(parsePrice('0.1'), 10);
  for (const input of ['-1', '1e2', '1,234', '1000000,01', '']) assert.throws(() => parsePrice(input));
});

test('listing values are validated before submission', () => {
  const valid = { title: ' Lotto design ', description: 'Tre oggetti', city: 'Roma', price: '12', category: 'Casa', kind: 'lot' };
  const clean = listingInput(valid);
  assert.equal(clean.title, 'Lotto design');
  assert.equal(clean.price_cents, 1200);
  assert.throws(() => listingInput({ ...valid, category: 'Categoria sconosciuta' }));
});

test('buyer protection uses configurable integer basis points and rounds to cents', () => {
  assert.equal(protectionFee(1290), 135);
  assert.equal(protectionFee(1000, { basisPoints: 300, fixedCents: 20 }), 50);
  assert.throws(() => protectionFee(-1));
});
