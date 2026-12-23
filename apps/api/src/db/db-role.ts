/**
 * Güvenlik incelemesi madde 12 (23.12.2026): uygulama çalışırken veritabanına yalnız RLS'e tabi, süper kullanıcı
 * olmayan rolle (artlift_app) bağlanır. Süper kullanıcı, BYPASSRLS yetkili ya da tablo sahibi (veya sahibin üyesi)
 * bir rol firmalar arası satır kilidini (RLS) aşar; böyle bir bağlantıyla üretimde API hiç açılmaz (yayın betiği
 * sağlık kontrolünde bunu görür ve önceki sürüme döner). Geliştirmede yalnız uyarı yazılır.
 */
export interface DbRoleInfo {
  role: string;
  superuser: boolean;
  bypassRls: boolean;
  /** public şemasındaki bir tablonun sahibi ya da sahip rolünün üyesi (sahip RLS'e tabi değildir). */
  ownsTables: boolean;
}

type Query = <T>(sql: TemplateStringsArray) => Promise<T>;

export async function inspectDbRole(query: Query): Promise<DbRoleInfo> {
  const rows = await query<{ role: string; superuser: boolean; bypass_rls: boolean; owns_tables: boolean }[]>`
    SELECT r.rolname AS role, r.rolsuper AS superuser, r.rolbypassrls AS bypass_rls,
           EXISTS (
             SELECT 1 FROM pg_class c
             WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
               AND pg_has_role(current_user, c.relowner, 'USAGE')
           ) AS owns_tables
    FROM pg_roles r WHERE r.rolname = current_user`;
  const r = rows[0]!;
  return { role: r.role, superuser: r.superuser, bypassRls: r.bypass_rls, ownsTables: r.owns_tables };
}

/** Bağlantı rolünün sorunları (boşsa güvenli). */
export function dbRoleProblems(info: DbRoleInfo): string[] {
  const out: string[] = [];
  if (info.superuser) out.push('süper kullanıcı');
  if (info.bypassRls) out.push('BYPASSRLS yetkili');
  if (info.ownsTables) out.push('tablo sahibi');
  return out;
}
