// Checks the organizer PIN against the salted hash in config.js.
// The code itself is never in the files, so it cannot be read from the page
// source. This is still a lock, not a vault: the check happens in the browser,
// so someone determined could try every code offline. See README.

import {
  ORGANIZER_PIN_SALT,
  ORGANIZER_PIN_HASH,
  ORGANIZER_PIN_ITERATIONS,
} from './config.js';

const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// constant time, so the comparison itself gives nothing away
function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyPin(input) {
  const pin = String(input ?? '').trim();
  if (!pin) return false;

  // crypto.subtle only exists in a secure context (https, or localhost)
  if (!globalThis.crypto?.subtle) {
    throw new Error('A kód ellenőrzéséhez https kapcsolat kell.');
  }

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: fromBase64(ORGANIZER_PIN_SALT),
      iterations: ORGANIZER_PIN_ITERATIONS,
    },
    key,
    256,
  );

  return sameBytes(new Uint8Array(bits), fromBase64(ORGANIZER_PIN_HASH));
}
