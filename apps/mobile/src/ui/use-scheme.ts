import { useCallback, useEffect, useState } from 'react';
import { Appearance } from 'react-native';
import { kv, KV } from '../lib/kv';
import { appearanceFor, parseScheme, storedScheme, type SchemeChoice } from './scheme';

function apply(choice: SchemeChoice) {
  try {
    Appearance.setColorScheme?.(appearanceFor(choice));
  } catch {
    /* desteklenmeyen ortamda (ör. web ön izleme) telefonun teması kalır */
  }
}

/** Açılışta saklı tema seçimini uygular (kök düzende bir kez çağrılır). */
export function applySavedScheme() {
  void kv
    .get(KV.colorScheme)
    .then((raw) => {
      const choice = parseScheme(raw);
      if (choice !== 'system') apply(choice);
    })
    .catch(() => undefined);
}

/** "Ben" ekranındaki tema seçimi. */
export function useSchemeChoice(): [SchemeChoice, (c: SchemeChoice) => void] {
  const [choice, setChoice] = useState<SchemeChoice>('system');
  useEffect(() => {
    void kv.get(KV.colorScheme).then((raw) => setChoice(parseScheme(raw)));
  }, []);
  const set = useCallback((c: SchemeChoice) => {
    setChoice(c);
    apply(c);
    void kv.set(KV.colorScheme, storedScheme(c));
  }, []);
  return [choice, set];
}
