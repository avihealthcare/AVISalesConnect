// Opt-in. Use only the authorized staging project and synthetic accounts.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';

assert.equal(process.env.CONFIRM_AVI_STAGING, 'synthetic-only');
const url = new URL(process.env.AVI_STAGING_URL);
const publicKey = process.env.AVI_STAGING_PUBLISHABLE_KEY;
assert.ok(url.protocol === 'https:' && /^[a-z0-9]+[.]supabase[.]co$/.test(url.hostname));
assert.notEqual(url.hostname, 'abhmnuwxhoumuqodqmzg.supabase.co', 'Never run against the live AVI pilot');
assert.ok(typeof publicKey === 'string' && publicKey.startsWith('sb_publishable_'));
const fixture = JSON.parse(readFileSync(process.env.AVI_STAGING_FIXTURE, 'utf8'));
assert.equal(url.origin, fixture.origin, 'Fixture belongs to a different staging project');

async function signIn(identity) {
  assert.match(identity.email, /^[a-z0-9-]+@example[.]invalid$/);
  const api = createClient(url.origin, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const response = await api.auth.signInWithPassword(identity);
  assert.equal(response.error?.code, undefined, 'Synthetic sign-in failed');
  assert.ok(response.data.session?.access_token);
  return { api, token: response.data.session.access_token };
}

function file(stage, session) {
  const endpoint = new URL('/functions/v1/private-files', url);
  endpoint.searchParams.set('stage', stage);
  const headers = { apikey: publicKey };
  if (session) headers.Authorization = `Bearer ${session.token}`;
  return fetch(endpoint, { headers, signal: AbortSignal.timeout(15000) });
}

async function checkPrivateFile(evidence, owner, peer, outsider) {
  const { stage, path, sha256 } = evidence;
  const [visible, peerFile, outsideFile, missingFile, anonymous] = await Promise.all([
    file(stage, owner), file(stage, peer), file(stage, outsider), file(randomUUID(), peer), file(stage),
  ]);
  assert.equal(visible.status, 200);
  assert.equal(createHash('sha256').update(Buffer.from(await visible.arrayBuffer())).digest('hex'), sha256);
  assert.match(visible.headers.get('cache-control'), /no-store/);
  assert.equal(missingFile.status, 404);
  const missingBody = await missingFile.text();
  for (const inaccessible of [peerFile, outsideFile]) {
    assert.equal(inaccessible.status, missingFile.status);
    assert.equal(await inaccessible.text(), missingBody, 'An inaccessible stage must look like a missing stage');
  }
  assert.equal(anonymous.status, 401);
  const bucket = owner.api.storage.from('avi-file-quarantine');
  assert.ok((await bucket.download(path)).error, 'Even the owner cannot bypass the file worker');
  assert.ok((await bucket.createSignedUrl(path, 60)).error, 'Even the owner cannot mint a bearer link');
}

test('staging Auth, CRM and private evidence enforce own, peer and cross-organization access', async () => {
  const [owner, peer, outsider] = await Promise.all([fixture.owner, fixture.peer, fixture.outsider].map(signIn));
  const lead = session => session.api.from('leads').select('id').eq('id', fixture.lead);
  const claim = session => session.api.rpc('read_expense_workspace', { p_org: fixture.organization });
  const tender = session => session.api.rpc('tender_workspace', {
    p_organization_id: fixture.organization, p_tender_id: fixture.tender,
  });
  const ownerLead = await lead(owner);
  assert.ifError(ownerLead.error);
  assert.deepEqual(ownerLead.data, [{ id: fixture.lead }]);
  const ownerClaim = await claim(owner);
  assert.ifError(ownerClaim.error);
  assert.ok(ownerClaim.data.records.some(record => record.id === fixture.claim));
  const ownerTender = await tender(owner);
  assert.ifError(ownerTender.error);
  assert.equal(ownerTender.data.record.id, fixture.tender);

  const peerLead = await lead(peer);
  assert.ifError(peerLead.error);
  assert.deepEqual(peerLead.data, []);
  const peerClaim = await claim(peer);
  assert.ifError(peerClaim.error);
  assert.ok(!peerClaim.data.records.some(record => record.id === fixture.claim));
  assert.equal((await tender(peer)).error?.code, '42501');
  assert.deepEqual((await lead(outsider)).data, []);
  assert.equal((await claim(outsider)).error?.code, '42501');
  assert.equal((await tender(outsider)).error?.code, '42501');
  const spoofedMetadata = await peer.api.auth.updateUser({ data: { role: 'admin', organization_id: fixture.organization } });
  assert.ifError(spoofedMetadata.error);
  assert.deepEqual((await lead(peer)).data, []);
  assert.equal((await tender(peer)).error?.code, '42501');
  assert.equal((await owner.api.from('leads').update({ id: randomUUID() }).eq('id', fixture.lead)).error?.code, '42501');

  await checkPrivateFile(fixture.tenderAttachment, owner, peer, outsider);
  await checkPrivateFile(fixture.receipt, owner, peer, outsider);
});
