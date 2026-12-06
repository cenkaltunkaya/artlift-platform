import { generateSecret, generateURI, verifySync } from 'otplib';

export const newTotpSecret = () => generateSecret();
export const totpUri = (secret: string, label: string, issuer: string) => generateURI({ issuer, label, secret });
export function verifyTotp(secret: string, token: string): boolean {
  try {
    return verifySync({ secret, token, epochTolerance: 30 }).valid;
  } catch {
    return false;
  }
}
