import { collection, doc, getDocs, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import type { Track } from '@shared/types';
import { db } from './firebase';

export interface HomeSectionDoc {
  id: string;
  title: string;
  type: 'trending' | 'new' | 'mood' | string;
  songIds: string[];
  order: number;
  isActive: boolean;
}

export interface BannerDoc {
  id: string;
  imageUrl: string;
  title: string;
  actionSongId?: string;
  isActive: boolean;
}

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

export async function fetchBanners(): Promise<BannerDoc[]> {
  if (!db) return [];
  const snapshot = await getDocs(collection(db, 'appConfig'));
  return snapshot.docs
    .map((item) => ({ id: item.id, ...(item.data() as Partial<BannerDoc>) }))
    .filter((item) => Boolean(item.imageUrl && item.isActive)) as BannerDoc[];
}

export async function fetchHomeSections(): Promise<HomeSectionDoc[]> {
  if (!db) return [];
  const snapshot = await getDocs(collection(db, 'appConfig'));
  return snapshot.docs
    .map((item) => ({ id: item.id, ...(item.data() as Partial<HomeSectionDoc>) }))
    .filter((item) => Array.isArray(item.songIds) && item.isActive)
    .sort((a, b) => (a.order || 0) - (b.order || 0)) as HomeSectionDoc[];
}

export async function resolveSongIds(ids: string[]): Promise<Track[]> {
  const clean = ids.filter(Boolean).slice(0, 20);
  const resolved = await Promise.all(
    clean.map(async (id) => {
      try {
        const page = await window.auralis.yt.next({ videoId: id });
        return page?.tracks?.find((track) => track.id === id) || page?.tracks?.[0];
      } catch {
        return undefined;
      }
    }),
  );
  return resolved.filter((track): track is Track => Boolean(track));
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
