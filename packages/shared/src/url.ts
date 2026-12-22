/** Paylaşılan paket yalnız ES kütüphanesiyle derlenir (DOM/Node tipleri yok); URL çalışma anında her ortamda vardır. */
export interface ParsedUrl {
  protocol: string;
  username: string;
  password: string;
  hostname: string;
  port: string;
  origin: string;
  pathname: string;
  search: string;
  hash: string;
}
type UrlCtor = new (input: string, base?: string) => ParsedUrl;
/** Geçersiz adreste hata fırlatır (yerleşik URL gibi). */
export const parseUrl = (input: string, base?: string): ParsedUrl => new (globalThis as unknown as { URL: UrlCtor }).URL(input, base);
