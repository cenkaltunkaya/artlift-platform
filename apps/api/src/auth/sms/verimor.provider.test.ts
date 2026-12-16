import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../config/env.js';
import { toGsm, VerimorSmsProvider } from './verimor.provider.js';

const env = { VERIMOR_USERNAME: '908501234567', VERIMOR_PASSWORD: 'x', VERIMOR_SOURCE_ADDR: 'ARTLIFT' } as Env;

afterEach(() => vi.unstubAllGlobals());

describe('Verimor SMS', () => {
  it('Türkçe harfleri GSM karşılığına çevirir', () => {
    expect(toGsm('Şifre sıfırlama: Öğle üçte İçeri')).toBe('Sifre sifirlama: Ogle ucte Iceri');
  });

  it('numarayı 90... biçiminde ve başlıkla gönderir; hata dönerse fırlatır', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('123', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await new VerimorSmsProvider(env).send('+905321112233', 'Bakımınız yapıldı')).toEqual({ id: '123' });
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body as string);
    expect(body).toMatchObject({ source_addr: 'ARTLIFT', datacoding: '0', is_commercial: false, messages: [{ dest: '905321112233', msg: 'Bakiminiz yapildi' }] });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('WRONG_PASSWORD', { status: 400 })));
    await expect(new VerimorSmsProvider(env).send('+905321112233', 'x')).rejects.toMatchObject({ status: 400, detail: 'WRONG_PASSWORD' });
  });

  it('Arapça metin Unicode gönderilir', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('1', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await new VerimorSmsProvider(env).send('+905321112233', 'رمز');
    expect(JSON.parse(fetchMock.mock.calls[0]![1].body as string).datacoding).toBe('2');
  });
});
