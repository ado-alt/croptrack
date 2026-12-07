import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const SUPABASE_URL = 'https://qmvnnqpwmtzjgffnpffn.supabase.co';

const SUPABASE_ANON_KEY = 'sb_publishable_tqSGTp6EuCACDZygwarg5w_j8jA-yfT';

export const supabase = createClient(
    SUPABASE_URL,
    SUPABASE_ANON_KEY
);