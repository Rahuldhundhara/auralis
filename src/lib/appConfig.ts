import { doc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { db } from './firebase';

export interface AppSettingsDoc {
  minVersion?: string;
  forceUpdateMessage?: string;
  maintenanceMode?: boolean;
}

export function listenAppSettings(callback: (settings: AppSettingsDoc | null) => void): Unsubscribe {
  if (!db) {
    callback(null);
    return () => undefined;
  }
  return onSnapshot(doc(db, 'appConfig', 'appSettings'), (snapshot) => {
    callback(snapshot.exists() ? (snapshot.data() as AppSettingsDoc) : null);
  });
}

export function versionLessThan(current: string, minimum: string): boolean {
  const parse = (value: string) => value.split(/[.\-]/).map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(current);
  const b = parse(minimum);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const left = a[index] || 0;
    const right = b[index] || 0;
    if (left < right) return true;
    if (left > right) return false;
  }
  return false;
}
