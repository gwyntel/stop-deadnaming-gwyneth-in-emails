import test from 'node:test';
import assert from 'node:assert/strict';
import PostalMime from 'postal-mime';
import * as MimeStream from '@portable/mime-stream';
import * as Base64 from '@portable/base64';
import { rewriteMime } from '../src/mime.js';
import { createReplacer } from '../src/name.js';

const replacer = createReplacer([{ from: 'Alice', to: 'Bob' }]);
const OPTIONS = {
  sender: 'no-reply@example.com',
  originalRecipient: 'rewrite-test@example.com',
  viaLabel: 'via example.com',
  replacer,
};
const asStream = (value) => new Blob([value]).stream();
const asText = (value) => new TextDecoder().decode(value);

async function rootHeaders(bytes) {
  const { headers } = await MimeStream.splitHeaders(asStream(bytes));
  return asText(headers);
}

test('rewrites subject and plain body while retaining filter/thread headers', async () => {
  const raw = [
    'From: "Alice Sender" <sender@example.com>',
    'To: rewrite-test@example.com',
    'Cc: "Do Not Reformat" <copy@example.com>',
    'Reply-To: "Alice Sender" <sender@example.com>',
    'Subject: For Alice',
    'Message-ID: <same-id@example.com>',
    'Date: Wed, 09 Dec 2026 15:00:00 -0800',
    'In-Reply-To: <parent@example.com>',
    'References: <parent@example.com>',
    'List-Id: Example <list.example.com>',
    'Received: from old.example.com by mx.example.com',
    'Authentication-Results: mx.example.com; dkim=pass',
    'Feedback-ID: old-id',
    'X-SES-Outgoing: old-host',
    'DKIM-Signature: v=1; d=example.com; s=old; bh=invalid',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    'Hello Alice=2C keep https://example.com/Alice and Alice@example.com',
    '',
  ].join('\r\n');
  const result = await rewriteMime(asStream(raw), OPTIONS);
  // From display, Reply-To display, Subject, and body (links/addresses protected).
  assert.equal(result.replacements, 4);
  const parsed = await PostalMime.parse(result.bytes);
  assert.equal(parsed.subject, 'For Bob');
  assert.match(parsed.text, /Hello Bob/);
  assert.match(parsed.text, /https:\/\/example\.com\/Alice/);
  assert.match(parsed.text, /Alice@example\.com/);
  const headers = await rootHeaders(result.bytes);
  assert.match(headers, /^To: rewrite-test@example\.com\r$/m);
  assert.match(headers, /^Cc: "Do Not Reformat" <copy@example\.com>\r$/m);
  assert.match(headers, /^Message-ID: <same-id@example\.com>\r$/m);
  assert.match(headers, /^In-Reply-To: <parent@example\.com>\r$/m);
  assert.match(headers, /^References: <parent@example\.com>\r$/m);
  assert.match(headers, /^List-Id: Example <list\.example\.com>\r$/m);
  assert.match(headers, /^X-Original-Recipient: rewrite-test@example\.com\r$/m);
  assert.match(headers, /^X-Name-Rewrite: 1\r$/m);
  assert.match(headers, /^Reply-To: "?Bob Sender"? <sender@example\.com>\r$/m);
  assert.doesNotMatch(headers, /^DKIM-Signature:/mi);
  assert.doesNotMatch(headers, /^Received:/mi);
  assert.doesNotMatch(headers, /^Authentication-Results:/mi);
  assert.doesNotMatch(headers, /^Feedback-ID:/mi);
  assert.doesNotMatch(headers, /^X-SES-Outgoing:/mi);
  assert.doesNotMatch(headers, /^Subject: Fwd:/mi);
  const from = headers.match(/^From: (.*)\r$/m)?.[1] ?? '';
  assert.match(from, /Bob Sender/);
  assert.match(from, /via example\.com/);
  assert.match(from, /no-reply@example\.com/);
});

test('base64 HTML changes only visible text and keeps its MIME siblings', async () => {
  const html = '<p>A&#108;ice</p><a href="https://x.test/Alice">Alice</a><img src="cid:Alice">';
  const raw = [
    'From: Sender <sender@example.com>', 'To: rewrite-test@example.com',
    'Subject: HTML fixture', 'Message-ID: <html@example.com>', 'MIME-Version: 1.0',
    'Content-Type: multipart/alternative; boundary=ALT', '',
    '--ALT', 'Content-Type: text/plain; charset=utf-8', '', 'No name here',
    '--ALT', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    Base64.encode(html), '--ALT--', '',
  ].join('\r\n');
  const result = await rewriteMime(asStream(raw), OPTIONS);
  const parsed = await PostalMime.parse(result.bytes);
  assert.equal(parsed.text.trim(), 'No name here');
  assert.match(parsed.html, /Bob/);
  assert.match(parsed.html, /href="https:\/\/x\.test\/Alice"/);
  assert.match(parsed.html, /src="cid:Alice"/);
});

test('attachment bytes and filenames remain exact', async () => {
  const attachment = new Uint8Array([0, 1, 2, 65, 108, 105, 99, 101, 255]);
  const raw = [
    'From: Sender <sender@example.com>', 'To: rewrite-test@example.com',
    'Subject: Attachment', 'Message-ID: <att@example.com>', 'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary=MIX', '',
    '--MIX', 'Content-Type: text/plain; charset=utf-8', '', 'Hello Alice',
    '--MIX', 'Content-Type: application/octet-stream; name=Alice.bin',
    'Content-Disposition: attachment; filename=Alice.bin',
    'Content-Transfer-Encoding: base64', '', Base64.encode(attachment),
    '--MIX--', '',
  ].join('\r\n');
  const result = await rewriteMime(asStream(raw), OPTIONS);
  const parsed = await PostalMime.parse(result.bytes);
  assert.equal(parsed.attachments.length, 1);
  assert.equal(parsed.attachments[0].filename, 'Alice.bin');
  assert.deepEqual(new Uint8Array(parsed.attachments[0].content), attachment);
});

test('a missing replacer is refused instead of passing mail through unrewritten', async () => {
  const raw = ['From: Sender <sender@example.com>', 'To: rewrite-test@example.com', '', 'Alice', ''].join('\r\n');
  await assert.rejects(
    rewriteMime(asStream(raw), { sender: 'no-reply@example.com', originalRecipient: 'rewrite-test@example.com' }),
    /replacer/,
  );
});
