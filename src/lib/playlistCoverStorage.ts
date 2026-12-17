import type { PlaylistCoverFields } from '@shared/types';
import { collection, getDocs } from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref,
  uploadBytesResumable,
  type UploadTaskSnapshot,
} from 'firebase/storage';
import { db, storage } from './firebase';

export const MAX_PLAYLIST_COVER_BYTES = 12 * 1024 * 1024;

const IMAGE_TYPES: Record<string, { ext: string; mime: string }> = {
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
  'image/gif': { ext: 'gif', mime: 'image/gif' },
  'image/avif': { ext: 'avif', mime: 'image/avif' },
};

const EXT_TYPES: Record<string, { ext: string; mime: string }> = {
  jpg: { ext: 'jpg', mime: 'image/jpeg' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
  gif: { ext: 'gif', mime: 'image/gif' },
  avif: { ext: 'avif', mime: 'image/avif' },
};

function imageTypeFor(file: File): { ext: string; mime: string } | undefined {
  const byMime = IMAGE_TYPES[String(file.type || '').toLowerCase()];
  if (byMime) return byMime;
  if (!file.type) {
    const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
    return EXT_TYPES[ext];
  }
  return undefined;
}

/** Returns a user-facing validation error, or undefined when the file is accepted. */
export function validatePlaylistCoverFile(file: File): string | undefined {
  if (!file || !(file instanceof File)) return 'Choose an image file first.';
  if (!imageTypeFor(file)) {
    return 'Choose a JPG, PNG, WebP, GIF or AVIF image.';
  }
  if (!file.size) return 'That image is empty. Choose another file.';
  if (file.size > MAX_PLAYLIST_COVER_BYTES) {
    return 'That image is too large. Choose an image under 12 MB.';
  }
  return undefined;
}

function fallbackHash(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let index = 0; index < bytes.length; index++) {
    h1 ^= bytes[index];
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ bytes[index], 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}${bytes.length.toString(16)}`;
}

async function contentHash(buffer: ArrayBuffer): Promise<string> {
  try {
    if (globalThis.crypto?.subtle) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fall back to a deterministic content hash if WebCrypto is unavailable.
  }
  return fallbackHash(buffer);
}

function friendlyStorageError(error: unknown): string {
  const code = String((error as { code?: string })?.code || '');
  const message = String((error as { message?: string })?.message || '');
  if (code === 'storage/unauthorized' || code === 'storage/unauthenticated') {
    return 'Firebase Storage rejected the cover upload. Check your sign-in and Storage security rules, then try again.';
  }
  if (code === 'storage/canceled') return 'The cover upload was cancelled.';
  if (code === 'storage/retry-limit-exceeded') {
    return 'The cover upload timed out. Check your connection and try again.';
  }
  if (code === 'storage/quota-exceeded') return 'Firebase Storage quota is full. Try again later.';
  if (message) return message;
  return 'Could not upload the playlist cover. Please try again.';
}

/**
 * Content-addressed upload: identical image bytes always map to the same
 * Storage object, so the same image picked twice or shared by two playlists is
 * reused instead of duplicating the file.
 */
export async function uploadPlaylistCover(
  uid: string,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<PlaylistCoverFields> {
  if (!uid) throw new Error('Sign in before uploading a playlist cover.');
  if (!db || !storage) throw new Error('Firebase Storage is not configured.');
  const validation = validatePlaylistCoverFile(file);
  if (validation) throw new Error(validation);
  const info = imageTypeFor(file);
  if (!info) throw new Error('Choose a JPG, PNG, WebP, GIF or AVIF image.');

  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch {
    throw new Error('Could not read that image from your device. Choose it again.');
  }
  const hash = await contentHash(buffer);
  const path = `users/${uid}/playlist-covers/${hash}.${info.ext}`;
  const objectRef = ref(storage, path);
  onProgress?.(4);

  // Reuse an existing content object if it is already in Storage.
  let existingUrl = '';
  try {
    existingUrl = await getDownloadURL(objectRef);
  } catch {
    // Not uploaded yet (or rules/storage unavailable); attempt the upload.
  }
  if (existingUrl) {
    onProgress?.(100);
    return {
      customCover: existingUrl,
      customCoverPath: path,
      customCoverHash: hash,
      customCoverType: info.mime,
      customCoverUpdatedAt: Date.now(),
    };
  }

  let snapshot: UploadTaskSnapshot;
  try {
    const task = uploadBytesResumable(objectRef, buffer, {
      contentType: info.mime,
      cacheControl: 'public,max-age=31536000,immutable',
      customMetadata: { ownerUid: uid, sha256: hash },
    });
    snapshot = await new Promise<UploadTaskSnapshot>((resolve, reject) => {
      task.on(
        'state_changed',
        (state) => {
          if (!state.totalBytes) return;
          const percent = Math.round((state.bytesTransferred / state.totalBytes) * 100);
          onProgress?.(Math.max(5, Math.min(99, percent)));
        },
        (error) => reject(error),
        () => resolve(task.snapshot),
      );
    });
  } catch (error) {
    throw new Error(friendlyStorageError(error));
  }

  let url = '';
  try {
    url = await getDownloadURL(snapshot.ref);
  } catch (error) {
    throw new Error(
      friendlyStorageError(error) || 'Could not read the uploaded cover URL. Please try again.',
    );
  }
  onProgress?.(100);
  return {
    customCover: url,
    customCoverPath: path,
    customCoverHash: hash,
    customCoverType: info.mime,
    customCoverUpdatedAt: Date.now(),
  };
}

/**
 * Deletes a superseded cover object only after checking that no playlist
 * metadata document for this account still points at the same Storage path.
 * If the reference check fails we keep the object rather than risk deleting a
 * cover that is still in use.
 */
export async function cleanupUnusedPlaylistCover(uid: string, path: string | undefined): Promise<void> {
  if (!uid || !path || !db || !storage) return;
  let snapshot;
  try {
    snapshot = await getDocs(collection(db, 'users', uid, 'playlists'));
  } catch {
    return;
  }
  // A cache-only query may not know about another device's newer playlist that
  // reuses the same content-addressed image. Only delete after confirming with
  // the server that no metadata document references this object.
  if (snapshot.metadata?.fromCache) return;
  if (snapshot.docs.some((item) => item.data()?.customCoverPath === path)) return;
  try {
    await deleteObject(ref(storage, path));
  } catch (error) {
    const code = String((error as { code?: string })?.code || '');
    if (code !== 'storage/object-not-found') {
      console.warn('[playlist-cover] could not delete unused cover object:', error);
    }
  }
}
