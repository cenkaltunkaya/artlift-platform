import type { ReactNode } from 'react';
import { HeaderIcon } from './misc';

/**
 * Kayıt (detay) sayfasının ortak başlığı (denetim 24.12.2026, marka-07): geri bağlantısı, renkli simge, tek boy başlık ve
 * yanında durum etiketleri, altında bilgi satırları (`children`), sağda işlemler. Yeni kayıt sayfaları başlığı elle yazmaz.
 *
 * `below`: başlığın altında simge hizasından başlayan tam genişlik satır (ör. cari yetkilisi ve Ara / WhatsApp).
 */
export function RecordHeader({
  back,
  icon,
  tone,
  title,
  actions,
  below,
  menu,
  children,
}: {
  back: ReactNode;
  icon: ReactNode;
  tone?: 'brand' | 'danger';
  title: ReactNode;
  actions?: ReactNode;
  below?: ReactNode;
  /** Telefonda başlığın sağ üstünde duran "⋯" düğmesi (az kullanılan işlemler). Görünürlüğünü çağıran belirler. */
  menu?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div>
      {back}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className={menu ? 'min-w-0 max-lg:w-full' : 'min-w-0'}>
          <div className={menu ? 'flex items-start gap-2' : 'contents'}>
          <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <HeaderIcon tone={tone}>{icon}</HeaderIcon>
            <div className="min-w-0">
              <h1 className="flex flex-wrap items-center gap-2 title-record">{title}</h1>
              {children}
            </div>
          </div>
          {menu}
          </div>
          {below}
        </div>
        {actions}
      </div>
    </div>
  );
}
