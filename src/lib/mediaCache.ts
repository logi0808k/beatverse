import type { LocalMediaAsset } from './localMedia';

const DB_NAME = 'beatverse_media_cache_v1';
const STORE_NAME = 'media';

interface StoredMediaEntry {
  key: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  hasVideo: boolean;
  durationSec: number;
  updatedAt: number;
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists an uploaded local audio/MP4 Blob in IndexedDB under chart/song keys
 * so Studio drafts & local playback survive reloads seamlessly.
 */
export async function saveCachedMedia(
  keys: Array<string | null | undefined>,
  blob: Blob,
  meta: { fileName: string; mimeType: string; hasVideo: boolean; durationSec: number }
): Promise<void> {
  const cleanKeys = Array.from(
    new Set(keys.map((k) => String(k || '').trim()).filter(Boolean))
  );
  if (cleanKeys.length === 0 || !blob || blob.size === 0) return;

  const db = await openMediaDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const now = Date.now();
      for (const key of cleanKeys) {
        const entry: StoredMediaEntry = {
          key,
          blob,
          fileName: meta.fileName,
          mimeType: meta.mimeType || blob.type || '',
          hasVideo: Boolean(meta.hasVideo),
          durationSec: Number(meta.durationSec) || 0,
          updatedAt: now,
        };
        store.put(entry);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Loads a previously cached local audio/MP4 Blob from IndexedDB and wraps it
 * in a fresh object URL `LocalMediaAsset` (caller should revoke if desired on dispose).
 */
export async function loadCachedMedia(
  keys: Array<string | null | undefined>
): Promise<LocalMediaAsset | null> {
  const cleanKeys = Array.from(
    new Set(keys.map((k) => String(k || '').trim()).filter(Boolean))
  );
  if (cleanKeys.length === 0) return null;

  const db = await openMediaDb();
  if (!db) return null;

  for (const key of cleanKeys) {
    const entry = await new Promise<StoredMediaEntry | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => resolve((req.result as StoredMediaEntry | undefined) ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (entry?.blob && entry.blob.size > 0) {
      const objectUrl = URL.createObjectURL(entry.blob);
      return {
        objectUrl,
        file: entry.blob,
        fileName: entry.fileName,
        mimeType: entry.mimeType || entry.blob.type || '',
        hasVideo: Boolean(entry.hasVideo),
        durationSec: entry.durationSec,
        isRemote: false,
      };
    }
  }
  return null;
}

export async function deleteCachedMedia(key: string): Promise<void> {
  const clean = String(key || '').trim();
  if (!clean) return;
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(clean);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
