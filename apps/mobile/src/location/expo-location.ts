import * as Location from 'expo-location';
import type { Coords } from './location';

/** Canlı konum (yalnız ön planda; izin yoksa ister, verilmezse null). */
export async function expoLiveLocation(timeoutMs: number): Promise<Coords | null> {
  try {
    let perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted' && perm.canAskAgain) perm = await Location.requestForegroundPermissionsAsync();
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
