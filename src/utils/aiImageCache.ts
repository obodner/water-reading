const DB_NAME = 'water_reading_ai_cache';
const STORE_NAME = 'previews';
const DB_VERSION = 1;

interface CachedPreviewRecord {
    jobKey: string;
    items: Record<string, string>; // imageId -> data URL
}

const openCacheDb = (): Promise<IDBDatabase> => {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB unavailable'));
            return;
        }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'jobKey' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
};

/**
 * Persists compressed image previews for an active AI scan job in IndexedDB.
 */
export const saveCachedPreviews = async (
    jobKey: string,
    items: Array<{ id: string; base64Data: string; mimeType: string }>
): Promise<void> => {
    try {
        const db = await openCacheDb();
        const map: Record<string, string> = {};
        items.forEach(item => {
            map[item.id] = `data:${item.mimeType};base64,${item.base64Data}`;
        });
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put({ jobKey, items: map } as CachedPreviewRecord);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch {
        // Non-fatal if IndexedDB is blocked
    }
};

/**
 * Loads persisted preview data URLs for a given jobKey.
 */
export const loadCachedPreviews = async (jobKey: string): Promise<Map<string, string>> => {
    const result = new Map<string, string>();
    try {
        const db = await openCacheDb();
        const record = await new Promise<CachedPreviewRecord | undefined>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(jobKey);
            req.onsuccess = () => resolve(req.result as CachedPreviewRecord | undefined);
            req.onerror = () => reject(req.error);
        });
        db.close();
        if (record?.items) {
            Object.entries(record.items).forEach(([id, url]) => result.set(id, url));
        }
    } catch {
        // Non-fatal
    }
    return result;
};

/**
 * Prunes cached previews so only the remaining imageIds stay stored, or deletes the record if empty.
 */
export const pruneCachedPreviews = async (
    jobKey: string,
    keepIds: Set<string>
): Promise<void> => {
    if (keepIds.size === 0) {
        await clearCachedPreviews(jobKey);
        return;
    }
    try {
        const db = await openCacheDb();
        const record = await new Promise<CachedPreviewRecord | undefined>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const req = tx.objectStore(STORE_NAME).get(jobKey);
            req.onsuccess = () => resolve(req.result as CachedPreviewRecord | undefined);
            req.onerror = () => reject(req.error);
        });
        if (record?.items) {
            const filtered: Record<string, string> = {};
            Object.entries(record.items).forEach(([id, url]) => {
                if (keepIds.has(id)) filtered[id] = url;
            });
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(STORE_NAME, 'readwrite');
                tx.objectStore(STORE_NAME).put({ jobKey, items: filtered } as CachedPreviewRecord);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
            });
        }
        db.close();
    } catch {
        // Non-fatal
    }
};

/**
 * Removes all cached previews for a completed or cancelled AI scan job.
 */
export const clearCachedPreviews = async (jobKey: string): Promise<void> => {
    try {
        const db = await openCacheDb();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(jobKey);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
        });
        db.close();
    } catch {
        // Non-fatal
    }
};
