import { searchKey, searchWords } from '@artlift/shared';
import { Prisma } from '../generated/prisma/client.js';
import type { Tx } from '../db/prisma.service.js';

/** `searchKey` ile aynı harf sadeleştirmesi, veritabanı tarafında: "KAPI", "Kapı" ve "kapi" aynı sayılır. */
const FROM = 'ÇĞİIÖŞÜÂÎÛçğıöşüâîû';
const TO = 'cgiiosuaiucgiosuaiu';
const foldSql = (text: Prisma.Sql) => Prisma.sql`lower(translate(${text}, ${FROM}, ${TO}))`;

/** Bir türde en çok bu kadar aday okunur (en yeniler); kapsam süzgeci ve sıralama bunların üstünde çalışır. */
const CANDIDATES = 500;

/**
 * Hazır arama sütunu olmayan tablolarda metin araması: bütün kelimeler `hay` içinde geçen satırların kimlikleri.
 * Firma ayrımını satır güvenliği (RLS) uygular; kişi kapsamı ve silinmiş/arşiv süzgeci çağıranın `where`ündedir.
 * Kelime yoksa (yalnız tür adı yazıldıysa) en yeni kayıtlar döner.
 */
export async function matchIds(tx: Tx, q: string, from: Prisma.Sql, hay: Prisma.Sql): Promise<string[]> {
  const words = searchWords(q);
  const where = words.length ? Prisma.join(words.map((w) => Prisma.sql`strpos(h.hay, ${w}) > 0`), ' AND ') : Prisma.sql`TRUE`;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT h.id FROM (SELECT t.id, ${foldSql(hay)} AS hay FROM ${from}) h
    WHERE ${where} ORDER BY h.id DESC LIMIT ${CANDIDATES}`;
  return rows.map((r) => r.id);
}

/** Adı eşleşen kayıt, yalnız notunda ya da bağlı kaydında geçenden önce gelir; aynı derecedekiler geldiği sırada kalır. */
export function titleFirst<T>(rows: T[], q: string, title: (r: T) => string, take: number): T[] {
  const words = searchWords(q);
  const score = (r: T) => {
    const k = searchKey(title(r));
    return words.every((w) => k.includes(w)) ? 0 : 1;
  };
  return rows
    .map((r, i) => ({ r, i, s: score(r) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .slice(0, take)
    .map((x) => x.r);
}
