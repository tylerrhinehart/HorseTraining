import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDatabase } from './tqa-db-healthcheck.mjs';

const env = {
  VITE_SUPABASE_URL: 'https://jdoypblyvhrljqiadzgq.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'synthetic-public-key',
};

test('requires a successful bounded GET of the dedicated synthetic row', async () => {
  const result = await checkDatabase(env, async (url, options) => {
    assert.equal(url, `${env.VITE_SUPABASE_URL}/rest/v1/tqa_healthcheck_probe?select=probe&limit=1`);
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['Cache-Control'], 'no-cache');
    assert.equal(options.headers.apikey, env.VITE_SUPABASE_ANON_KEY);
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json([{ probe: 'tqa-ok-v1' }]);
  });
  assert.match(result, /read the synthetic row/);
});

test('denials and provider errors never pass, and their bodies are not logged', async () => {
  for (const status of [401, 403, 404, 503, 526]) {
    await assert.rejects(checkDatabase(env, async () =>
      Response.json({ code: '42501', message: 'private error details' }, { status })),
    error => error.message.endsWith(`HTTP ${status}).`) && !error.message.includes('private'));
  }
});

test('empty, different and unexpected results never pass or disclose values', async () => {
  for (const value of [null, [], [null], [{ id: 'private-id' }], [{ probe: 'other' }],
    [{ probe: 'tqa-ok-v1', id: 'private-id' }], [{ probe: 'tqa-ok-v1' }, { probe: 'tqa-ok-v1' }]]) {
    await assert.rejects(checkDatabase(env, async () => Response.json(value)),
      error => error.message.includes('expected synthetic row') && !error.message.includes('private-id'));
  }
});

test('invalid JSON fails without printing response text', async () => {
  await assert.rejects(checkDatabase(env, async () => new Response('private payload')), /invalid JSON/);
});

test('wrong project or missing key fail before making a request', async () => {
  for (const settings of [
    { ...env, VITE_SUPABASE_URL: 'https://example.com' },
    { ...env, VITE_SUPABASE_ANON_KEY: '' },
  ]) {
    let sent = false;
    await assert.rejects(checkDatabase(settings, async () => { sent = true; }), /Configure/);
    assert.equal(sent, false);
  }
});
