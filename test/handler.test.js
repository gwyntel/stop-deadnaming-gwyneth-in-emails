import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmailHandler } from '../src/handler.js';

class FakeEmailMessage {
  constructor(from, to, raw) { Object.assign(this, { from, to, raw }); }
}
const raw = () => new Blob(['unused']).stream();
const message = (to = 'anything@example.com') => ({
  from: 'sender@example.com', to, raw: raw(), rawSize: 7, canBeForwarded: true,
  forwarded: [], async forward(destination) { this.forwarded.push(destination); },
});
function env(overrides = {}) {
  const value = {
    MAIL_FROM: 'no-reply@example.com',
    NAME_MAP: JSON.stringify([{ from: 'Alice', to: 'Bob' }]),
    ROUTES: JSON.stringify({ 'team@example.com': ['a@example.com', 'b@example.com'] }),
    DEFAULT_DESTINATIONS: JSON.stringify(['owner@example.com']),
    sent: [],
    EMAIL: { async send(item) { this.owner.sent.push(item); }, owner: null },
    ...overrides,
  };
  value.EMAIL.owner = value;
  return value;
}

test('zero matches use original forward and never the send binding', async () => {
  const incoming = message();
  const bindings = env();
  const handler = createEmailHandler(FakeEmailMessage, {
    rewrite: async () => ({ bytes: new Uint8Array([1]), replacements: 0 }),
  });
  await handler(incoming, bindings);
  assert.deepEqual(incoming.forwarded, ['owner@example.com']);
  assert.equal(bindings.sent.length, 0);
});

test('a match resends inline to every mapped destination with a fresh stream', async () => {
  const incoming = message('team@example.com');
  const bindings = env();
  const handler = createEmailHandler(FakeEmailMessage, {
    rewrite: async () => ({ bytes: new Uint8Array([1, 2]), replacements: 1 }),
  });
  await handler(incoming, bindings);
  assert.equal(incoming.forwarded.length, 0);
  assert.deepEqual(bindings.sent.map((item) => item.to), ['a@example.com', 'b@example.com']);
  assert.ok(bindings.sent.every((item) => item.from === 'no-reply@example.com' && item.raw instanceof ReadableStream));
  assert.equal(new Set(bindings.sent.map((item) => item.raw)).size, 2);
});

test('the compiled replacer reaches the rewrite step', async () => {
  const incoming = message('team@example.com');
  const bindings = env();
  let seen = null;
  const handler = createEmailHandler(FakeEmailMessage, {
    rewrite: async (_raw, options) => {
      seen = options;
      return { bytes: new Uint8Array([1]), replacements: 1 };
    },
  });
  await handler(incoming, bindings);
  assert.deepEqual(seen.replacer.replaceCore('Alice'), { text: 'Bob', count: 1 });
  assert.equal(seen.sender, 'no-reply@example.com');
  assert.equal(seen.viaLabel, 'via example.com');
  assert.equal(seen.originalRecipient, 'team@example.com');
});

test('rewrite failure forwards the original instead of dropping mail', async () => {
  const incoming = message();
  const bindings = env();
  const handler = createEmailHandler(FakeEmailMessage, {
    rewrite: async () => { throw new Error('synthetic parse failure'); },
  });
  await handler(incoming, bindings);
  assert.deepEqual(incoming.forwarded, ['owner@example.com']);
});

test('delivery attempts every destination and reports partial failure', async () => {
  const incoming = message('team@example.com');
  const bindings = env();
  bindings.EMAIL.send = async function (item) {
    this.owner.sent.push(item);
    if (item.to === 'a@example.com') throw new Error('synthetic rejection');
  };
  const handler = createEmailHandler(FakeEmailMessage, {
    rewrite: async () => ({ bytes: new Uint8Array([1]), replacements: 1 }),
  });
  await assert.rejects(handler(incoming, bindings), /1 destination/);
  assert.equal(bindings.sent.length, 2);
});

test('not-forwardable messages are delivered nowhere', async () => {
  const incoming = message();
  incoming.canBeForwarded = false;
  const bindings = env();
  const handler = createEmailHandler(FakeEmailMessage, {
    rewrite: async () => ({ bytes: new Uint8Array([1]), replacements: 0 }),
  });
  await handler(incoming, bindings);
  assert.equal(incoming.forwarded.length, 0);
  assert.equal(bindings.sent.length, 0);
});

test('a broken configuration rejects the message instead of dropping it silently', async () => {
  const incoming = message();
  const bindings = env({ NAME_MAP: undefined });
  const handler = createEmailHandler(FakeEmailMessage, {
    rewrite: async () => ({ bytes: new Uint8Array([1]), replacements: 0 }),
  });
  await assert.rejects(handler(incoming, bindings), /NAME_MAP/);
  assert.equal(incoming.forwarded.length, 0);
  assert.equal(bindings.sent.length, 0);
});
