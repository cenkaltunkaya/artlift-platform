import argon2 from 'argon2';

const OPTIONS = { type: argon2.argon2id as 2, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (plain: string) => argon2.hash(plain, OPTIONS);
export const verifyPassword = (hash: string, plain: string) => argon2.verify(hash, plain).catch(() => false);

/** Kullanıcı bulunamadığında da aynı sürede cevap vermek için (hesap var mı tahminini önler). */
let dummy: Promise<string> | null = null;
export async function burnPasswordCheck(plain: string) {
  dummy ??= hashPassword('zaman-esitleme-icin-sahte-sifre');
  await verifyPassword(await dummy, plain);
}
