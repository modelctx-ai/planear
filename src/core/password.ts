import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

/** OWASP 建议的一档：32 MB 内存，三轮。参数随哈希保存，以后调高时旧哈希仍能校验。 */
const COST = { N: 2 ** 15, r: 8, p: 3 };
const KEY_BYTES = 32;

const derive = (password: string, salt: Buffer, { N, r, p }: typeof COST) =>
  new Promise<Buffer>((resolve, reject) =>
    // 同一个字在不同输入法下可能有不同编码，先统一。
    scrypt(
      password.normalize("NFKC"),
      salt,
      KEY_BYTES,
      { N, r, p, maxmem: 256 * N * r },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  const { N, r, p } = COST;
  return ["scrypt", N, r, p, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** 没有密码时也计算一次，使响应时间不透露登录名是否存在。 */
export async function verifyPassword(password: string, hash: string | undefined) {
  const [, N, r, p, salt = "", expected = ""] = (hash ?? "").split("$");
  if (!hash) {
    await derive(password, Buffer.alloc(16), COST);
    return false;
  }
  const cost = { N: Number(N), r: Number(r), p: Number(p) };
  const key = await derive(password, Buffer.from(salt, "base64url"), cost);
  return timingSafeEqual(key, Buffer.from(expected, "base64url"));
}
