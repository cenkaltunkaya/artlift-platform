import * as Crypto from 'expo-crypto';
import { uuidv7 } from './uuid';

/** Kuyruk kaydı kimliği (UUIDv7, telefonda). */
export const newClientId = () => uuidv7((n) => Crypto.getRandomBytes(n));
export const newUuid = () => Crypto.randomUUID();
