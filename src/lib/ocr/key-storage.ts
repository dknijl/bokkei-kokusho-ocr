export interface EncryptedKey {
  version: 1;
  salt: string;
  iv: string;
  ciphertext: string;
}

const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
const decode = (text: string) => Uint8Array.from(atob(text), char => char.charCodeAt(0));
const utf8 = new TextEncoder();

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey("raw", utf8.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt }, material,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export async function encryptKey(secret: string, passphrase: string, endpoint: string, model: string): Promise<EncryptedKey> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const additionalData = utf8.encode(JSON.stringify([endpoint, model]));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, key, utf8.encode(secret));
  return { version: 1, salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

export async function decryptKey(record: EncryptedKey, passphrase: string, endpoint: string, model: string) {
  if (record.version !== 1) throw new Error("Unsupported encrypted key");
  const key = await deriveKey(passphrase, decode(record.salt));
  const additionalData = utf8.encode(JSON.stringify([endpoint, model]));
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(record.iv), additionalData }, key, decode(record.ciphertext));
  return new TextDecoder().decode(plaintext);
}
