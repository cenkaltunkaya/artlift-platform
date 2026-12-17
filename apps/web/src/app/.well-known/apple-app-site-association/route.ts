import { APP_LINK_PATHS, appLinkConfig, JSON_HEADERS } from '@/lib/app-links';

/** iOS evrensel bağlantılar (uzantısız dosya, application/json, yönlendirmesiz). */
export function GET() {
  const { appId } = appLinkConfig();
  const body = {
    applinks: {
      details: [{ appIDs: [appId], components: APP_LINK_PATHS.map((p) => ({ '/': p })) }],
    },
    webcredentials: { apps: [appId] },
  };
  return new Response(JSON.stringify(body), { headers: JSON_HEADERS });
}
