/**
 * pinCrypto.js
 * Salted PBKDF2-SHA256 hashing for the Admin PIN using Web Crypto API.
 */

const ITERATIONS = 100000;

const toHex = (buffer) =>
  Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

const fromHex = (hex) => {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
};

const getSubtle = () => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto.subtle;
  }
  return null;
};

const generateSaltHex = () => {
  const bytes = new Uint8Array(16);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return toHex(bytes);
};

/**
 * Hash a PIN with a random (or provided) 16-byte salt using PBKDF2-SHA256.
 * Format: "pbkdf2$<saltHex>$<hashHex>"
 */
export const hashPin = async (pin, existingSaltHex = null) => {
  const subtle = getSubtle();
  const saltHex = existingSaltHex || generateSaltHex();

  if (!subtle) {
    // Fallback only if subtle crypto is unavailable in an unsupported runtime
    return `plain$${saltHex}$${String(pin)}`;
  }

  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    'raw',
    encoder.encode(String(pin)),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derived = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: fromHex(saltHex),
      iterations: ITERATIONS,
      hash: 'SHA-256'
    },
    keyMaterial,
    256
  );

  return `pbkdf2$${saltHex}$${toHex(derived)}`;
};

/**
 * Verify an entered PIN against a stored hash (or legacy plaintext PIN).
 */
export const verifyPin = async (enteredPin, storedValue) => {
  if (!storedValue) return String(enteredPin) === '1234';

  if (String(storedValue).startsWith('pbkdf2$')) {
    const parts = String(storedValue).split('$');
    if (parts.length !== 3) return false;
    const [, saltHex] = parts;
    const candidate = await hashPin(enteredPin, saltHex);
    return candidate === storedValue;
  }

  if (String(storedValue).startsWith('plain$')) {
    const parts = String(storedValue).split('$');
    return parts[2] === String(enteredPin);
  }

  return String(enteredPin) === String(storedValue);
};
