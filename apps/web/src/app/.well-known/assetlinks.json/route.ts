import { appLinkConfig, JSON_HEADERS } from '@/lib/app-links';

/** Android uygulama bağlantıları (Digital Asset Links). */
export function GET() {
  const { bundleId, fingerprints } = appLinkConfig();
  const body = [
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: { namespace: 'android_app', package_name: bundleId, sha256_cert_fingerprints: fingerprints },
    },
  ];
  return new Response(JSON.stringify(body), { headers: JSON_HEADERS });
}
