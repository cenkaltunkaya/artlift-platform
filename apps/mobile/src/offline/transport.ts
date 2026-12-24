import { FIELD_UNPROCESSED_MAX_FILES } from '@artlift/shared';
import { ApiError, type ApiClient } from '../api/client';
import type { OutboxTransport, ReportOutcome, TransportResponse } from './outbox';
import type { OutboxFile, OutboxItem } from './types';
import { withSentAt } from '../field/attendance';

/** Dosyayı çok parçalı gövdeye ekler (React Native: {uri,name,type}; web: Blob). Platforma göre dışarıdan verilir. */
export type AppendFile = (form: FormData, field: string, file: OutboxFile) => Promise<void>;

export const nativeAppendFile: AppendFile = async (form, field, f) => {
  // React Native FormData dosyayı adresinden okur (bellekte tutmaz).
  form.append(field, { uri: f.uri, name: f.name, type: f.type } as unknown as Blob);
};

const outcome = (e: unknown): TransportResponse =>
  e instanceof ApiError
    ? { status: e.status || null, code: e.code, messageKey: e.body.messageKey ?? null, meta: e.body.meta ?? null }
    : { status: null, code: null };

const FILE_REJECTIONS = new Set(['TOO_MANY_PHOTOS', 'FILE_TOO_LARGE', 'INVALID_FILE_TYPE']);

/** Kuyruğun API köprüsü: aynı web uçları, aynı gövdeler (iş kuralı tekrar yazılmaz). */
export class ApiOutboxTransport implements OutboxTransport {
  constructor(
    private readonly api: ApiClient,
    private readonly appendFile: AppendFile,
    private readonly installationId: () => Promise<string | null>,
  ) {}

  async send(item: OutboxItem): Promise<TransportResponse> {
    try {
      if (item.multipart) {
        const form = new FormData();
        form.append('data', JSON.stringify(item.body ?? {}));
        for (const f of item.files) await this.appendFile(form, f.field, f);
        await this.api.request(item.path, { method: item.method, form, timeoutMs: 120_000 });
      } else {
        // Mesai kaydına gönderim anındaki telefon saati eklenir (web ile aynı; bekleme süresi "saat farkı" sayılmaz).
        const data = await this.api.request(item.path, { method: item.method, body: withSentAt(item.path, item.body ?? {}, new Date()) });
        return { status: 200, code: null, data };
      }
      return { status: 200, code: null };
    } catch (e) {
      return outcome(e);
    }
  }

  async reportUnprocessed(item: OutboxItem): Promise<ReportOutcome> {
    const installationId = await this.installationId();
    const data = {
      clientId: item.clientId,
      action: item.action,
      method: item.method,
      path: item.path,
      payload: item.body ?? null,
      errorStatus: Math.min(599, Math.max(400, item.lastErrorStatus ?? 400)),
      errorCode: (item.lastErrorCode ?? '').replace(/[^A-Z0-9_]/g, '').slice(0, 80),
      occurredAt: item.createdAt,
      ...(installationId ? { installationId } : {}),
    };
    const attempt = async (withFiles: boolean, body: Record<string, unknown> = data) => {
      const form = new FormData();
      form.append('data', JSON.stringify(body));
      if (withFiles)
        for (const f of item.files.slice(0, FIELD_UNPROCESSED_MAX_FILES)) await this.appendFile(form, 'files', f);
      await this.api.request('/field/unprocessed', { method: 'POST', form, timeoutMs: 120_000 });
    };
    const retryable = (e: unknown) => !(e instanceof ApiError) || e.isNetwork || e.status >= 500 || e.status === 429 || e.status === 401;
    /**
     * mobil-10: kayıt kalıcı olarak iletilemiyorsa (çok büyük gövde, çok fazla fotoğraf …) ofise en azından içeriksiz kısa
     * bir uyarı düşer: hangi işlem, hangi uç, ne zaman. İçerik ve fotoğraflar telefonda kalır; teknisyen ofisi arar.
     */
    const notifyOnly = async (): Promise<ReportOutcome> => {
      try {
        await attempt(false, { ...data, payload: { omitted: true, label: item.label.slice(0, 200), files: item.files.length } });
        return 'NOTIFIED';
      } catch (e) {
        return retryable(e) ? 'RETRY' : 'GIVE_UP';
      }
    };
    try {
      await attempt(true);
      return 'OK';
    } catch (e) {
      if (retryable(e)) return 'RETRY';
      // Dosyalar çok büyükse kayıt en azından dosyasız iletilir; fotoğraflar telefonda kalır.
      // (mobil-10: sunucunun dosya kaynaklı diğer retleri de aynı yoldan gider: çok fazla / çok büyük / geçersiz dosya.)
      if (e instanceof ApiError && (e.status === 413 || FILE_REJECTIONS.has(e.code))) {
        try {
          await attempt(false);
          return 'OK_NO_FILES';
        } catch (e2) {
          return retryable(e2) ? 'RETRY' : notifyOnly();
        }
      }
      return notifyOnly();
    }
  }
}
