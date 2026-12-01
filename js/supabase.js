import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// Local Supabase connection.
const SUPABASE_URL = 'http://127.0.0.1:54321';

// Use your actual LOCAL anon key here.
const SUPABASE_ANON_KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_ANON_KEY
);