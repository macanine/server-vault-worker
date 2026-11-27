const utf8 = new TextEncoder();
const decoder = new TextDecoder();

export function encode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
}

export function randomToken(prefix: string): string {
  return prefix + encode(crypto.getRandomValues(new Uint8Array(32)));
}

export async function digest(value: string): Promise<string> {
  return encode(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8.encode(value))));
}

export async function matches(input: string, secret: string): Promise<boolean> {
  const [left, right] = await Promise.all([digest(input), digest(secret)]);
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export function vaultKey(secret: string): Promise<CryptoKey> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret) || decode(secret).byteLength !== 32) {
    throw new Error('VAULT_ENCRYPTION_KEY must encode exactly 32 bytes.');
  }
  return crypto.subtle.importKey('raw', decode(secret), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

function recordContext(id: string, revision: number) {
  return utf8.encode(`server-vault:v1:${id}:${revision}`);
}

export async function seal(key: CryptoKey, id: string, revision: number, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: recordContext(id, revision) }, key, utf8.encode(JSON.stringify(value)),
  );
  return { nonce: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

export async function unseal<T>(key: CryptoKey, id: string, revision: number, nonce: string, ciphertext: string): Promise<T> {
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decode(nonce), additionalData: recordContext(id, revision) }, key, decode(ciphertext),
  );
  return JSON.parse(decoder.decode(clear)) as T;
}
