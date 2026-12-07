import { sm3, sm4 } from "sm-crypto-v2";

export const VAULT_ALGORITHM = "SM4-CBC-HMAC-SM3";
export const VAULT_KEY_SIZE = 48;
const HEADER = new TextEncoder().encode("GPV2");
const DOMAIN = new TextEncoder().encode(
  "gitpulse/auth-vault/v2/SM4-CBC-HMAC-SM3\0",
);
const invalid = () => new Error("加密账号数据校验失败，无法读取");

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const result = new Uint8Array(
    parts.reduce((length, part) => length + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
function authenticate(key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array) {
  const hex = sm3(concat(DOMAIN, HEADER, iv, ciphertext), {
    key: key.subarray(16),
    mode: "hmac",
  });
  return Uint8Array.from(hex.match(/../g)!, (pair) =>
    Number.parseInt(pair, 16),
  );
}
export function encryptVault(
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
) {
  if (key.length !== VAULT_KEY_SIZE || iv.length !== 16) throw invalid();
  const ciphertext = new Uint8Array(
    sm4.encrypt(plaintext, key.subarray(0, 16), {
      mode: "cbc",
      padding: "pkcs#7",
      iv,
      output: "array",
    }),
  );
  return {
    ciphertext: ciphertext.buffer,
    tag: authenticate(key, iv, ciphertext),
  };
}
export function decryptVault(
  key: Uint8Array,
  iv: Uint8Array,
  ciphertext: ArrayBuffer,
  tag: Uint8Array,
) {
  if (
    key.length !== VAULT_KEY_SIZE ||
    iv.length !== 16 ||
    tag.length !== 32 ||
    !ciphertext.byteLength ||
    ciphertext.byteLength % 16
  )
    throw invalid();
  const expected = authenticate(key, iv, new Uint8Array(ciphertext));
  let difference = 0;
  // Compare all tag bytes before decryption; JS engines do not guarantee constant time.
  for (let i = 0; i < expected.length; i++) difference |= expected[i] ^ tag[i];
  if (difference) throw invalid();
  return new Uint8Array(
    sm4.decrypt(new Uint8Array(ciphertext), key.subarray(0, 16), {
      mode: "cbc",
      padding: "pkcs#7",
      iv,
      output: "array",
    }),
  );
}
