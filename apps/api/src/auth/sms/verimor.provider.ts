import { Inject, Injectable, Logger } from '@nestjs/common';
import { toGsm } from '@artlift/shared';
import { ENV, type Env } from '../../config/env.js';
import { SmsSendError, type SmsProvider } from './sms.provider.js';

const ENDPOINT = 'https://sms.verimor.com.tr/v2/send.json';

/** Türkçe harfleri GSM alfabesine çevirir; SMS sayacı (packages/shared `smsLength`) da aynı fonksiyonu kullanır. */
export { toGsm };

/** Latin dışı harf (ör. Arapça) varsa Unicode gönderilir. */
const needsUnicode = (text: string) => /[^\u0000-ÿ€]/.test(text);

/**
 * Verimor SMS (https://sms.verimor.com.tr). Numara E.164 (+90...) gelir, Verimor 90... ister.
 * Gönderim hatası loga yazılır ve çağırana hata olarak döner.
 */
@Injectable()
export class VerimorSmsProvider implements SmsProvider {
  readonly name = 'verimor' as const;
  private readonly logger = new Logger('SMS');

  constructor(@Inject(ENV) private readonly env: Env) {}

  async send(phone: string, text: string) {
    const unicode = needsUnicode(toGsm(text));
    const body = {
      username: this.env.VERIMOR_USERNAME,
      password: this.env.VERIMOR_PASSWORD,
      source_addr: this.env.VERIMOR_SOURCE_ADDR,
      datacoding: unicode ? '2' : '0',
      // Bilgilendirme mesajı (ticari ileti değil; İYS gerekmez). Alan adı Verimor dokümanından teyit edilecek.
      is_commercial: false,
      messages: [{ msg: unicode ? text : toGsm(text), dest: phone.replace(/^\+/, '') }],
    };
    const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 200);
      this.logger.error(`Verimor ${res.status}: ${detail}`);
      throw new SmsSendError(res.status, detail.replace(/\s+/g, ' ').trim());
    }
    // Verimor kabul ettiğinde kampanya numarası döner; teslim sorunlarında Verimor raporunda bu numarayla aranır.
    const campaign = (await res.text()).trim().slice(0, 40);
    this.logger.log(`Verimor kabul etti: kampanya ${campaign}, alıcı ***${phone.slice(-2)}`);
    return { id: campaign };
  }

  /** Kalan bakiye (Verimor bakiye sorgusu); okunamazsa null. */
  async balance(): Promise<string | null> {
    try {
      const q = new URLSearchParams({ username: this.env.VERIMOR_USERNAME ?? '', password: this.env.VERIMOR_PASSWORD ?? '' });
      const res = await fetch(`https://sms.verimor.com.tr/v2/balance?${q}`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) return null;
      const v = (await res.text()).trim();
      return /^-?\d+(\.\d+)?$/.test(v) ? v : null;
    } catch {
      return null;
    }
  }
}
