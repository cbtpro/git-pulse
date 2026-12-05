import { describe, expect, it } from "vitest";
import { decryptVault, encryptVault } from "../src/services/auth/VaultCrypto";
import vector from "./fixtures/vault-sm4-sm3.json";

const bytes = (hex: string) =>
  Uint8Array.from(hex.match(/../g)!, (x) => parseInt(x, 16));
describe("national crypto vault", () => {
  it("matches an independent OpenSSL SM4-CBC and HMAC-SM3 fixture", () => {
    const encrypted = encryptVault(
      bytes(vector.key),
      bytes(vector.iv),
      new TextEncoder().encode(vector.plaintext),
    );
    const expected = bytes(vector.envelope);
    expect(new Uint8Array(encrypted.ciphertext)).toEqual(
      expected.slice(20, -32),
    );
    expect(encrypted.tag).toEqual(expected.slice(-32));
    expect(
      new TextDecoder().decode(
        decryptVault(
          bytes(vector.key),
          bytes(vector.iv),
          encrypted.ciphertext,
          encrypted.tag,
        ),
      ),
    ).toBe(vector.plaintext);
  });
  it("authenticates every IV, ciphertext and tag byte before decrypting", () => {
    const expected = bytes(vector.envelope);
    for (let index = 4; index < expected.length; index++) {
      const altered = expected.slice();
      altered[index] ^= 1;
      expect(() =>
        decryptVault(
          bytes(vector.key),
          altered.slice(4, 20),
          altered.slice(20, -32).buffer,
          altered.slice(-32),
        ),
      ).toThrow("校验失败");
    }
    expect(() =>
      decryptVault(
        new Uint8Array(48),
        bytes(vector.iv),
        expected.slice(20, -32).buffer,
        expected.slice(-32),
      ),
    ).toThrow("校验失败");
  });
  it.each(["", "1", "1234567890123456", "国密🔐".repeat(100)])(
    "round trips empty, aligned and Unicode plaintext: %s",
    (value) => {
      const encrypted = encryptVault(
        bytes(vector.key),
        bytes(vector.iv),
        new TextEncoder().encode(value),
      );
      expect(
        new TextDecoder().decode(
          decryptVault(
            bytes(vector.key),
            bytes(vector.iv),
            encrypted.ciphertext,
            encrypted.tag,
          ),
        ),
      ).toBe(value);
    },
  );
});
