import * as WebBrowser from 'expo-web-browser';
import { WEB_URL } from '../config';

/** "Web'de aç": uzun işler (teklif, stok, rapor, ayar…) tarayıcıda açılır (Karar 4). */
export function openWeb(path: string) {
  const url = /^https?:\/\//.test(path) ? path : `${WEB_URL}${path.startsWith('/') ? path : `/${path}`}`;
  return WebBrowser.openBrowserAsync(url);
}
