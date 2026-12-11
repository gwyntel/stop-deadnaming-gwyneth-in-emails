import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoutes, readConfig, destinationsFor } from '../src/config.js';

const base = () => ({
  MAIL_FROM: 'no-reply@example.com',
  NAME_MAP: JSON.stringify([{ from: 'Alice', to: 'Bob' }]),
  DEFAULT_DESTINATIONS: JSON.stringify(['owner@example.com']),
});

test('reads every setting and derives the via label from MAIL_FROM', () => {
  const env = { ...base(), ROUTES: JSON.stringify({ 'team@example.com': ['a@example.com', 'b@example.com'] }) };
  const config = readConfig(env);
  assert.equal(config.mailFrom, 'no-reply@example.com');
  assert.deepEqual(config.pairs, [{ from: 'Alice', to: 'Bob' }]);
  assert.deepEqual(config.defaultDestinations, ['owner@example.com']);
  assert.equal(config.viaLabel, 'via example.com');
  assert.deepEqual(destinationsFor('team@example.com', config), ['a@example.com', 'b@example.com']);
});

test('ROUTES is optional and VIA_LABEL overrides the derived label', () => {
  const config = readConfig({ ...base(), VIA_LABEL: 'through mail.example.com' });
  assert.equal(config.viaLabel, 'through mail.example.com');
  assert.deepEqual(destinationsFor('anything@example.com', config), ['owner@example.com']);
});

test('routing keys are case-insensitive and destinations cannot be mutated through them', () => {
  const config = readConfig({ ...base(), ROUTES: JSON.stringify({ 'Team@Example.com': ['a@example.com'] }) });
  assert.deepEqual(destinationsFor('TEAM@example.COM', config), ['a@example.com']);
  destinationsFor('team@example.com', config).push('evil@example.com');
  assert.deepEqual(destinationsFor('team@example.com', config), ['a@example.com']);
});

test('a partial configuration is rejected rather than guessed', () => {
  assert.throws(() => readConfig({ NAME_MAP: base().NAME_MAP, DEFAULT_DESTINATIONS: base().DEFAULT_DESTINATIONS }), /MAIL_FROM/);
  assert.throws(() => readConfig({ MAIL_FROM: base().MAIL_FROM, DEFAULT_DESTINATIONS: base().DEFAULT_DESTINATIONS }), /NAME_MAP/);
  assert.throws(() => readConfig({ ...base(), DEFAULT_DESTINATIONS: undefined }), /DEFAULT_DESTINATIONS/);
});

test('malformed JSON and empty lists are named in the error', () => {
  assert.throws(() => readConfig({ ...base(), NAME_MAP: '{not json' }), /NAME_MAP is not valid JSON/);
  assert.throws(() => readConfig({ ...base(), NAME_MAP: '[]' }), /NAME_MAP must be a non-empty array/);
  assert.throws(() => readConfig({ ...base(), NAME_MAP: JSON.stringify([{ from: 'Alice' }]) }), /NAME_MAP\[0\]\.to/);
  assert.throws(() => readConfig({ ...base(), DEFAULT_DESTINATIONS: JSON.stringify(['not-an-address']) }), /DEFAULT_DESTINATIONS\[0\]/);
});

test('routes must map an address to a non-empty destination list', () => {
  assert.throws(() => parseRoutes({ 'team@example.com': [] }), /non-empty array of destinations/);
  assert.throws(() => parseRoutes(['team@example.com']), /must be an object/);
  assert.throws(() => parseRoutes({ 'team@example.com': ['nope'] }), /ROUTES\["team@example.com"\]\[0\]/);
});
