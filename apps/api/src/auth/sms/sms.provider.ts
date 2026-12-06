import { Injectable, Logger } from '@nestjs/common';

export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

export interface SmsProvider {
  send(phone: string, text: string): Promise<void>;
}

/**
 * Geliştirme/test sağlayıcısı: SMS göndermez, loga yazar ve son mesajları tutar.
 * Canlıda Türk bir SMS sağlayıcısı (Netgsm, İleti Merkezi vb.) aynı arayüzle bağlanacak.
 */
@Injectable()
export class ConsoleSmsProvider implements SmsProvider {
  private readonly logger = new Logger('SMS');
  readonly outbox: { phone: string; text: string; at: Date }[] = [];

  async send(phone: string, text: string) {
    this.outbox.push({ phone, text, at: new Date() });
    if (this.outbox.length > 100) this.outbox.shift();
    this.logger.log(`[SAHTE SMS] ${phone}: ${text}`);
  }
}
