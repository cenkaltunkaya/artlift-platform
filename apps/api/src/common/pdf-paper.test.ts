import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CHECKLIST } from '@artlift/shared';
import { renderReceiptPdf, renderStatementPdf } from '../account/account.pdf.js';
import { renderFaultPdf } from '../faults/fault.pdf.js';
import { renderMaintenancePdf } from '../maintenance/maintenance.pdf.js';
import { renderQuotePdf } from '../quotes/quote.pdf.js';
import { renderReportPdf } from '../reports/report.pdf.js';
import { renderAssetPdf } from '../staff/asset.pdf.js';
import { renderMovementPdf } from '../stock/movement.pdf.js';
import { renderPurchaseOrderPdf } from '../stock/purchase-order.pdf.js';
import { renderWorkOrderPdf } from '../work-orders/work-order.pdf.js';
import { renderContractPdf } from '../contracts/contract.pdf.js';
import { companyLines, createPdf, FONT, FONT_BOLD, PAPER, pageFrame, pdfFontPaths, pdfPageSizes, splitWidths } from './pdf-paper.js';

/**
 * Evrak boyutu (Cenk 22.12.2026): her belge dikey; büyük belgeler A4, küçük fişler A5. Makbuz 23.12.2026'dan beri A4.
 * Her üretici örnek veriyle çalıştırılır; sayfa boyutu (MediaBox) ve yönü doğrulanır.
 * PDF_SAMPLE_DIR verilirse örnek PDF'ler oraya yazılır (görsel kontrol için).
 */

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const SAMPLE_DIR = process.env.PDF_SAMPLE_DIR;
const LOGO = SAMPLE_DIR && process.env.PDF_SAMPLE_LOGO && existsSync(process.env.PDF_SAMPLE_LOGO) ? readFileSync(process.env.PDF_SAMPLE_LOGO) : PNG;

const company = {
  name: 'Artlift Asansör Bakım ve Montaj Ltd. Şti.',
  phone: '0216 555 12 34',
  address: 'Atatürk Mah. Sanayi Cad. No: 12/3 Ataşehir / İstanbul',
  email: 'info@artlift.com.tr',
  taxOffice: 'Ataşehir',
  taxNumber: '1234567890',
  logo: LOGO,
  color: '#3E6CBD',
};
const at = new Date('2026-12-22T09:30:00Z');
const answers = Object.fromEntries(DEFAULT_CHECKLIST.flatMap((g) => g.items).map((i, n) => [i.id, n % 9 === 4 ? 'FAULT' : n % 7 === 3 ? 'NA' : 'OK'])) as Record<string, 'OK' | 'FAULT' | 'NA'>;

const samples: { name: string; paper: keyof typeof PAPER; render: () => Promise<Buffer> }[] = [
  {
    name: 'teklif',
    paper: 'A4',
    render: () =>
      renderQuotePdf({
        locale: 'tr',
        draft: false,
        company: { ...company, taxOffice: 'Ataşehir', taxNumber: '1234567890' },
        displayNumber: 'TKL-2026-0042',
        type: 'PARTS',
        date: at,
        validUntil: '2027-01-21',
        title: 'Kabin kapısı ve kumanda panosu yenileme',
        customer: { name: 'Güneş Sitesi Yönetimi', address: 'Bağdat Cad. No: 210 Kadıköy / İstanbul', taxNumber: '9876543210', taxOffice: 'Kadıköy' },
        building: { name: 'Güneş Sitesi A Blok', address: 'Bağdat Cad. No: 210 Kadıköy' },
        elevators: [{ code: 'ASN-0012', name: 'A Blok Sol', building: 'Güneş Sitesi A Blok' }],
        currency: 'TRY',
        lines: Array.from({ length: 6 }, (_, i) => ({
          name: ['Otomatik kabin kapısı', 'Kumanda panosu', 'Kapı kilidi', 'İşçilik', 'Fotosel perde', 'Acil aydınlatma'][i]!,
          description: i === 0 ? 'Paslanmaz, 80 cm, iki panel teleskopik' : null,
          quantity: i + 1,
          unit: i === 3 ? 'HOUR' : 'PIECE',
          unitPrice: '1250.00',
          lineDiscount: '0.00',
          vatRate: '20',
          amount: `${1250 * (i + 1)}.00`,
          elevator: null,
        })),
        totals: { subtotal: '26250.00', generalDiscount: '0.00', net: '26250.00', vatBreakdown: [{ rate: '20', base: '26250.00', vat: '5250.00' }], vat: '5250.00', totalWithVat: '31500.00', withholdingTenths: 0, withholding: '0.00', grandTotal: '31500.00' },
        note: 'Malzemeler sipariş tarihinden itibaren 10 iş gününde teslim edilir.',
        terms: 'Ödeme: %50 peşin, kalanı iş tesliminde.',
        en81Items: [],
        customerTasks: ['Kuyu dibine su girişinin engellenmesi'],
      }),
  },
  {
    name: 'bakim-formu',
    paper: 'A4',
    render: () =>
      renderMaintenancePdf({
        locale: 'tr',
        company,
        number: 'BKM-2026-0815',
        period: 'Aralık 2026',
        startedAt: at,
        completedAt: new Date(at.getTime() + 50 * 60_000),
        customer: 'Güneş Sitesi Yönetimi',
        building: 'Güneş Sitesi A Blok',
        address: 'Bağdat Cad. No: 210 Kadıköy / İstanbul',
        elevator: { name: 'A Blok Sol', code: 'ASN-0012', identityNo: '34-KDK-00912', type: 'Elektrikli' },
        technician: 'Mehmet Yılmaz',
        checklist: DEFAULT_CHECKLIST,
        answers,
        parts: [{ name: 'Kapı kontağı', quantity: 2, unit: 'PIECE' }],
        note: 'Kabin aydınlatmasındaki arızalı armatür değiştirildi.',
        signature: PNG,
        signerName: 'Ayşe Demir',
        signatureMissingReason: '',
      }),
  },
  {
    name: 'ariza-formu',
    paper: 'A4',
    render: () =>
      renderFaultPdf({
        locale: 'tr',
        company,
        number: 'ARZ-2026-0311',
        openedAt: at,
        arrivedAt: new Date(at.getTime() + 35 * 60_000),
        resolvedAt: new Date(at.getTime() + 90 * 60_000),
        customer: 'Güneş Sitesi Yönetimi',
        building: 'Güneş Sitesi A Blok',
        address: 'Bağdat Cad. No: 210 Kadıköy / İstanbul',
        elevator: { name: 'A Blok Sol', code: 'ASN-0012', identityNo: '34-KDK-00912', type: 'Elektrikli' },
        technician: 'Mehmet Yılmaz',
        description: 'Asansör 3. katta kapı açık kaldı, çağrıya cevap vermiyor.',
        checklist: DEFAULT_CHECKLIST,
        faultyItems: ['shaft-3', 'shaft-4'],
        runState: 'WORKING',
        cause: 'ORDINARY',
        parts: [{ name: 'Kapı kilidi', quantity: 1, unit: 'PIECE' }],
        note: 'Kilit değiştirildi, deneme sürüşü yapıldı.',
        signature: PNG,
        signerName: 'Ayşe Demir',
      }),
  },
  {
    name: 'teslim-tutanagi',
    paper: 'A4',
    render: () =>
      renderWorkOrderPdf({
        locale: 'tr',
        company,
        number: 'REV-2026-0007',
        type: 'REVISION',
        title: 'EN 81-20 revizyonu',
        customer: 'Güneş Sitesi Yönetimi',
        building: 'Güneş Sitesi A Blok',
        address: 'Bağdat Cad. No: 210 Kadıköy / İstanbul',
        elevators: [{ name: 'A Blok Sol', code: 'ASN-0012', identityNo: '34-KDK-00912', driveType: 'ELECTRIC' }],
        startedAt: at,
        completedAt: at,
        deliveredAt: at,
        warrantyUntil: '2028-12-22',
        steps: [
          { title: 'Kumanda panosu değişimi', source: 'TEMPLATE', status: 'DONE', reason: '' },
          { title: 'Kabin kapısı yok', source: 'EN81', status: 'DONE', reason: '' },
          { title: 'Kuyu aydınlatması yetersiz', source: 'EN81', status: 'NOT_NEEDED', reason: 'Yeni yapılmış' },
        ],
        customerTasks: [{ title: 'Kuyu dibine su girişinin engellenmesi', status: 'PENDING' }],
        inspection: null,
        deliveredBy: 'Mehmet Yılmaz',
        receiverName: 'Ayşe Demir',
        signature: PNG,
        signatureMissingReason: '',
      }),
  },
  {
    name: 'cari-ekstre',
    paper: 'A4',
    render: () =>
      renderStatementPdf({
        locale: 'tr',
        company,
        customer: { name: 'Güneş Sitesi Yönetimi', code: 'C-0012', taxNumber: '9876543210', taxOffice: 'Kadıköy', address: 'Bağdat Cad. No: 210 Kadıköy / İstanbul' },
        from: '2026-01-01',
        to: '2026-12-22',
        printedOn: '2026-12-22',
        currency: 'TRY',
        openingBalance: '0.00',
        closingBalance: '4500.00',
        totalDebit: '18000.00',
        totalCredit: '13500.00',
        rows: Array.from({ length: 12 }, (_, i) => ({
          date: `2026-${String(i + 1).padStart(2, '0')}-05`,
          number: `CH-2026-${String(i + 1).padStart(4, '0')}`,
          description: i % 2 ? 'Tahsilat (havale)' : 'Aylık bakım ücreti',
          debit: i % 2 ? null : '3000.00',
          credit: i % 2 ? '2250.00' : null,
          balance: '750.00',
          invoiceNo: i % 2 ? null : `ART2026${String(i + 1).padStart(9, '0')}`,
        })),
        bank: { bankName: 'Örnek Bankası', accountHolder: 'Artlift Asansör Ltd. Şti.', iban: 'TR00 0000 0000 0000 0000 0000 00' },
      }),
  },
  {
    name: 'tahsilat-makbuzu',
    paper: 'A4',
    render: () =>
      renderReceiptPdf({
        locale: 'tr',
        company,
        number: 'MKB-2026-0128',
        paidOn: '2026-12-22',
        customer: 'Güneş Sitesi Yönetimi',
        payerName: 'Ayşe Demir (Site yöneticisi)',
        amount: '12500.00',
        currency: 'TRY',
        method: 'CHEQUE',
        cheque: { bank: 'Örnek Bankası', chequeNo: '0045123', dueOn: '2027-02-15' },
        collectedBy: 'Mehmet Yılmaz',
        reversed: false,
      }),
  },
  {
    name: 'sevk-fisi',
    paper: 'A5',
    render: () =>
      renderMovementPdf({
        locale: 'tr',
        company,
        number: 'STK-2026-0456',
        type: 'TRANSFER',
        createdAt: at,
        createdBy: 'Depo Sorumlusu Ali Kaya',
        source: { name: 'Merkez Depo', person: null },
        target: { name: 'Araç 34 ABC 123', person: 'Mehmet Yılmaz' },
        reason: 'Haftalık araç stoğu',
        supplier: null,
        documentNo: null,
        ref: null,
        reversed: false,
        lines: Array.from({ length: 14 }, (_, i) => ({
          code: `MLZ-${String(i + 1).padStart(4, '0')}`,
          name: ['Kapı kontağı', 'Kabin aydınlatma armatürü LED 18W', 'Fotosel perde (tam boy, 2 m)', 'Kapı kilidi', 'Halat yağı 1 L'][i % 5]!,
          quantity: String(i + 1),
          unit: 'adet',
        })),
      }),
  },
  {
    name: 'zimmet-tutanagi',
    paper: 'A5',
    render: () =>
      renderAssetPdf({
        locale: 'tr',
        company,
        number: 'ZMT-2026-0019',
        asset: { code: 'DMB-0007', name: 'Bosch GSB 18V darbeli matkap', type: 'TOOL', serial: 'SN-58412-AX', plate: null },
        person: 'Mehmet Yılmaz',
        givenAt: at,
        givenBy: 'Ali Kaya',
        conditionOut: 'Sağlam, çantası ve iki bataryasıyla birlikte',
        outSigner: 'Mehmet Yılmaz',
        outSignedAt: at,
        outSignature: PNG,
        returned: { at, receivedBy: 'Ali Kaya', condition: 'GOOD', note: 'Bir batarya şarj tutmuyor.', signer: 'Mehmet Yılmaz', signature: PNG, signatureMissing: '' },
      }),
  },
  {
    name: 'satin-alma-siparisi',
    paper: 'A4',
    render: () =>
      renderPurchaseOrderPdf({
        locale: 'tr',
        company,
        number: 'SIP-2026-0033',
        createdAt: at,
        createdBy: 'Ali Kaya',
        supplier: 'Örnek Asansör Malzemeleri A.Ş.',
        depot: 'Merkez Depo',
        expectedDate: '2026-12-29',
        note: 'Faturayı e-posta ile gönderiniz.',
        closed: false,
        lines: Array.from({ length: 8 }, (_, i) => ({ code: `MLZ-${String(i + 1).padStart(4, '0')}`, name: 'Kapı kontağı', quantity: String(10 * (i + 1)), unit: 'adet' })),
      }),
  },
  {
    name: 'sozlesme',
    paper: 'A4',
    render: () =>
      renderContractPdf({
        locale: 'tr',
        status: 'ACTIVE',
        company: { ...company, taxOffice: 'Ataşehir', taxNumber: '1234567890' },
        number: 'SZL-2026-0007',
        date: at,
        startDate: '2027-01-01',
        endDate: '2027-12-31',
        terminatedOn: null,
        autoRenew: true,
        customer: { name: 'Güneş Sitesi Yönetimi', address: 'Bağdat Cad. No: 210 Kadıköy / İstanbul', taxOffice: 'Kadıköy', taxNumber: '9876543210', phone: '0216 555 00 11' },
        elevators: Array.from({ length: 3 }, (_, i) => ({ code: `ASN-001${i}`, identityNo: `34-KDK-0091${i}`, name: `A Blok ${i + 1}`, building: 'Güneş Sitesi A Blok', address: 'Bağdat Cad. No: 210 Kadıköy', monthlyPrice: '1800.00' })),
        currency: 'TRY',
        totals: { monthly: '5400.00', addVat: true, vatRate: '20', net: '5400.00', vat: '1080.00', withholdingTenths: 0, withholding: '0.00', payable: '6480.00' },
        paymentNote: 'Her ayın 5. gününe kadar havale ile ödenir.',
        terms: 'Taraflar bu sözleşmenin koşullarını kabul eder.',
      }),
  },
  {
    // Logo yüklenmemiş firma: firma adı antette tipografik olarak yazılır.
    name: 'logosuz-makbuz',
    paper: 'A4',
    render: () =>
      renderReceiptPdf({ locale: 'tr', company: { ...company, logo: null }, number: 'MKB-2026-0101', paidOn: '2026-12-22', customer: 'Güneş Sitesi Yönetimi', payerName: 'Ayşe Demir', amount: '12500.00', currency: 'TRY', method: 'CASH', cheque: null, collectedBy: 'Mehmet Yılmaz', reversed: false }),
  },
  {
    name: 'rapor',
    paper: 'A4',
    render: () =>
      renderReportPdf({
        company,
        title: 'Yönetim paneli özeti',
        lines: ['Dönem: Aralık 2026', 'Basım: 22.12.2026 12:30'],
        blocks: [
          { heading: 'Bakımlar' },
          { pairs: [['Planlanan', '120'], ['Tamamlanan', '112']] },
          { table: { columns: [{ label: 'Teknisyen', width: 3 }, { label: 'Bakım', width: 1, align: 'right' }, { label: 'Arıza', width: 1, align: 'right' }], rows: [['Mehmet Yılmaz', '45', '12'], ['Ali Kaya', '38', '9']] } },
          { note: 'Rakamlar dönem sonuna kadar değişebilir.' },
        ],
        footer: 'Artlift',
      }),
  },
];

// Uzun içerik: A5 fiş sayfa atlar, her sayfa yine A5 dikey kalır.
const longMovement = () =>
  renderMovementPdf({
    locale: 'en',
    company: { ...company, name: 'Artlift Asansör Bakım Onarım Montaj Revizyon İnşaat Sanayi ve Ticaret Limited Şirketi', logo: null },
    number: 'STK-2026-0457',
    type: 'OUT',
    createdAt: at,
    createdBy: 'Ali Kaya',
    source: { name: 'Merkez Depo', person: 'Ali Kaya' },
    target: null,
    reason: 'Uzun bir açıklama: bu çıkış birden çok şantiyeye dağıtılacak malzemeler için yapılmıştır ve fişte tam görünmelidir.',
    supplier: null,
    documentNo: 'İRS-000123456789',
    ref: null,
    reversed: true,
    lines: Array.from({ length: 45 }, (_, i) => ({ code: `MLZ-UZUN-KOD-${String(i + 1).padStart(6, '0')}`, name: 'Paslanmaz çelik teleskopik otomatik kabin kapısı mekanizması, sağ açılım, 900 mm', quantity: '1250.5', unit: 'metre' })),
  });

describe('Ortak antet (denetim 24.12.2026, marka-16)', () => {
  it('firma bilgisi en çok üç kısa satır: adres, iletişim, vergi', () => {
    const lines = companyLines({ ...company, address: 'Atatürk Mah.\nSanayi Cad. No: 12/3', website: 'artlift.com.tr' }, 'tr');
    expect(lines).toEqual(['Atatürk Mah. Sanayi Cad. No: 12/3', '0216 555 12 34  ·  info@artlift.com.tr  ·  artlift.com.tr', 'Vergi dairesi: Ataşehir  ·  Vergi no: 1234567890']);
    expect(companyLines({ ...company, taxOffice: '', taxNumber: '', address: '' }, 'en')).toEqual(['0216 555 12 34  ·  info@artlift.com.tr']);
    expect(companyLines(company, 'en')[2]).toBe('Tax office: Ataşehir  ·  Tax no: 1234567890');
  });
});

describe('Bakım formu tek sayfa (denetim 24.12.2026, marka-17)', () => {
  it('56 maddelik liste, parça ve notla birlikte imza kutuları ilk sayfada kalır', async () => {
    const buf = await samples.find((s) => s.name === 'bakim-formu')!.render();
    expect(pdfPageSizes(buf)).toHaveLength(1);
  });
});

describe('Evrak boyutu: her belge dikey, A4 ya da A5', () => {
  it('uzun sevk fişi: sayfa atlar, her sayfa A5 dikey', async () => {
    const buf = await longMovement();
    if (SAMPLE_DIR) writeFileSync(join(SAMPLE_DIR, 'uzun-cikis-fisi.pdf'), buf);
    const sizes = pdfPageSizes(buf);
    expect(sizes.length).toBeGreaterThan(1);
    for (const p of sizes) expect([p.width, p.height]).toEqual([PAPER.A5.width, PAPER.A5.height]);
  });

  it('kısa rapor tek sayfa: alt bilgi boş ikinci sayfa açmaz', async () => {
    const buf = await samples.find((s) => s.name === 'rapor')!.render();
    expect(pdfPageSizes(buf)).toHaveLength(1);
  });

  it('sütun genişlikleri sayfa genişliğini aşmaz', () => {
    for (const paper of ['A4', 'A5'] as const) {
      const f = pageFrame(paper);
      const w = splitWidths(f.width, [{ fixed: 20 }, { weight: 2.2 }, { weight: 5.3 }, { weight: 2 }]);
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(f.width, 6);
      expect(f.left + f.width).toBeCloseTo(PAPER[paper].width - PAPER[paper].margin, 6);
      expect(f.bottom).toBeLessThan(PAPER[paper].height - PAPER[paper].margin);
    }
  });

  if (SAMPLE_DIR) mkdirSync(SAMPLE_DIR, { recursive: true });
  for (const s of samples) {
    it(`${s.name}: ${s.paper} dikey`, async () => {
      const buf = await s.render();
      if (SAMPLE_DIR) writeFileSync(join(SAMPLE_DIR, `${s.name}.pdf`), buf);
      const sizes = pdfPageSizes(buf);
      expect(sizes.length).toBeGreaterThan(0);
      for (const p of sizes) {
        expect(p.width).toBeCloseTo(PAPER[s.paper].width, 1);
        expect(p.height).toBeCloseTo(PAPER[s.paper].height, 1);
        expect(p.height).toBeGreaterThan(p.width);
      }
    });
  }
});

describe('Belge yazı tipi (denetim 24.12.2026, marka-15): IBM Plex Sans, bulunamazsa yedeğe düşer', () => {
  const draw = async (fontDir?: string) => {
    const { doc, done } = createPdf('A4', { Title: 'Deneme', Author: 'Artlift' }, { fontDir });
    doc.font('regular').fontSize(11).text('Çekirge Şifa Hastanesi — ğüşıöç ĞÜŞİÖÇ ₺1.250,00', 40, 40);
    doc.font('bold').text('Genel toplam');
    doc.end();
    return done;
  };
  it('depodaki dosyalar yerinde, lisansıyla birlikte (Docker imajına apps/api/assets ile girer)', () => {
    expect(FONT).toMatch(/assets[\\/]fonts[\\/]IBMPlexSans-Regular\.woff$/);
    expect(FONT_BOLD).toMatch(/assets[\\/]fonts[\\/]IBMPlexSans-SemiBold\.woff$/);
    expect(existsSync(FONT)).toBe(true);
    expect(existsSync(FONT_BOLD)).toBe(true);
    expect(readFileSync(join(FONT, '..', 'OFL.txt'), 'utf8')).toContain('SIL Open Font License');
  });
  it('normal durumda belgeye Plex gömülür', async () => {
    const pdf = (await draw()).toString('latin1');
    expect(pdf).toContain('IBMPlexSans');
  });
  it('yazı tipi klasörü yoksa belge yine üretilir (DejaVu)', async () => {
    const missing = join(tmpdir(), 'artlift-yazi-tipi-yok');
    expect(pdfFontPaths(missing).regular).toMatch(/DejaVuSans\.ttf$/);
    expect(pdfFontPaths(missing).bold).toMatch(/DejaVuSans-Bold\.ttf$/);
    const pdf = await draw(missing);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('DejaVuSans');
    expect(pdf.toString('latin1')).not.toContain('IBMPlexSans');
  });
  it('dosya var ama bozuksa da belge üretimi çökmez (DejaVu)', async () => {
    const broken = mkdtempSync(join(tmpdir(), 'artlift-bozuk-yazi-tipi-'));
    writeFileSync(join(broken, 'IBMPlexSans-Regular.woff'), 'bozuk');
    writeFileSync(join(broken, 'IBMPlexSans-SemiBold.woff'), '');
    const pdf = await draw(broken);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain('DejaVuSans');
  });
});
