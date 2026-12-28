// Prints the three config.js lines for a new organizer PIN.
//   node tools/pin-hash.mjs 12345
// The PIN itself is never stored: only a salted PBKDF2-SHA256 hash of it, so
// nobody can read the code out of the page source. Keep the iteration count in
// step with js/pin.js.
import { pbkdf2Sync, randomBytes } from 'node:crypto';

const pin = (process.argv[2] ?? '').trim();
if (!/^\d{4,}$/.test(pin)) {
  console.error('Usage: node tools/pin-hash.mjs <pin>   (at least 4 digits)');
  process.exit(1);
}

const ITERATIONS = 600000;
const salt = randomBytes(16);
const hash = pbkdf2Sync(pin, salt, ITERATIONS, 32, 'sha256');

console.log(`export const ORGANIZER_PIN_SALT = '${salt.toString('base64')}';`);
console.log(`export const ORGANIZER_PIN_HASH = '${hash.toString('base64')}';`);
console.log(`export const ORGANIZER_PIN_ITERATIONS = ${ITERATIONS};`);
