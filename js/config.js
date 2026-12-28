// The only file you fill in after creating the Supabase project.
// See the "Beüzemelés" section of README.md.

// Supabase project API URL, e.g. "https://abcdefghijkl.supabase.co".
// NOT the dashboard URL. Leave empty to run in demo mode (localStorage only).
export const SUPABASE_URL = 'https://gpnnwxlcyhlpdoetjbdq.supabase.co';

// Public API key: Project Settings -> API Keys -> "Publishable key"
// (sb_publishable_...). On older projects: the "anon public" key.
// Both are public by design and safe to keep in the repo.
export const SUPABASE_ANON_KEY = 'sb_publishable_uRhjvCkCdLR1JkczZrYk5A_GqWppi0u';

// Organizer PIN, stored only as a salted PBKDF2-SHA256 hash, so the code
// cannot be read out of the page source. To change it, run
//   node tools/pin-hash.mjs <new pin>
// and paste the three lines it prints over the three below.
export const ORGANIZER_PIN_SALT = 'Z48d4JGeK9F5OT/WXV03Qw==';
export const ORGANIZER_PIN_HASH = '5TIXab9LhCUEfxtWrDykiFjDKG1eXvT4QnPCbC5Gi3A=';
export const ORGANIZER_PIN_ITERATIONS = 600000;

// Public page auto-refresh interval, in seconds.
export const AUTO_REFRESH_SEC = 20;
