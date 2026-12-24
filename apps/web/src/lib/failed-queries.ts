'use client';
import { useQueryClient, type Query } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from './api';

/**
 * "Kayıt yok" güvenlik ağı (denetim 24.12.2026, web-kod-03/04): ekranda açık olan bir sorgu sunucu hatası ya da
 * bağlantı kopması yüzünden HİÇ veri alamadıysa, boş liste / "bulunamadı" kutusu (EmptyState) kendiliğinden
 * "Yüklenemedi – Tekrar dene" kutusuna döner. Böylece hata durumunu elle yazmayı unutan ekran da yanlış bilgi vermez.
 *
 * Sayılmayanlar: sunucunun bilerek verdiği 4xx yanıtları (404 "bulunamadı", 403 "yetki yok" gerçekten boş demektir)
 * ve menü rozetleri gibi her sayfada dönen arka plan sorguları.
 */
const BACKGROUND_KEYS = new Set(['approval-inbox', 'notifications', 'me']);

/** Geçici hata mı: bağlantı yok (0), sunucu hatası (5xx), zaman aşımı, hız sınırı ya da beklenmeyen istemci hatası. */
export function isTransientError(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  return e.status === 0 || e.status >= 500 || e.status === 408 || e.status === 429;
}

const failedNow = (q: Query) =>
  q.state.status === 'error' &&
  q.state.data === undefined &&
  q.state.fetchStatus === 'idle' &&
  q.getObserversCount() > 0 &&
  !BACKGROUND_KEYS.has(String(q.queryKey[0])) &&
  !(q.queryKey[0] === 'conversations' && q.queryKey[1] === 'summary') &&
  isTransientError(q.state.error);

/** Ekranda açık olup veri alamamış sorgular ve hepsini yeniden deneyen işlev. */
export function useFailedQueries(): { error: unknown; failed: boolean; retry: () => void } {
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    const cache = qc.getQueryCache();
    const check = () => {
      const first = cache.getAll().find(failedNow);
      setError(first ? first.state.error : null);
    };
    check();
    return cache.subscribe(check);
  }, [qc]);
  const retry = useCallback(() => void qc.refetchQueries({ predicate: failedNow }), [qc]);
  return { error, failed: error !== null, retry };
}
