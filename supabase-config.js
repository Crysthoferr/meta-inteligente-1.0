
const SUPABASE_URL = 'https://krkpfmeverbwmjaknpcn.supabase.co';

const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_YxB88inagv7iRFVW4JrK5g_detn4CnW';

window.supabaseClient = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY
);
