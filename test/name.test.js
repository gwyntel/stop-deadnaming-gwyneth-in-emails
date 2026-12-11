import test from 'node:test';
import assert from 'node:assert/strict';
import { createReplacer } from '../src/name.js';

const replacer = createReplacer([{ from: 'Alice', to: 'Bob' }]);

test('replaces standalone case variants with matching capitalization', () => {
  assert.deepEqual(replacer.replaceCore('Alice / alice / ALICE / AlIcE'), {
    text: 'Bob / bob / BOB / Bob', count: 4,
  });
});

test('does not replace a larger word', () => {
  assert.deepEqual(replacer.replaceCore('Alicesville XAlice Alice2'), {
    text: 'Alicesville XAlice Alice2', count: 0,
  });
});

test('plain text protects URLs, mailto targets, and email addresses', () => {
  const input = 'Alice https://example.test/Alice?n=Alice mailto:Alice@example.test Alice@example.test';
  const expected = 'Bob https://example.test/Alice?n=Alice mailto:Alice@example.test Alice@example.test';
  assert.deepEqual(replacer.replacePlainText(input), { text: expected, count: 1 });
});

test('several pairs are replaced in one pass and never chained', () => {
  const both = createReplacer([{ from: 'Alice', to: 'Bob' }, { from: 'Bob', to: 'Carol' }]);
  assert.deepEqual(both.replaceCore('Alice and Bob'), { text: 'Bob and Carol', count: 2 });
  const reversed = createReplacer([{ from: 'Bob', to: 'Carol' }, { from: 'Alice', to: 'Bob' }]);
  assert.deepEqual(reversed.replaceCore('Alice and Bob'), { text: 'Bob and Carol', count: 2 });
});

test('a longer term wins over a shorter term it contains', () => {
  const nested = createReplacer([{ from: 'Al', to: 'X' }, { from: 'Alice', to: 'Bob' }]);
  assert.deepEqual(nested.replaceCore('Alice and Al'), { text: 'Bob and X', count: 2 });
});

test('regex metacharacters in a configured term are literal', () => {
  const dotted = createReplacer([{ from: 'A.B', to: 'C' }]);
  assert.deepEqual(dotted.replaceCore('A.B AxB'), { text: 'C AxB', count: 1 });
});

test('an empty or malformed pair list is rejected', () => {
  assert.throws(() => createReplacer([]), /non-empty/);
  assert.throws(() => createReplacer(null), /non-empty/);
});
