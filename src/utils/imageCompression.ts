export interface CompressedMeterImage {
    id: string;
    fileName: string;
    base64Data: string;
    mimeType: string;
    previewUrl: string;
    originalSize: number;
    compressedSize: number;
}

export interface CompressionOptions {
    maxDimension?: number;
    quality?: number;
}

const DEFAULT_MAX_DIMENSION = 1280;
const DEFAULT_QUALITY = 0.75;

const blobToBase64 = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (typeof reader.result === 'string') {
                const base64 = reader.result.split(',')[1];
                if (base64) {
                    resolve(base64);
                    return;
                }
            }
            reject(new Error('Failed to encode compressed image to base64'));
        };
        reader.onerror = () => reject(new Error('Failed to read compressed image blob'));
        reader.readAsDataURL(blob);
    });
};

const loadImageFromFile = (file: File): Promise<{ img: HTMLImageElement; tempUrl: string }> => {
    return new Promise((resolve, reject) => {
        const tempUrl = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => resolve({ img, tempUrl });
        img.onerror = () => {
            URL.revokeObjectURL(tempUrl);
            reject(new Error(`לא ניתן לטעון את התמונה: ${file.name}`));
        };
        img.src = tempUrl;
    });
};

/**
 * Resizes and compresses a meter photo in-browser using a canvas before sending to Gemini.
 */
export const compressMeterImage = async (
    file: File,
    options: CompressionOptions = {},
    index = 0
): Promise<CompressedMeterImage> => {
    const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
    const quality = options.quality ?? DEFAULT_QUALITY;

    const { img, tempUrl } = await loadImageFromFile(file);

    try {
        const { width, height } = img;
        const scale = Math.min(1, maxDimension / Math.max(width, height));
        const targetWidth = Math.max(1, Math.round(width * scale));
        const targetHeight = Math.max(1, Math.round(height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
            throw new Error('Canvas 2D context is unavailable');
        }

        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        const mimeType = 'image/jpeg';
        const blob = await new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(
                result => {
                    if (result) {
                        resolve(result);
                    } else {
                        reject(new Error(`שגיאה בדחיסת התמונה: ${file.name}`));
                    }
                },
                mimeType,
                quality
            );
        });

        const base64Data = await blobToBase64(blob);
        const previewUrl = URL.createObjectURL(blob);

        return {
            id: `${file.name}_${file.size}_${file.lastModified}_${index}`,
            fileName: file.name,
            base64Data,
            mimeType,
            previewUrl,
            originalSize: file.size,
            compressedSize: blob.size
        };
    } finally {
        URL.revokeObjectURL(tempUrl);
    }
};

/**
 * Compresses a list of meter image files sequentially to keep browser memory usage predictable.
 */
export const compressMeterImages = async (
    files: File[],
    options: CompressionOptions = {},
    onProgress?: (completed: number, total: number) => void
): Promise<CompressedMeterImage[]> => {
    const results: CompressedMeterImage[] = [];
    for (let i = 0; i < files.length; i++) {
        const compressed = await compressMeterImage(files[i], options, i);
        results.push(compressed);
        onProgress?.(i + 1, files.length);
    }
    return results;
};

/**
 * Releases object URLs created for preview thumbnails once the staging modal closes.
 */
export const revokeImagePreviews = (items: Array<{ previewUrl?: string }>): void => {
    items.forEach(item => {
        if (item.previewUrl) {
            URL.revokeObjectURL(item.previewUrl);
        }
    });
};
