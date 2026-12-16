import { Injectable, Logger } from '@nestjs/common';

export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

export interface SmsProvider {
  /** Sağlayıcı adı (ayarlardaki deneme ekranında gösterilir). */
  readonly name: 'console' | 'verimor';
  /** Sağlayıcının mesaj/kampanya kimliği döner (teslim raporu için). */
  send(phone: string, text: string): Promise<{ id?: string } | void>;
  /** Kalan bakiye (okunabiliyorsa). */
  balance?(): Promise<string | null>;
}

/** Sağlayıcı isteği reddettiğinde: durum kodu ve sağlayıcının kısa açıklaması (ör. INVALID_SOURCE_ADDRESS). */
export class SmsSendError extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(`SMS gönderilemedi (${status})`);
  }
}

/**
 * Geliştirme/test sağlayıcısı: SMS göndermez, loga yazar ve son mesajları tutar.
 * Canlıda Türk bir SMS sağlayıcısı (Netgsm, İleti Merkezi vb.) aynı arayüzle bağlanacak.
 */
@Injectable()
export class ConsoleSmsProvider implements SmsProvider {
  readonly name = 'console' as const;
  private readonly logger = new Logger('SMS');
  readonly outbox: { phone: string; text: string; at: Date }[] = [];
  /** Testte hata benzetimi: 'transient' (bağlantı/sağlayıcı meşgul) veya 'permanent' (numara hatalı). */
  readonly failNext: ('transient' | 'permanent')[] = [];
  private seq = 0;

  async send(phone: string, text: string) {
    const fail = this.failNext.shift();
    if (fail === 'permanent') throw new SmsSendError(400, 'INVALID_DESTINATION');
    if (fail === 'transient') throw new SmsSendError(503, 'SERVICE_UNAVAILABLE');
    this.outbox.push({ phone, text, at: new Date() });
    if (this.outbox.length > 100) this.outbox.shift();
    this.logger.log(`[SAHTE SMS] ${phone}: ${text}`);
    return { id: `console-${++this.seq}` };
  }
}
