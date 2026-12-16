/**
 * Müşteriye ve personele giden SMS metinleri. Firmanın varsayılan diline göre seçilir;
 * SMS kısa tutulur (Türkçe harfler gönderimde GSM karşılığına çevrilir).
 */
type P = Record<string, string>;
const T = {
  MAINTENANCE_UNSIGNED: {
    tr: (p: P) => `${p.company}: ${p.building} asansörünüzün bakımı ${p.date} tarihinde yapıldı. Yerinizde olmadığınız için imza alınamadı. Bakım formu: ${p.link}`,
    en: (p: P) => `${p.company}: maintenance of the elevator at ${p.building} was done on ${p.date}. We could not get a signature as you were away. Report: ${p.link}`,
  },
  FAULT_UNSIGNED: {
    tr: (p: P) => `${p.company}: ${p.building} asansörünüzdeki arıza (${p.number}) ${p.date} tarihinde giderildi. İmza alınamadı. Arıza formu: ${p.link}`,
    en: (p: P) => `${p.company}: the fault (${p.number}) on the elevator at ${p.building} was fixed on ${p.date}. No signature was obtained. Report: ${p.link}`,
  },
  FAULT_ON_THE_WAY: {
    tr: (p: P) => `${p.company}: ${p.building} asansörü için ekibimiz yola çıktı. Arıza no: ${p.number}`,
    en: (p: P) => `${p.company}: our team is on the way to the elevator at ${p.building}. Fault no: ${p.number}`,
  },
  FAULT_TRAPPED: {
    tr: (p: P) => `ACİL - İÇERİDE MAHSUR VAR: ${p.building} (${p.address}) ${p.elevator}. Arıza ${p.number}. Üstlenmek için: ${p.link}`,
    en: (p: P) => `URGENT - PERSON TRAPPED: ${p.building} (${p.address}) ${p.elevator}. Fault ${p.number}. Claim: ${p.link}`,
  },
  FAULT_ON_CALL: {
    tr: (p: P) => `Nöbet arızası: ${p.building} ${p.elevator}. Arıza ${p.number}. ${p.link}`,
    en: (p: P) => `On-call fault: ${p.building} ${p.elevator}. Fault ${p.number}. ${p.link}`,
  },
  FAULT_NO_ON_CALL: {
    tr: (p: P) => `Mesai dışı arıza, nöbetçi atanmamış: ${p.building} ${p.elevator}. Arıza ${p.number}. ${p.link}`,
    en: (p: P) => `After-hours fault, no one on call: ${p.building} ${p.elevator}. Fault ${p.number}. ${p.link}`,
  },
  PORTAL_APPROVED: {
    tr: (p: P) => `${p.company}: müşteri portalı kaydınız onaylandı. Telefon numaranız ve şifrenizle giriş yapabilirsiniz: ${p.link}`,
    en: (p: P) => `${p.company}: your customer portal registration was approved. Sign in with your phone number and password: ${p.link}`,
  },
  QUOTE_SENT: {
    tr: (p: P) => `${p.company}: ${p.building} için ${p.number} numaralı teklifimiz hazır. İncelemek ve onaylamak için: ${p.link}`,
    en: (p: P) => `${p.company}: our quote ${p.number} for ${p.building} is ready. Review and approve: ${p.link}`,
  },
  WORK_ORDER_CUSTOMER_WAIT: {
    tr: (p: P) => `${p.company}: ${p.building} ${p.number} işinde sizden beklenen işler: ${p.tasks}. Tamamlanınca bize haber verin. ${p.link}`,
    en: (p: P) => `${p.company}: for job ${p.number} at ${p.building} we are waiting for: ${p.tasks}. Please let us know when done. ${p.link}`,
  },
  WORK_ORDER_DELIVERED: {
    tr: (p: P) => `${p.company}: ${p.building} ${p.number} işi ${p.date} tarihinde teslim edildi. Teslim tutanağı: ${p.link}`,
    en: (p: P) => `${p.company}: job ${p.number} at ${p.building} was handed over on ${p.date}. Handover report: ${p.link}`,
  },
  WORK_ORDER_DELIVERED_UNSIGNED: {
    tr: (p: P) => `${p.company}: ${p.building} ${p.number} işi ${p.date} tarihinde teslim edildi, imza alınamadı. Tutanak: ${p.pdf} Portaldan "Teslim aldım" diyebilirsiniz: ${p.link}`,
    en: (p: P) => `${p.company}: job ${p.number} at ${p.building} was handed over on ${p.date}; no signature was obtained. Report: ${p.pdf} Confirm receipt in the portal: ${p.link}`,
  },
  INSPECTION_LABEL_DUE: {
    tr: (p: P) => `${p.company}: ${p.building} ${p.elevator} asansörünüzün periyodik kontrol etiketinin süresi ${p.date} tarihinde doluyor. Denetim randevusu için bizi arayın.`,
    en: (p: P) => `${p.company}: the periodic inspection label of the ${p.elevator} elevator at ${p.building} expires on ${p.date}. Please call us to schedule the inspection.`,
  },
  INSPECTION_APPOINTMENT: {
    tr: (p: P) => `${p.company}: ${p.building} ${p.elevator} asansörünüzün periyodik kontrolü ${p.date}${p.window ? ` ${p.window}` : ''} tarihinde yapılacak.${p.body ? ` Kuruluş: ${p.body}.` : ''}`,
    en: (p: P) => `${p.company}: the periodic inspection of the ${p.elevator} elevator at ${p.building} is scheduled for ${p.date}${p.window ? ` ${p.window}` : ''}.${p.body ? ` Inspection body: ${p.body}.` : ''}`,
  },
  /** Aşama 10: tahsilat makbuzu (carinin SMS ayarı açıksa) */
  PAYMENT_RECEIPT: {
    tr: (p: P) => `${p.company}: ${p.amount} tutarındaki ödemeniz alındı, teşekkür ederiz. Makbuz ${p.number}: ${p.link}`,
    en: (p: P) => `${p.company}: we received your payment of ${p.amount}, thank you. Receipt ${p.number}: ${p.link}`,
  },
  /** Aşama 10: ofisin elle gönderdiği ödeme hatırlatması (bakiye + portal ödeme bağlantısı) */
  PAYMENT_REMINDER: {
    tr: (p: P) => `${p.company}: ${p.customer} cari hesabınızda ${p.amount} ödenmemiş bakiye bulunmaktadır. Bakiye ve ödeme: ${p.link}`,
    en: (p: P) => `${p.company}: the account of ${p.customer} has an outstanding balance of ${p.amount}. Balance and payment: ${p.link}`,
  },
} as const;

export type SmsKind = keyof typeof T;

export function fieldSms(kind: SmsKind, locale: string, params: P): string {
  const set = T[kind] as Record<string, (p: P) => string>;
  return (set[locale] ?? set.tr!)(params);
}
