import { GoogleGenerativeAI } from "@google/generative-ai";
import { extractTextFromFile } from "./fileExtractionService";

const API_KEY = import.meta.env.VITE_GEMINI_API_KEY || "";
const genAI = new GoogleGenerativeAI(API_KEY);

const fileToGenerativePart = (file: File): Promise<{ inlineData: { data: string; mimeType: string } }> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (typeof reader.result === 'string') {
                const base64Data = reader.result.split(',')[1];
                const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream');
                resolve({
                    inlineData: {
                        data: base64Data,
                        mimeType
                    }
                });
            } else {
                reject(new Error("שגיאה בקריאת הקובץ"));
            }
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
};

export const summarizeProtocols = async (input: File[] | string[]): Promise<string> => {
    if (!API_KEY) {
        throw new Error("מפתח API של Gemini חסר. אנא הגדר VITE_GEMINI_API_KEY.");
    }

    if (!input || input.length === 0) {
        throw new Error("לא נבחרו קבצים לסיכום.");
    }

    const contents: any[] = [];
    let fileCount = 0;

    if (typeof input[0] === 'string') {
        const texts = input as string[];
        fileCount = texts.length;
        const textContent = texts.map((text, i) => `--- פרוטוקול ${i + 1} ---\n${text}`).join('\n\n');
        contents.push(textContent);
    } else {
        const files = input as File[];
        fileCount = files.length;
        const textSummaries: string[] = [];

        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            
            // First attempt text extraction to save token quota
            let extractedText = '';
            try {
                extractedText = await extractTextFromFile(file);
            } catch (e) {
                console.warn(`Text extraction skipped for ${file.name}:`, e);
            }

            if (extractedText && extractedText.trim().length > 5) {
                textSummaries.push(`--- קובץ פרוטוקול ${i + 1} (${file.name}) ---\n${extractedText.trim()}`);
            } else {
                // If text extraction yielded no text (scanned PDF/image), send inlineData for OCR
                const part = await fileToGenerativePart(file);
                contents.push(`\n--- קובץ פרוטוקול ${i + 1} (${file.name}) ---\n`);
                contents.push(part);
            }
        }

        if (textSummaries.length > 0) {
            contents.push(textSummaries.join('\n\n'));
        }
    }

    const promptText = `
מצורף/ים ${fileCount} קובץ/קבצי פרוטוקול של גופי היישוב ריחן.
עליך לקרוא את המסמכים/הפרוטוקולים המצורפים וליצור תקציר עבור תושבי היישוב שיישלח כהודעת ווטסאפ.

**דגש חשוב:** החזר אך ורק את טקסט התקציר הסופי. אל תוסיף הקדמות, הסברים, או סגירים מעבר למה שנתבקש. התוצאה צריכה להיות מוכנה להעתקה והדבקה לווטסאפ. 

**הנחיות לפורמט:**
1. השתמש בכוכבית בודדת (*) להדגשות (כמו בווטסאפ) ואל תשתמש בכוכביות כפולות (**).
2. השתמש במקף (-) עבור בולטים (נקודות ברשימה) ואל תשתמש בכוכביות עבור בולטים.
3. זהה את שם הגוף המקיים את הישיבה (למשל "ועד מקומי", "אגודת המתיישבים" וכו') מתוך הטקסט/מסמך של כל פרוטוקול.

**הנחיות לתוכן:**
- אם מצורף פרוטוקול אחד: סכם את ההחלטות והנושאים העיקריים שלו בצורה ברורה ותמציתית.
- אם מצורפים שני פרוטוקולים: ציין קודם את הנושאים המשותפים לשניהם, ולאחר מכן פרט נושאים ייחודיים לכל אחד מהם (תוך ציון שם הפרוטוקול המתאים).

**מבנה ההודעה:**
הוסף את ה header:
*תקציר פרוטוקולים* 📋🌟
(_באדיבות מערכת *פרוטוקל*_)
🗓️ תאריך: <<התאריך מתוך המסמך/ים>>

ובסוף ההודעה:
*🟣 בברכה, ועד ריחן*
להבהרות או שאלות – ניתן לפנות לכתובת * ✉️ mankal@rehan.co.il*
📂 לפירוט מלא נא לפתוח את קבצי הפרוטוקולים
`;

    // Place promptText as first item in contents
    contents.unshift(promptText);

    // Clean valid Google Generative AI model identifiers (prioritizing latest Flash versions)
    const MODELS_TO_TRY = [
        "gemini-2.5-flash",
        "gemini-3-flash-preview",
        "gemini-2.0-flash",
        "gemini-1.5-flash"
    ];
    
    let lastError: any = null;
    let text = "";

    for (const modelName of MODELS_TO_TRY) {
        try {
            const model = genAI.getGenerativeModel({ model: modelName });
            const result = await model.generateContent(contents);
            const response = await result.response;
            text = response.text();
            if (text) break;
        } catch (err: any) {
            console.warn(`Gemini model '${modelName}' call failed:`, err);
            lastError = err;
        }
    }

    if (!text) {
        if (lastError?.message?.includes("429") || lastError?.status === 429) {
            throw new Error("חריגה ממכסת בקשות (Quota Exceeded) משרת Gemini של גוגל. אנא המתן כדקה ונסה שוב.");
        }
        throw new Error(lastError?.message || "שגיאה בתקשורת עם שרת Gemini");
    }
    
    // Safety check 1: replace any remaining double asterisks with single ones for WhatsApp
    text = text.replace(/\*\*/g, '*');

    // Safety check 2: replace asterisks used as bullets at the start of lines with hyphens
    text = text.replace(/^\s*\*\s+/gm, '- ');
    
    return text;
};

export type MeterConfidence = 'high' | 'medium' | 'low';
export type MeterCategory = 'water' | 'electricity';

export interface MeterImageInput {
    id: string;
    fileName: string;
    base64Data: string;
    mimeType: string;
}

export interface ExtractedMeterReading {
    imageId: string;
    fileName: string;
    meterNumber: string | null;
    candidateNumbers?: string[];
    reading: number | null;
    confidence: MeterConfidence;
    notes: string;
    error?: string;
}

export interface ExtractMeterBatchOptions {
    meterType: MeterCategory;
    knownMeterNumbers?: string[];
    batchSize?: number;
    concurrency?: number;
    signal?: AbortSignal;
    onBatchComplete?: (
        batchResults: ExtractedMeterReading[],
        processedCount: number,
        totalCount: number
    ) => void;
}

interface RawGeminiMeterItem {
    imageIndex?: number;
    meter_number?: string | number | null;
    candidate_numbers?: Array<string | number>;
    reading?: number | string | null;
    confidence?: string;
    notes?: string;
}

const METER_MODELS_TO_TRY = [
    "gemini-3-flash-preview",
    "gemini-3.5-flash-lite",
    "gemini-3.1-flash-lite"
];

const sleepWithAbort = (ms: number, signal?: AbortSignal): Promise<void> => {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
        };
        signal?.addEventListener('abort', onAbort, { once: true });
    });
};

const isRetryableApiError = (err: unknown): boolean => {
    const message = err instanceof Error ? err.message : String(err ?? '');
    const lower = message.toLowerCase();
    const status = (err as { status?: number })?.status;
    return (
        status === 429 ||
        status === 503 ||
        message.includes('429') ||
        message.includes('503') ||
        lower.includes('quota') ||
        lower.includes('high demand') ||
        lower.includes('service unavailable') ||
        lower.includes('timeout') ||
        lower.includes('aborted') ||
        lower.includes('failed to fetch') ||
        lower.includes('networkerror') ||
        lower.includes('load failed')
    );
};

const createRequestSignal = (
    parentSignal?: AbortSignal,
    timeoutMs = 25000
): { signal: AbortSignal; cleanup: () => void } => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
        controller.abort(new DOMException('Request timeout', 'TimeoutError'));
    }, timeoutMs);

    const onParentAbort = () => {
        controller.abort(parentSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };

    if (parentSignal) {
        if (parentSignal.aborted) {
            onParentAbort();
        } else {
            parentSignal.addEventListener('abort', onParentAbort, { once: true });
        }
    }

    return {
        signal: controller.signal,
        cleanup: () => {
            clearTimeout(timer);
            parentSignal?.removeEventListener('abort', onParentAbort);
        }
    };
};

const parseJsonArrayResponse = (rawText: string): RawGeminiMeterItem[] => {
    const cleaned = rawText
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) {
        return parsed;
    }
    if (parsed && Array.isArray(parsed.results)) {
        return parsed.results;
    }
    if (parsed && typeof parsed === 'object') {
        return [parsed as RawGeminiMeterItem];
    }
    throw new Error('תגובת Gemini אינה במבנה JSON צפוי');
};

const buildMeterExtractionPrompt = (
    batchLength: number,
    meterType: MeterCategory,
    knownMeterNumbers?: string[]
): string => {
    const typeLabel = meterType === 'water' ? 'water (מים)' : 'electricity (חשמל)';
    const decimalRule = meterType === 'water'
        ? `- CRITICAL WATER METER DECIMAL / RED DIGIT RULE:
  * Mechanical water meters have black integer digits on the left and RED digits (red text, red background, or inside a red-framed box) on the right representing tenths/hundredths/thousandths of a cubic meter.
  * Digital/ultrasonic water meters (e.g., Arad Octave) show large integer digits followed by smaller superscript/decimal digits on the far right (e.g., "00006205.3" -> integer is 6205, NOT 62053).
  * ALWAYS STOP BEFORE any red digit, red box, comma, decimal point, or smaller trailing digit. Return ONLY the black/large integer cubic meters value.`
        : '- Extract the main cumulative kWh integer reading shown on the meter display. Ignore fractional digits after a decimal point.';

    const knownHint = knownMeterNumbers && knownMeterNumbers.length > 0
        ? `\nKnown meter numbers in the database: [${knownMeterNumbers.join(', ')}]
CRITICAL DB MATCHING PRIORITY:
- Inspect EVERY number visible anywhere in the image (printed on the meter face, labeled S/N, inside CE/M21 boxes, engraved on the rim, or written on an attached tag/sticker).
- List ALL of those visible numbers in "candidate_numbers".
- Compare EVERY visible number against the "Known meter numbers in the database" list above (ignoring leading zeros, spaces, or dashes).
- If ANY visible number anywhere on the meter matches a number in the database list, you MUST set "meter_number" to that exact database number — EVEN IF another number on the meter is labeled "S/N"!
- Only if NO visible number matches the database list, set "meter_number" to the primary serial/ID number on the meter and note "מספר מונה לא תואם לרשימה" in "notes".`
        : '';

    return `You are an expert utility meter reader analyzing ${batchLength} photo(s) of ${typeLabel} meters.
Each image is preceded by a label "IMAGE_INDEX: N" (0-based).

For EACH image (0 to ${batchLength - 1}), extract:
1. "imageIndex": integer matching the IMAGE_INDEX label.
2. "meter_number": the matched database meter number (if any visible number matches the DB list), or the meter's serial/ID number (string or null if unreadable).
3. "candidate_numbers": array of ALL numeric/alphanumeric IDs visible on the meter housing/faceplate/stickers (e.g. S/N, CE numbers, sticker IDs), excluding the consumption reading itself.
4. "reading": the cumulative meter reading as a non-negative integer (number or null if unreadable).
5. "confidence": "high", "medium", or "low".
6. "notes": short explanation in Hebrew if anything is unclear (e.g., "טשטוש", "סנוור", "ספרה באמצע מעבר", "מספר מונה לא קריא"), or empty string "" if clear.

Critical rules:
- Orientation: Photos may be rotated 90, 180, or 270 degrees (sideways or upside-down). Mentally orient the meter upright before reading digits from left to right.
${decimalRule}
- Do NOT drop leading/trailing integer digits on the counter drum. Double-check every digit in the main counter window.
- Best-guess rule for glare/obstruction: If there is light reflection, glare, fog, blur, or partial obstruction on the counter, STILL provide your best-estimate integer reading in "reading" (only return null if the counter display is completely missing or totally unreadable), and set "confidence" to "low" with a short explanation in "notes" so the user can review and adjust it manually.${knownHint}

Return ONLY a valid JSON array of objects with keys: "imageIndex", "meter_number", "candidate_numbers", "reading", "confidence", "notes".`;
};

const normalizeConfidence = (val?: string): MeterConfidence => {
    if (val === 'high' || val === 'medium' || val === 'low') {
        return val;
    }
    return 'low';
};

const normalizeReadingValue = (val: number | string | null | undefined): number | null => {
    if (val === null || val === undefined || val === '') return null;
    const num = typeof val === 'number' ? val : Number(String(val).replace(/[^\d.-]/g, ''));
    if (!Number.isFinite(num) || num < 0) return null;
    return Math.floor(num);
};

const processSingleMeterBatch = async (
    batch: MeterImageInput[],
    options: ExtractMeterBatchOptions
): Promise<ExtractedMeterReading[]> => {
    const prompt = buildMeterExtractionPrompt(
        batch.length,
        options.meterType,
        options.knownMeterNumbers
    );

    const contents: Array<string | { inlineData: { data: string; mimeType: string } }> = [prompt];
    batch.forEach((item, idx) => {
        contents.push(`\nIMAGE_INDEX: ${idx}`);
        contents.push({
            inlineData: {
                data: item.base64Data,
                mimeType: item.mimeType
            }
        });
    });

    const maxRetries = 2;
    let lastError: unknown = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (options.signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError');
        }

        for (const modelName of METER_MODELS_TO_TRY) {
            if (options.signal?.aborted) {
                throw new DOMException('Aborted', 'AbortError');
            }
            const { signal: reqSignal, cleanup } = createRequestSignal(options.signal, 25000);
            try {
                const model = genAI.getGenerativeModel({
                    model: modelName,
                    generationConfig: {
                        responseMimeType: 'application/json',
                        temperature: 0.1
                    }
                });
                const result = await model.generateContent(contents, { signal: reqSignal });
                const text = result.response.text();
                if (!text) continue;

                console.info(
                    `[AI Meter] '${modelName}' succeeded for: ${batch.map(b => b.fileName).join(', ')}`
                );

                const parsedItems = parseJsonArrayResponse(text);
                const byIndex = new Map<number, RawGeminiMeterItem>();
                parsedItems.forEach((entry, arrIdx) => {
                    const idx = typeof entry.imageIndex === 'number' ? entry.imageIndex : arrIdx;
                    if (!byIndex.has(idx)) {
                        byIndex.set(idx, entry);
                    }
                });

                return batch.map((img, idx) => {
                    const raw = byIndex.get(idx);
                    if (!raw) {
                        return {
                            imageId: img.id,
                            fileName: img.fileName,
                            meterNumber: null,
                            reading: null,
                            confidence: 'low',
                            notes: 'לא התקבלה תוצאה עבור תמונה זו'
                        };
                    }
                    const meterStr = raw.meter_number !== null && raw.meter_number !== undefined
                        ? String(raw.meter_number).trim()
                        : '';
                    const candidateNumbers = Array.isArray(raw.candidate_numbers)
                        ? raw.candidate_numbers.map(v => String(v).trim()).filter(Boolean)
                        : [];
                    return {
                        imageId: img.id,
                        fileName: img.fileName,
                        meterNumber: meterStr || null,
                        candidateNumbers,
                        reading: normalizeReadingValue(raw.reading),
                        confidence: normalizeConfidence(raw.confidence),
                        notes: raw.notes ? String(raw.notes).trim() : ''
                    };
                });
            } catch (err) {
                if (options.signal?.aborted) {
                    throw new DOMException('Aborted', 'AbortError');
                }
                lastError = err;
                console.warn(`Gemini meter extraction failed on '${modelName}':`, err);
            } finally {
                cleanup();
            }
        }

        if (isRetryableApiError(lastError) && attempt < maxRetries) {
            const delayMs = 2000 * Math.pow(2, attempt);
            console.info(
                `[AI Meter] Transient error (429/503) for ${batch.map(b => b.fileName).join(', ')}. Retrying in ${delayMs}ms (attempt ${attempt + 1}/${maxRetries})...`
            );
            await sleepWithAbort(delayMs, options.signal);
            continue;
        }
        break;
    }

    const errorMessage = isRetryableApiError(lastError)
        ? 'שרת Gemini עמוס כרגע (429/503). אנא נסה שוב בעוד רגע'
        : (lastError instanceof Error ? lastError.message : 'שגיאה בפענוח האצווה');

    return batch.map(img => ({
        imageId: img.id,
        fileName: img.fileName,
        meterNumber: null,
        reading: null,
        confidence: 'low',
        notes: errorMessage,
        error: errorMessage
    }));
};

/**
 * Extracts meter numbers and cumulative readings from compressed meter photos in paced batches.
 */
export const extractMeterReadingsBatch = async (
    images: MeterImageInput[],
    options: ExtractMeterBatchOptions
): Promise<ExtractedMeterReading[]> => {
    if (!API_KEY) {
        throw new Error('מפתח API של Gemini חסר. אנא הגדר VITE_GEMINI_API_KEY.');
    }
    if (images.length === 0) {
        return [];
    }

    const batchSize = Math.max(1, options.batchSize ?? 4);
    const concurrency = Math.max(1, options.concurrency ?? 2);

    const batches: MeterImageInput[][] = [];
    for (let i = 0; i < images.length; i += batchSize) {
        batches.push(images.slice(i, i + batchSize));
    }

    const resultsByBatch: ExtractedMeterReading[][] = new Array(batches.length);
    let nextBatchIndex = 0;
    let processedCount = 0;

    const worker = async () => {
        while (nextBatchIndex < batches.length) {
            if (options.signal?.aborted) {
                throw new DOMException('Aborted', 'AbortError');
            }
            const currentIdx = nextBatchIndex++;
            const batch = batches[currentIdx];
            const batchResults = await processSingleMeterBatch(batch, options);
            resultsByBatch[currentIdx] = batchResults;
            processedCount += batch.length;
            options.onBatchComplete?.(batchResults, processedCount, images.length);
        }
    };

    const workers = Array.from({ length: Math.min(concurrency, batches.length) }, () => worker());
    await Promise.all(workers);

    return resultsByBatch.flat();
};
