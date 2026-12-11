import test from 'node:test';
import assert from 'node:assert/strict';
import { rewriteHtml } from '../src/html.js';
import { createReplacer } from '../src/name.js';

const replacer = createReplacer([{ from: 'Alice', to: 'Bob' }]);

test('changes visible text but never links or attributes', () => {
  const input = '<p>Hello Alice</p><a title="Alice" href="https://x.test/Alice?q=Alice">Alice</a><img src="Alice.png" alt="Alice">';
  const expected = '<p>Hello Bob</p><a title="Alice" href="https://x.test/Alice?q=Alice">Bob</a><img src="Alice.png" alt="Alice">';
  assert.deepEqual(rewriteHtml(input, replacer), { text: expected, count: 2 });
});

test('handles entities, comments, scripts, styles, and malformed markup', () => {
  assert.deepEqual(rewriteHtml('<p>A&#108;ice &copy;</p>', replacer), {
    text: '<p>Bob &#169;</p>', count: 1,
  });
  const untouched = '<!-- Alice --><script>const n="Alice"</script><style>.Alice{color:red}</style>';
  assert.deepEqual(rewriteHtml(untouched, replacer), { text: untouched, count: 0 });
  assert.equal(rewriteHtml('<p>Alice <b>bold', replacer).text, '<p>Bob <b>bold');
});

test('does not invent risky cross-element replacements', () => {
  const input = '<p>Al<strong>ice</strong></p>';
  assert.deepEqual(rewriteHtml(input, replacer), { text: input, count: 0 });
});

test('protects bare URLs and email addresses inside HTML text nodes', () => {
  // Gmail renders the HTML alternative, so a URL in a text node must stay literal too.
  const input = '<div>Hi Alice, see https://example.test/Alice?x=Alice or write Alice@example.test</div>';
  const expected = '<div>Hi Bob, see https://example.test/Alice?x=Alice or write Alice@example.test</div>';
  assert.deepEqual(rewriteHtml(input, replacer), { text: expected, count: 1 });
  const anchor = '<a href="https://x.test/Alice">https://x.test/Alice</a>';
  assert.deepEqual(rewriteHtml(anchor, replacer), { text: anchor, count: 0 });
});

test('a missing replacer is a programming error, not a silent pass', () => {
  assert.throws(() => rewriteHtml('<p>Alice</p>'), /replacer/);
});
