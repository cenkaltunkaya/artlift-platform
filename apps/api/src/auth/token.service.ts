import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { ENV, type Env } from '../config/env.js';
import { randomToken, sha256 } from '../common/crypto.js';

export const ACCESS_COOKIE = 'al_at';
export const REFRESH_COOKIE = 'al_rt';
export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;
const REFRESH_PATH = '/api/v1/auth';

export interface AccessPayload {
  sub: string;
  tid: string;
  sid: string;
}

@Injectable()
export class TokenService {
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) private readonly env: Env) {
    this.key = new TextEncoder().encode(env.JWT_SECRET);
  }

  signAccess(p: AccessPayload): Promise<string> {
    return new SignJWT({ tid: p.tid, sid: p.sid })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(p.sub)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TTL_SEC}s`)
      .sign(this.key);
  }

  async verifyAccess(token: string): Promise<AccessPayload | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'] });
      if (typeof payload.sub !== 'string' || typeof payload.tid !== 'string' || typeof payload.sid !== 'string')
        return null;
      return { sub: payload.sub, tid: payload.tid, sid: payload.sid };
    } catch {
      return null;
    }
  }

  /** Yenileme token'ı: "<oturumId>.<rastgele>". Veritabanında yalnızca özeti tutulur. */
  newRefresh(sessionId: string) {
    const raw = `${sessionId}.${randomToken()}`;
    return { raw, hash: sha256(raw) };
  }

  parseRefresh(raw: string): { sessionId: string; hash: string } | null {
    const [sessionId, secret] = raw.split('.');
    if (!sessionId || !secret || !/^[0-9a-f-]{36}$/.test(sessionId)) return null;
    return { sessionId, hash: sha256(raw) };
  }

  setCookies(res: Response, access: string, refresh: string) {
    const base = { httpOnly: true, secure: this.env.COOKIE_SECURE, sameSite: 'lax' as const };
    res.cookie(ACCESS_COOKIE, access, { ...base, path: '/', maxAge: ACCESS_TTL_SEC * 1000 });
    res.cookie(REFRESH_COOKIE, refresh, { ...base, path: REFRESH_PATH, maxAge: REFRESH_TTL_SEC * 1000 });
  }

  clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, { path: '/' });
    res.clearCookie(REFRESH_COOKIE, { path: REFRESH_PATH });
  }
}
