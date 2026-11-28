import assert from 'node:assert/strict';
import test from 'node:test';
import command from '../../netlify/functions/tender-command.mjs';

test('the tender relay forwards only the signed tender command and preserves its response', async t => {
  const origin = 'https://avi-salesconnect.netlify.app';
  const headers = { origin, authorization: 'Bearer synthetic', apikey: 'public', 'content-type': 'application/json' };
  const body = JSON.stringify({ p_action: 'register_details', p_request_key: 'synthetic-key' });
  const upstream = t.mock.method(globalThis, 'fetch', async (target, options) => {
    assert.equal(target, 'https://abhmnuwxhoumuqodqmzg.supabase.co/rest/v1/rpc/execute_tender_command');
    assert.equal(options.headers.authorization, headers.authorization);
    assert.equal(options.headers.apikey, headers.apikey);
    assert.equal(options.body, body);
    assert.equal(options.redirect, 'error');
    return Response.json({ code: 'PT409', message: 'Tender changed.' }, { status: 409 });
  });
  const request = overrides => new Request(origin + '/api/tender-command', { method: 'POST', headers, body, ...overrides });
  assert.equal((await command(request({ headers: { ...headers, origin: 'https://invalid.example' } }))).status, 403);
  assert.equal((await command(request({ headers: { ...headers, authorization: '' } }))).status, 401);
  assert.equal((await command(request({ headers: { ...headers, 'content-type': 'text/plain' } }))).status, 415);
  assert.equal(upstream.mock.callCount(), 0);
  const result = await command(request());
  assert.equal(result.status, 409);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.equal((await result.json()).code, 'PT409');
  assert.equal(upstream.mock.callCount(), 1);
});
