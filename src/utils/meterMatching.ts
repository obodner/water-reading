import { Consumer } from '../services/db';
import { ExtractedMeterReading, MeterCategory } from '../services/geminiService';

export type ReviewBucket = 'ready' | 'review' | 'unmatched';
export type MeterMatchType = 'exact' | 'normalized' | 'fuzzy' | 'last4' | 'cross_tab' | 'none';

export interface StagedMeterItem {
    imageId: string;
    fileName: string;
    previewUrl: string;
    extractedMeterNumber: string | null;
    candidateNumbers?: string[];
    reading: number | null;
    confidence: ExtractedMeterReading['confidence'];
    notes: string;
    error?: string;
    bucket: ReviewBucket;
    matchedConsumer: Consumer | null;
    matchType: MeterMatchType;
    reasons: string[];
    infoNotice?: string;
    prevReading: number | null;
    estimatedConsumption: number | null;
    existingReading: number | undefined;
    selected: boolean;
}

export interface ClassifyMetersParams {
    extracted: Array<ExtractedMeterReading & { previewUrl: string }>;
    consumers: Consumer[];
    activeTab: MeterCategory;
    prevKey: string;
    prevPrevKey: string;
    currentReadings: Record<string, number>;
}

/**
 * Strips whitespace, punctuation, and leading zeros from a meter number for resilient matching.
 */
export const normalizeMeterNumber = (raw: string): string => {
    const cleaned = raw.trim().toUpperCase().replace(/[\s\-_./]/g, '');
    const withoutLeadingZeros = cleaned.replace(/^0+/, '');
    return withoutLeadingZeros || (cleaned.length > 0 ? '0' : '');
};

const toOcrLookalikeKey = (normalized: string): string => {
    return normalized
        .replace(/O/g, '0')
        .replace(/[IL]/g, '1')
        .replace(/S/g, '5')
        .replace(/B/g, '8')
        .replace(/Z/g, '2');
};

const buildConsumerLookups = (list: Consumer[]) => {
    const exact = new Map<string, Consumer>();
    const normalized = new Map<string, Consumer>();
    const fuzzy = new Map<string, Consumer>();
    const last4 = new Map<string, Consumer>();

    list.forEach(c => {
        const raw = (c.meter_number || '').trim();
        if (!raw) return;
        if (!exact.has(raw)) exact.set(raw, c);
        const norm = normalizeMeterNumber(raw);
        if (norm && !normalized.has(norm)) normalized.set(norm, c);
        const lookalike = toOcrLookalikeKey(norm);
        if (lookalike && !fuzzy.has(lookalike)) fuzzy.set(lookalike, c);
        if (norm.length >= 4) {
            const tail4 = norm.slice(-4);
            if (!last4.has(tail4)) last4.set(tail4, c);
        }
    });

    return { exact, normalized, fuzzy, last4 };
};

const findConsumerMatch = (
    meterNumber: string | null,
    candidateNumbers: string[] | undefined,
    activeLookups: ReturnType<typeof buildConsumerLookups>,
    otherLookups: ReturnType<typeof buildConsumerLookups>
): { consumer: Consumer | null; matchType: MeterMatchType } => {
    const candidates = [
        ...(meterNumber ? [meterNumber] : []),
        ...(candidateNumbers || [])
    ]
        .map(c => c.trim())
        .filter(Boolean);

    // Pass 1: Direct exact, normalized, or OCR-lookalike match across all visible numbers
    for (const candidate of candidates) {
        if (activeLookups.exact.has(candidate)) {
            return { consumer: activeLookups.exact.get(candidate)!, matchType: 'exact' };
        }
        const norm = normalizeMeterNumber(candidate);
        if (norm && activeLookups.normalized.has(norm)) {
            return { consumer: activeLookups.normalized.get(norm)!, matchType: 'normalized' };
        }
        const lookalike = toOcrLookalikeKey(norm);
        if (lookalike && activeLookups.fuzzy.has(lookalike)) {
            return { consumer: activeLookups.fuzzy.get(lookalike)!, matchType: 'fuzzy' };
        }
    }

    // Pass 2: Fallback — for any candidate with > 4 characters, search DB by its last 4 digits
    for (const candidate of candidates) {
        const norm = normalizeMeterNumber(candidate);
        if (norm.length > 4) {
            const tail4 = norm.slice(-4);
            const tail4Lookalike = toOcrLookalikeKey(tail4);
            const matched =
                activeLookups.normalized.get(tail4) ||
                activeLookups.last4.get(tail4) ||
                activeLookups.fuzzy.get(tail4Lookalike);
            if (matched) {
                return { consumer: matched, matchType: 'last4' };
            }
        }
    }

    // Pass 3: Cross-tab check
    for (const candidate of candidates) {
        const norm = normalizeMeterNumber(candidate);
        const lookalike = toOcrLookalikeKey(norm);
        if (
            otherLookups.exact.has(candidate) ||
            (norm && otherLookups.normalized.has(norm)) ||
            (lookalike && otherLookups.fuzzy.has(lookalike))
        ) {
            const crossConsumer =
                otherLookups.exact.get(candidate) ||
                otherLookups.normalized.get(norm) ||
                otherLookups.fuzzy.get(lookalike) ||
                null;
            return { consumer: crossConsumer, matchType: 'cross_tab' };
        }
    }

    return { consumer: null, matchType: 'none' };
};

/**
 * Matches Gemini-extracted meter readings to consumers and classifies them into review buckets.
 */
export const classifyExtractedReadings = ({
    extracted,
    consumers,
    activeTab,
    prevKey,
    prevPrevKey,
    currentReadings
}: ClassifyMetersParams): StagedMeterItem[] => {
    const activeConsumers = consumers.filter(c => (c.type || 'water') === activeTab);
    const otherConsumers = consumers.filter(c => (c.type || 'water') !== activeTab);

    const activeLookups = buildConsumerLookups(activeConsumers);
    const otherLookups = buildConsumerLookups(otherConsumers);

    const staged: StagedMeterItem[] = extracted.map(item => {
        const { consumer, matchType } = findConsumerMatch(
            item.meterNumber,
            item.candidateNumbers,
            activeLookups,
            otherLookups
        );

        const reasons: string[] = [];

        if (item.error) {
            reasons.push(item.error);
        }

        if (matchType === 'cross_tab' && consumer) {
            const targetTabName = (consumer.type || 'water') === 'water' ? 'מים' : 'חשמל';
            reasons.push(`המונה שייך ללשונית ${targetTabName} (${consumer.name})`);
            return {
                imageId: item.imageId,
                fileName: item.fileName,
                previewUrl: item.previewUrl,
                extractedMeterNumber: item.meterNumber,
                candidateNumbers: item.candidateNumbers,
                reading: item.reading,
                confidence: item.confidence,
                notes: item.notes,
                error: item.error,
                bucket: 'unmatched',
                matchedConsumer: null,
                matchType,
                reasons,
                prevReading: null,
                estimatedConsumption: null,
                existingReading: undefined,
                selected: false
            };
        }

        if (!consumer) {
            reasons.push(
                item.meterNumber
                    ? `מספר מונה (${item.meterNumber}) לא נמצא במערכת`
                    : 'מספר מונה לא זוהה בתמונה'
            );
            return {
                imageId: item.imageId,
                fileName: item.fileName,
                previewUrl: item.previewUrl,
                extractedMeterNumber: item.meterNumber,
                candidateNumbers: item.candidateNumbers,
                reading: item.reading,
                confidence: item.confidence,
                notes: item.notes,
                error: item.error,
                bucket: 'unmatched',
                matchedConsumer: null,
                matchType: 'none',
                reasons,
                prevReading: null,
                estimatedConsumption: null,
                existingReading: undefined,
                selected: false
            };
        }

        const prevReading = consumer.readings?.[prevKey] ?? null;
        const prevPrevReading = consumer.readings?.[prevPrevKey] ?? null;
        const prevConsumption =
            prevReading !== null && prevPrevReading !== null && prevReading >= prevPrevReading
                ? prevReading - prevPrevReading
                : null;

        const existingReading = currentReadings[consumer.id];
        const estimatedConsumption =
            item.reading !== null && prevReading !== null
                ? Math.max(0, item.reading - prevReading)
                : item.reading;

        if (item.reading === null) {
            reasons.push('קריאת המונה לא זוהתה בתמונה');
        }
        if (item.confidence !== 'high') {
            reasons.push(
                item.confidence === 'low' ? 'רמת ביטחון נמוכה בזיהוי' : 'רמת ביטחון בינונית בזיהוי'
            );
        }
        if (matchType === 'fuzzy') {
            reasons.push('התאמת מספר מונה משוערת (דמיון תווים)');
        }
        if (matchType === 'last4') {
            reasons.push('הותאם לפי 4 ספרות אחרונות');
        }
        if (item.reading !== null && prevReading !== null && item.reading < prevReading) {
            reasons.push(`קריאה (${item.reading}) נמוכה מהחודש הקודם (${prevReading})`);
        }
        if (
            item.reading !== null &&
            prevReading !== null &&
            prevReading >= 10 &&
            item.reading >= prevReading * 7
        ) {
            const withoutLastDigit = Math.floor(item.reading / 10);
            const looksLikeExtraRedDigit =
                withoutLastDigit >= prevReading &&
                withoutLastDigit <= prevReading + Math.max((prevConsumption ?? 30) * 4, 150);
            reasons.push(
                looksLikeExtraRedDigit
                    ? `חשד לספרה אדומה מיותרת (בדוק אם ${withoutLastDigit})`
                    : `קפיצה חריגה בקריאה (${item.reading} לעומת ${prevReading} בחודש קודם)`
            );
        } else if (
            estimatedConsumption !== null &&
            prevConsumption !== null &&
            prevConsumption > 0 &&
            estimatedConsumption > Math.max(prevConsumption * 2.5, prevConsumption + 20)
        ) {
            reasons.push(`צריכה חריגה (${estimatedConsumption} לעומת ${prevConsumption} בחודש קודם)`);
        }

        let infoNotice: string | undefined;
        if (existingReading !== undefined) {
            if (existingReading === 0) {
                infoNotice = 'קיים ערך 0 בחודש זה (יידרס)';
            } else {
                reasons.push(`קיימת כבר קריאה לחודש זה (${existingReading})`);
            }
        }

        const bucket: ReviewBucket = reasons.length === 0 ? 'ready' : 'review';

        return {
            imageId: item.imageId,
            fileName: item.fileName,
            previewUrl: item.previewUrl,
            extractedMeterNumber: item.meterNumber,
            candidateNumbers: item.candidateNumbers,
            reading: item.reading,
            confidence: item.confidence,
            notes: item.notes,
            error: item.error,
            bucket,
            matchedConsumer: consumer,
            matchType,
            reasons,
            infoNotice,
            prevReading,
            estimatedConsumption,
            existingReading,
            selected: bucket === 'ready'
        };
    });

    // Detect duplicate photos mapping to the same consumer
    const seenByConsumer = new Map<string, StagedMeterItem[]>();
    staged.forEach(item => {
        if (item.matchedConsumer) {
            const list = seenByConsumer.get(item.matchedConsumer.id) || [];
            list.push(item);
            seenByConsumer.set(item.matchedConsumer.id, list);
        }
    });

    seenByConsumer.forEach(group => {
        if (group.length <= 1) return;
        const distinctReadings = new Set(group.map(g => g.reading));
        if (distinctReadings.size === 1) {
            // Keep the first item as primary, flag subsequent identical duplicates for review
            group.slice(1).forEach(dup => {
                dup.bucket = 'review';
                dup.selected = false;
                dup.reasons.push('תמונה כפולה (ערך זהה לתמונה אחרת)');
            });
        } else {
            group.forEach(item => {
                item.bucket = 'review';
                item.selected = false;
                item.reasons.push('כפילות תמונות עם קריאות שונות');
            });
        }
    });

    return staged;
};
