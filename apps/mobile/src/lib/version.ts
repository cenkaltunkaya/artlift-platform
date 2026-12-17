import { compareVersions, isOutdatedApp } from '@artlift/shared';

/** `GET /public/mobile/config` yanıtı (mimari M.7). */
export type MobileConfig = {
  minVersion: string;
  latestVersion: string;
  storeUrls: { ios: string | null; android: string | null };
  webUrl: string;
};

export type VersionState = { required: boolean; available: boolean; storeUrl: string; minVersion: string };

/**
 * Açılış denetimi: sürüm en düşük desteklenenden eskiyse güncelleme ekranı (yeni iş başlatılamaz; bekleyen kayıtlar yine
 * gönderilir), en yeniden eskiyse yalnız "yeni sürüm var" bilgisi.
 */
export function versionState(appVersion: string, cfg: MobileConfig, platform: 'ios' | 'android' | 'web'): VersionState {
  const storeUrl = platform === 'ios' ? cfg.storeUrls.ios : (cfg.storeUrls.android ?? cfg.storeUrls.ios);
  return {
    required: isOutdatedApp(appVersion, cfg.minVersion),
    available: !!cfg.latestVersion && compareVersions(appVersion, cfg.latestVersion) < 0,
    storeUrl: storeUrl ?? '',
    minVersion: cfg.minVersion,
  };
}
