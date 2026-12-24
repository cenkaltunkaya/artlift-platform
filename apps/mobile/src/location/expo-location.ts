import * as Location from 'expo-location';
import { notePermission } from '../lib/permission';
import type { Coords, LocationWatcher } from './location';

/** Canlı konum (yalnız ön planda; izin yoksa ister, verilmezse null). */
export async function expoLiveLocation(timeoutMs: number): Promise<Coords | null> {
  try {
    let perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted' && perm.canAskAgain) perm = await Location.requestForegroundPermissionsAsync();
    // mobil-11: izin durumu hatırlanır; "konum alınamadı" yazısının yanında "Ayarları aç" gösterilir.
    notePermission('location', perm.status !== 'granted');
    if (perm.status !== 'granted') return null;
    const p = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((r) => setTimeout(() => r(null), timeoutMs)),
    ]);
    if (!p) return null;
    return { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy };
  } catch {
    return null;
  }
}

/** Sürekli konum (ön planda, yüksek doğruluk, ~1 sn). İzin verilmezse "denied". */
export const expoWatchLocation: LocationWatcher = async (onFix, onError) => {
  try {
    let perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted' && perm.canAskAgain) perm = await Location.requestForegroundPermissionsAsync();
    notePermission('location', perm.status !== 'granted');
    if (perm.status !== 'granted') {
      onError('denied');
      return () => undefined;
    }
    const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 }, (p) =>
      onFix({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
    );
    return () => sub.remove();
  } catch {
    onError('unavailable');
    return () => undefined;
  }
};

/** Web önizlemesi (Expo web): tarayıcının konumu. */
export const browserWatchLocation: LocationWatcher = async (onFix, onError) => {
  if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
    onError('unavailable');
    return () => undefined;
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy }),
    (e) => onError(e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable'),
    { enableHighAccuracy: true, maximumAge: 0, timeout: 60_000 },
  );
  return () => navigator.geolocation.clearWatch(id);
};
