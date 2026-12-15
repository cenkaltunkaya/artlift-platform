import { Injectable, Logger } from '@nestjs/common';

export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

export interface SmsProvider {
  /** Sağlayıcı adı (ayarlardaki deneme ekranında gösterilir). */
  readonly name: 'console' | 'verimor';
  send(phone: string, text: string): Promise<void>;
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

  async send(phone: string, text: string) {
    this.outbox.push({ phone, text, at: new Date() });
    if (this.outbox.length > 100) this.outbox.shift();
    this.logger.log(`[SAHTE SMS] ${phone}: ${text}`);
  }
}
