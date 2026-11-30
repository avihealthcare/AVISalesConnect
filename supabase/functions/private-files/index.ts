import { createClient } from 'npm:@supabase/supabase-js@2.119.2';
import { createPrivateFileHandler } from '../_shared/private-files.js';

const client = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { autoRefreshToken: false, persistSession: false } },
);

const allowedOrigin = Deno.env.get('AVI_FILE_ALLOWED_ORIGIN')?.trim() || 'https://avi-salesconnect.netlify.app';
Deno.serve(createPrivateFileHandler({
  client,
  allowedOrigin,
  enabled: Deno.env.get('AVI_PRIVATE_FILES_ENABLED') !== 'false',
}));
