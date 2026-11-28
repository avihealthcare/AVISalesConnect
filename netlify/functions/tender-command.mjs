const pilotOrigin = 'https://avi-salesconnect.netlify.app';
const tenderRpc = 'https://abhmnuwxhoumuqodqmzg.supabase.co/rest/v1/rpc/execute_tender_command';
const responseHeaders = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };

function reject(status, code, message) {
  return Response.json({ code, message, details: null, hint: null }, { status, headers: responseHeaders });
}

export default async function tenderCommand(request) {
  if (request.method !== 'POST') return reject(405, 'METHOD', 'Only POST is accepted.');
  const origin = request.headers.get('origin');
  if (origin && origin !== pilotOrigin) return reject(403, 'ORIGIN', 'Origin not allowed.');
  const authorization = request.headers.get('authorization');
  const apiKey = request.headers.get('apikey');
  if (!authorization?.startsWith('Bearer ') || !apiKey) return reject(401, 'SESSION', 'Sign in to save a tender.');
  if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/json') {
    return reject(415, 'FORMAT', 'The tender command must be JSON.');
  }
  const body = await request.text();
  if (body.length > 200_000) return reject(413, 'SIZE', 'The tender command is too large.');

  try {
    const upstream = await fetch(tenderRpc, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { authorization, apikey: apiKey, 'content-type': 'application/json' },
      body,
    });
    const contentType = upstream.headers.get('content-type');
    if (!contentType?.includes('application/json')) {
      return reject(502, 'UPSTREAM', 'Could not confirm the save. Retry with the same details.');
    }
    return new Response(upstream.body, {
      status: upstream.status, headers: { ...responseHeaders, 'content-type': contentType },
    });
  } catch {
    return reject(504, 'UPSTREAM', 'Could not confirm the save. Retry with the same details.');
  }
}

export const config = { path: '/api/tender-command' };
