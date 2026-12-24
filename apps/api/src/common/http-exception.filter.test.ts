import { ForbiddenException, Logger, type ArgumentsHost } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpExceptionFilter } from './http-exception.filter.js';

// Denetim test-01: beklenmeyen hatada kullanıcıya hata numarası döner; aynı numara sunucu kaydında aranabilir.
function run(exception: unknown, url = '/api/v1/customers/123?q=Ali+Veli&phone=05321112233') {
  const json = vi.fn((_body: Record<string, unknown>) => undefined);
  const status = vi.fn((_code: number) => ({ json }));
  const host = { switchToHttp: () => ({ getResponse: () => ({ status }), getRequest: () => ({ method: 'GET', originalUrl: url }) }) } as unknown as ArgumentsHost;
  new HttpExceptionFilter().catch(exception, host);
  return { status: status.mock.calls[0]![0], body: json.mock.calls[0]![0] };
}

describe('HttpExceptionFilter', () => {
  afterEach(() => vi.restoreAllMocks());

  it('beklenmeyen hata: 500 + hata numarası; kayıtta aynı numara, yöntem ve yol var; sorgu (kişisel veri) ve hata ayrıntısı yanıtta yok', () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const r = run(new Error('veritabanı parolası: gizli'));
    expect(r.status).toBe(500);
    expect(r.body).toEqual({ code: 'INTERNAL', messageKey: 'errors.internal', errorId: expect.stringMatching(/^[0-9A-F]{8}$/) });
    expect(JSON.stringify(r.body)).not.toContain('gizli');
    const line = String(log.mock.calls[0]![0]);
    expect(line).toContain(`[${r.body.errorId as string}] GET /api/v1/customers/123`);
    expect(line).toContain('veritabanı parolası: gizli');
    expect(line).not.toContain('05321112233');
    expect(line).not.toContain('Ali');
  });

  it('her hataya ayrı numara verilir', () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    expect(run(new Error('a')).body.errorId).not.toBe(run(new Error('b')).body.errorId);
  });

  it('bilinen hatalar (403 vb.) değişmez: hata numarası eklenmez, kayda yazılmaz', () => {
    const log = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const r = run(new ForbiddenException());
    expect(r.status).toBe(403);
    expect(r.body).toEqual({ code: 'FORBIDDEN', messageKey: 'errors.forbidden' });
    expect(log).not.toHaveBeenCalled();
  });
});
