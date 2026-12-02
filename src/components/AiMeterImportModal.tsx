import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
    X,
    Upload,
    Sparkles,
    CheckCircle2,
    AlertTriangle,
    XCircle,
    Loader2,
    ZoomIn,
    RotateCcw,
    Check,
    Clock,
    Trash2,
    RefreshCw
} from 'lucide-react';
import { Consumer } from '../services/db';
import {
    extractMeterReadingsBatch,
    ExtractedMeterReading,
    MeterCategory,
    MeterImageInput
} from '../services/geminiService';
import {
    compressMeterImages,
    CompressedMeterImage,
    revokeImagePreviews
} from '../utils/imageCompression';
import {
    classifyExtractedReadings,
    ReviewBucket,
    StagedMeterItem
} from '../utils/meterMatching';
import {
    saveCachedPreviews,
    loadCachedPreviews,
    pruneCachedPreviews,
    clearCachedPreviews
} from '../utils/aiImageCache';

interface AiMeterImportModalProps {
    isOpen: boolean;
    onClose: () => void;
    consumers: Consumer[];
    activeTab: MeterCategory;
    targetKey: string;
    prevKey: string;
    prevPrevKey: string;
    currentReadings: Record<string, number>;
    onApplyReadings: (entries: Record<string, number>) => void;
    onPendingCountChange?: (count: number) => void;
}

type ModalStage = 'upload' | 'processing' | 'review';
type BucketFilter = ReviewBucket | 'all';

const CHECKPOINT_PREFIX = 'ai_meter_checkpoint_';

const formatDuration = (ms: number): string => {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
};

export const AiMeterImportModal: React.FC<AiMeterImportModalProps> = ({
    isOpen,
    onClose,
    consumers,
    activeTab,
    targetKey,
    prevKey,
    prevPrevKey,
    currentReadings,
    onApplyReadings,
    onPendingCountChange
}) => {
    const [stage, setStage] = useState<ModalStage>('upload');
    const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [completionBanner, setCompletionBanner] = useState<string | null>(null);

    // Processing progress & timing
    const [phaseLabel, setPhaseLabel] = useState<string>('');
    const [isAiPhase, setIsAiPhase] = useState<boolean>(false);
    const [progressCurrent, setProgressCurrent] = useState<number>(0);
    const [progressTotal, setProgressTotal] = useState<number>(0);
    const [elapsedMs, setElapsedMs] = useState<number>(0);
    const [totalDurationMs, setTotalDurationMs] = useState<number | null>(null);

    // Review state
    const [stagedItems, setStagedItems] = useState<StagedMeterItem[]>([]);
    const [bucketFilter, setBucketFilter] = useState<BucketFilter>('all');
    const [zoomedItem, setZoomedItem] = useState<StagedMeterItem | null>(null);
    const [consumerSearch, setConsumerSearch] = useState<Record<string, string>>({});

    // Checkpoint state
    const [savedCheckpointCount, setSavedCheckpointCount] = useState<number>(0);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const abortControllerRef = useRef<AbortController | null>(null);
    const compressedRef = useRef<CompressedMeterImage[]>([]);
    const processStartRef = useRef<number>(0);
    const aiPhaseStartRef = useRef<number>(0);

    const checkpointKey = `${CHECKPOINT_PREFIX}${targetKey}_${activeTab}`;

    const activeConsumers = useMemo(
        () => consumers.filter(c => (c.type || 'water') === activeTab),
        [consumers, activeTab]
    );

    const knownMeterNumbers = useMemo(
        () => activeConsumers.map(c => c.meter_number).filter(Boolean),
        [activeConsumers]
    );

    // Notify parent of pending items count so toolbar button can display a badge
    useEffect(() => {
        onPendingCountChange?.(stagedItems.length);
    }, [stagedItems.length, onPendingCountChange]);

    // Check for saved checkpoint when modal opens in upload stage
    useEffect(() => {
        if (!isOpen || stage !== 'upload') return;
        try {
            const raw = sessionStorage.getItem(checkpointKey);
            if (raw) {
                const parsed = JSON.parse(raw) as ExtractedMeterReading[];
                setSavedCheckpointCount(Array.isArray(parsed) ? parsed.length : 0);
            } else {
                setSavedCheckpointCount(0);
            }
        } catch {
            setSavedCheckpointCount(0);
        }
    }, [isOpen, stage, checkpointKey]);

    // Live 1-second timer during processing
    useEffect(() => {
        if (stage !== 'processing') return;
        const interval = setInterval(() => {
            setElapsedMs(Date.now() - processStartRef.current);
        }, 1000);
        return () => clearInterval(interval);
    }, [stage]);

    // Keep mobile screen awake while processing (re-acquires if user switches back to tab)
    useEffect(() => {
        if (stage !== 'processing' || !('wakeLock' in navigator)) return;

        let wakeLock: WakeLockSentinel | null = null;
        let cancelled = false;

        const requestWakeLock = async () => {
            try {
                if (!cancelled && document.visibilityState === 'visible') {
                    wakeLock = await navigator.wakeLock.request('screen');
                }
            } catch {
                // Ignore if battery saver or browser policy blocks wake lock
            }
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                void requestWakeLock();
            }
        };

        void requestWakeLock();
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            cancelled = true;
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            if (wakeLock) {
                void wakeLock.release().catch(() => {});
            }
        };
    }, [stage]);

    // Cleanup on unmount only
    useEffect(() => {
        return () => {
            abortControllerRef.current?.abort();
            revokeImagePreviews(compressedRef.current);
        };
    }, []);

    const cleanupPreviews = () => {
        revokeImagePreviews(compressedRef.current);
        compressedRef.current = [];
    };

    const saveCheckpoint = (results: ExtractedMeterReading[]) => {
        try {
            if (results.length === 0) {
                sessionStorage.removeItem(checkpointKey);
                setSavedCheckpointCount(0);
            } else {
                sessionStorage.setItem(checkpointKey, JSON.stringify(results));
                setSavedCheckpointCount(results.length);
            }
        } catch {
            // Ignore storage quota errors
        }
    };

    const clearCheckpoint = () => {
        try {
            sessionStorage.removeItem(checkpointKey);
        } catch {
            // Ignore
        }
        setSavedCheckpointCount(0);
        void clearCachedPreviews(checkpointKey);
    };

    const syncCheckpointFromStaged = (items: StagedMeterItem[]) => {
        const remainingExtracted: ExtractedMeterReading[] = items.map(item => ({
            imageId: item.imageId,
            fileName: item.fileName,
            meterNumber: item.extractedMeterNumber,
            candidateNumbers: item.candidateNumbers,
            reading: item.reading,
            confidence: item.confidence,
            notes: item.notes,
            error: item.error
        }));
        saveCheckpoint(remainingExtracted);
        void pruneCachedPreviews(
            checkpointKey,
            new Set(items.map(item => item.imageId))
        );
    };

    const pickDefaultBucket = (items: StagedMeterItem[]): BucketFilter => {
        if (items.some(i => i.bucket === 'ready')) return 'ready';
        if (items.some(i => i.bucket === 'review')) return 'review';
        if (items.some(i => i.bucket === 'unmatched')) return 'unmatched';
        return 'all';
    };

    // Minimize/close without destroying an active review/processing job
    const handleMinimizeOrClose = () => {
        setZoomedItem(null);
        if (stage === 'upload') {
            setError(null);
            setCompletionBanner(null);
        }
        onClose();
    };

    const handleCancelJob = () => {
        if (stagedItems.length > 0) {
            const confirmed = window.confirm(
                `יש עדיין ${stagedItems.length} תמונות שלא הוזנו. האם לבטל את התהליך הנוכחי ולאפשר העלאת תמונות חדשות?`
            );
            if (!confirmed) return;
        }
        abortControllerRef.current?.abort();
        cleanupPreviews();
        clearCheckpoint();
        setStagedItems([]);
        setSelectedFiles([]);
        setTotalDurationMs(null);
        setError(null);
        setCompletionBanner(null);
        setZoomedItem(null);
        setConsumerSearch({});
        setStage('upload');
    };

    const handleFilesSelected = (files: FileList | null) => {
        if (!files) return;
        const imageFiles = Array.from(files).filter(f => f.type.startsWith('image/'));
        if (imageFiles.length === 0) {
            setError('לא נבחרו קבצי תמונה תקינים.');
            return;
        }
        setError(null);
        setCompletionBanner(null);
        setSelectedFiles(prev => [...prev, ...imageFiles]);
    };

    const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
        e.preventDefault();
        handleFilesSelected(e.dataTransfer.files);
    };

    const finalizeToReview = (
        extracted: ExtractedMeterReading[],
        previewMap: Map<string, string>,
        durationMs: number | null
    ) => {
        const classified = classifyExtractedReadings({
            extracted: extracted.map(item => ({
                ...item,
                previewUrl: previewMap.get(item.imageId) || ''
            })),
            consumers,
            activeTab,
            prevKey,
            prevPrevKey,
            currentReadings
        });
        setStagedItems(classified);
        setTotalDurationMs(durationMs);
        setBucketFilter(pickDefaultBucket(classified));
        setStage('review');
    };

    const handleRestoreCheckpoint = async () => {
        try {
            const raw = sessionStorage.getItem(checkpointKey);
            if (!raw) return;
            const parsed = JSON.parse(raw) as ExtractedMeterReading[];
            const cachedPreviews = await loadCachedPreviews(checkpointKey);
            finalizeToReview(parsed, cachedPreviews, null);
        } catch {
            setError('שגיאה בטעינת התוצאות השמורות.');
        }
    };

    const handleStartProcessing = async () => {
        if (selectedFiles.length === 0) return;

        setError(null);
        setCompletionBanner(null);
        setTotalDurationMs(null);
        setElapsedMs(0);
        processStartRef.current = Date.now();
        setStage('processing');
        cleanupPreviews();

        const controller = new AbortController();
        abortControllerRef.current = controller;

        const accumulated: ExtractedMeterReading[] = [];
        const previewMap = new Map<string, string>();

        try {
            setIsAiPhase(false);
            setPhaseLabel('דחיסת תמונות...');
            setProgressCurrent(0);
            setProgressTotal(selectedFiles.length);

            const compressed = await compressMeterImages(
                selectedFiles,
                { maxDimension: 1280, quality: 0.75 },
                (done, total) => {
                    setProgressCurrent(done);
                    setProgressTotal(total);
                }
            );
            compressedRef.current = compressed;
            compressed.forEach(c => previewMap.set(c.id, c.previewUrl));
            void saveCachedPreviews(checkpointKey, compressed);

            if (controller.signal.aborted) return;

            setIsAiPhase(true);
            aiPhaseStartRef.current = Date.now();
            setPhaseLabel('פענוח מונים באמצעות AI...');
            setProgressCurrent(0);
            setProgressTotal(compressed.length);

            const extracted = await extractMeterReadingsBatch(compressed, {
                meterType: activeTab,
                knownMeterNumbers,
                batchSize: 1,
                concurrency: 2,
                signal: controller.signal,
                onBatchComplete: (batchResults, processed, total) => {
                    accumulated.push(...batchResults);
                    saveCheckpoint(accumulated);
                    setProgressCurrent(processed);
                    setProgressTotal(total);
                }
            });

            const finalDuration = Date.now() - processStartRef.current;
            saveCheckpoint(extracted);
            finalizeToReview(extracted, previewMap, finalDuration);
        } catch (err: unknown) {
            const finalDuration = Date.now() - processStartRef.current;
            if (err instanceof DOMException && err.name === 'AbortError') {
                if (accumulated.length > 0) {
                    finalizeToReview(accumulated, previewMap, finalDuration);
                } else {
                    setStage('upload');
                }
                return;
            }
            const message = err instanceof Error ? err.message : 'שגיאה בתהליך הפענוח';
            setError(message);
            if (accumulated.length > 0) {
                finalizeToReview(accumulated, previewMap, finalDuration);
            } else {
                setStage('upload');
            }
        }
    };

    const handleAbortProcessing = () => {
        abortControllerRef.current?.abort();
    };

    const updateStagedItem = (imageId: string, updater: (item: StagedMeterItem) => StagedMeterItem) => {
        setStagedItems(prev => prev.map(item => (item.imageId === imageId ? updater(item) : item)));
    };

    const handleReadingChange = (imageId: string, rawVal: string) => {
        const parsed = rawVal === '' ? null : Number(rawVal);
        const validNum = parsed !== null && Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;

        updateStagedItem(imageId, item => {
            const estimatedConsumption =
                validNum !== null && item.prevReading !== null
                    ? Math.max(0, validNum - item.prevReading)
                    : validNum;
            const canSelect = Boolean(item.matchedConsumer && validNum !== null);
            return {
                ...item,
                reading: validNum,
                estimatedConsumption,
                selected: canSelect
            };
        });
    };

    const handleAssignConsumer = (imageId: string, consumerId: string) => {
        const consumer = activeConsumers.find(c => c.id === consumerId) || null;
        updateStagedItem(imageId, item => {
            if (!consumer) {
                return {
                    ...item,
                    matchedConsumer: null,
                    prevReading: null,
                    estimatedConsumption: null,
                    existingReading: undefined,
                    selected: false
                };
            }
            const prevReading = consumer.readings?.[prevKey] ?? null;
            const existingReading = currentReadings[consumer.id];
            const estimatedConsumption =
                item.reading !== null && prevReading !== null
                    ? Math.max(0, item.reading - prevReading)
                    : item.reading;

            return {
                ...item,
                matchedConsumer: consumer,
                prevReading,
                existingReading,
                estimatedConsumption,
                selected: item.reading !== null
            };
        });
    };

    const removeItemsFromStaging = (idsToRemove: Set<string>, bannerText?: string) => {
        const toRevoke = compressedRef.current.filter(c => idsToRemove.has(c.id));
        revokeImagePreviews(toRevoke);
        compressedRef.current = compressedRef.current.filter(c => !idsToRemove.has(c.id));

        const remaining = stagedItems.filter(item => !idsToRemove.has(item.imageId));
        setStagedItems(remaining);
        syncCheckpointFromStaged(remaining);

        if (remaining.length === 0) {
            setSelectedFiles([]);
            setTotalDurationMs(null);
            setZoomedItem(null);
            setConsumerSearch({});
            setCompletionBanner(bannerText || 'כל התמונות טופלו! ניתן כעת להעלות אצווה חדשה או לסגור.');
            setStage('upload');
        } else {
            // Auto-advance filter if the current bucket just became empty
            if (bucketFilter !== 'all' && !remaining.some(i => i.bucket === bucketFilter)) {
                setBucketFilter(pickDefaultBucket(remaining));
            }
        }
    };

    const handleSkipItem = (imageId: string) => {
        removeItemsFromStaging(new Set([imageId]), 'כל התמונות טופלו! ניתן להעלות אצווה חדשה.');
    };

    const bucketCounts = useMemo(() => {
        return stagedItems.reduce(
            (acc, item) => {
                acc[item.bucket] += 1;
                if (item.selected && item.matchedConsumer && item.reading !== null) {
                    acc.selected += 1;
                }
                return acc;
            },
            { ready: 0, review: 0, unmatched: 0, selected: 0 }
        );
    }, [stagedItems]);

    const visibleItems = useMemo(() => {
        if (bucketFilter === 'all') return stagedItems;
        return stagedItems.filter(item => item.bucket === bucketFilter);
    }, [stagedItems, bucketFilter]);

    const failedItems = useMemo(
        () => stagedItems.filter(item => Boolean(item.error)),
        [stagedItems]
    );

    const etaMs = useMemo(() => {
        if (!isAiPhase || progressCurrent < 2 || progressCurrent >= progressTotal) {
            return null;
        }
        const aiElapsed = Date.now() - aiPhaseStartRef.current;
        const avgPerImage = aiElapsed / progressCurrent;
        return avgPerImage * (progressTotal - progressCurrent);
    }, [isAiPhase, progressCurrent, progressTotal, elapsedMs]);

    const handleSelectAllInView = (checked: boolean) => {
        const visibleIds = new Set(visibleItems.map(i => i.imageId));
        setStagedItems(prev =>
            prev.map(item => {
                if (!visibleIds.has(item.imageId)) return item;
                if (checked && (!item.matchedConsumer || item.reading === null)) {
                    return item;
                }
                return { ...item, selected: checked };
            })
        );
    };

    const handleApplyApproved = () => {
        const entries: Record<string, number> = {};
        const appliedIds = new Set<string>();

        stagedItems.forEach(item => {
            if (item.selected && item.matchedConsumer && item.reading !== null) {
                entries[item.matchedConsumer.id] = item.reading;
                appliedIds.add(item.imageId);
            }
        });

        if (appliedIds.size === 0) return;

        onApplyReadings(entries);
        removeItemsFromStaging(
            appliedIds,
            `הוזנו ${appliedIds.size} קריאות בהצלחה! כל התמונות טופלו — ניתן להעלות אצווה חדשה.`
        );
    };

    const handleRetryFailed = async () => {
        if (failedItems.length === 0) return;

        setError(null);
        const cachedPreviews = await loadCachedPreviews(checkpointKey);
        const compressedById = new Map(compressedRef.current.map(c => [c.id, c]));

        const retryInputs: MeterImageInput[] = [];
        const previewMap = new Map<string, string>();
        const unrecoverableIds = new Set<string>();

        failedItems.forEach(item => {
            const inMemory = compressedById.get(item.imageId);
            if (inMemory) {
                retryInputs.push({
                    id: inMemory.id,
                    fileName: inMemory.fileName,
                    base64Data: inMemory.base64Data,
                    mimeType: inMemory.mimeType
                });
                previewMap.set(item.imageId, inMemory.previewUrl);
                return;
            }
            const dataUrl = cachedPreviews.get(item.imageId) || item.previewUrl;
            if (dataUrl && dataUrl.startsWith('data:')) {
                const [meta, base64Data] = dataUrl.split(',');
                const mimeMatch = meta.match(/data:([^;]+)/);
                const mimeType = mimeMatch?.[1] || 'image/jpeg';
                if (base64Data) {
                    retryInputs.push({
                        id: item.imageId,
                        fileName: item.fileName,
                        base64Data,
                        mimeType
                    });
                    previewMap.set(item.imageId, dataUrl);
                    return;
                }
            }
            unrecoverableIds.add(item.imageId);
        });

        if (retryInputs.length === 0) {
            setError('לא נמצאו תמונות שמורות בזיכרון עבור הפריטים שנכשלו.');
            return;
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;

        setIsAiPhase(true);
        setElapsedMs(0);
        processStartRef.current = Date.now();
        aiPhaseStartRef.current = Date.now();
        setPhaseLabel(`מנסה שוב ${retryInputs.length} תמונות שנכשלו...`);
        setProgressCurrent(0);
        setProgressTotal(retryInputs.length);
        setStage('processing');

        const retriedExtracted: ExtractedMeterReading[] = [];

        const mergeRetriedIntoStaged = (results: ExtractedMeterReading[], durationMs: number) => {
            const reclassified = classifyExtractedReadings({
                extracted: results.map(r => ({
                    ...r,
                    previewUrl: previewMap.get(r.imageId) || ''
                })),
                consumers,
                activeTab,
                prevKey,
                prevPrevKey,
                currentReadings
            });
            const reclassifiedById = new Map(reclassified.map(r => [r.imageId, r]));

            const merged = stagedItems.map(existing => {
                if (unrecoverableIds.has(existing.imageId)) return existing;
                return reclassifiedById.get(existing.imageId) || existing;
            });

            setStagedItems(merged);
            syncCheckpointFromStaged(merged);
            setTotalDurationMs(durationMs);
            setBucketFilter(pickDefaultBucket(merged));
            setStage('review');
        };

        try {
            const results = await extractMeterReadingsBatch(retryInputs, {
                meterType: activeTab,
                knownMeterNumbers,
                batchSize: 1,
                concurrency: 2,
                signal: controller.signal,
                onBatchComplete: (batchResults, processed, total) => {
                    retriedExtracted.push(...batchResults);
                    setProgressCurrent(processed);
                    setProgressTotal(total);
                }
            });
            mergeRetriedIntoStaged(results, Date.now() - processStartRef.current);
        } catch (err: unknown) {
            const durationMs = Date.now() - processStartRef.current;
            if (err instanceof DOMException && err.name === 'AbortError') {
                if (retriedExtracted.length > 0) {
                    mergeRetriedIntoStaged(retriedExtracted, durationMs);
                } else {
                    setStage('review');
                }
                return;
            }
            const message = err instanceof Error ? err.message : 'שגיאה בניסיון החוזר';
            setError(message);
            if (retriedExtracted.length > 0) {
                mergeRetriedIntoStaged(retriedExtracted, durationMs);
            } else {
                setStage('review');
            }
        }
    };

    const monthLabel = targetKey.replace('_', '/20');
    const tabLabel = activeTab === 'water' ? 'מים' : 'חשמל';

    return (
        <div
            className={
                isOpen
                    ? 'fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 z-50'
                    : 'hidden'
            }
            dir="rtl"
        >
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
                {/* Header */}
                <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/70">
                    <div className="flex items-center gap-2.5">
                        <div className="p-2 bg-purple-100 text-purple-700 rounded-lg">
                            <Sparkles className="w-5 h-5" />
                        </div>
                        <div>
                            <h2 className="text-lg font-bold text-gray-800">
                                סריקת מונים באמצעות AI — {tabLabel} ({monthLabel})
                            </h2>
                            <p className="text-xs text-gray-500">
                                העלאת תמונות מונים, זיהוי אוטומטי והזנה בשלבים לטבלה
                            </p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        {stage === 'review' && totalDurationMs !== null && (
                            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 bg-purple-50 text-purple-700 border border-purple-200 rounded-full text-xs font-medium">
                                <Clock className="w-3.5 h-3.5" />
                                משך סריקה: {formatDuration(totalDurationMs)}
                            </span>
                        )}
                        <button
                            onClick={handleMinimizeOrClose}
                            className="p-1.5 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors"
                            title={stagedItems.length > 0 ? 'מזער וחזור לטבלה (העבודה תישמר)' : 'סגור'}
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                {/* Error / Completion Banners */}
                {error && (
                    <div className="mx-5 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-sm text-red-700">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{error}</span>
                    </div>
                )}

                {completionBanner && stage === 'upload' && (
                    <div className="mx-5 mt-4 p-3 bg-green-50 border border-green-200 rounded-lg flex items-center gap-2 text-sm text-green-800 font-medium">
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-green-600" />
                        <span>{completionBanner}</span>
                    </div>
                )}

                {/* Body */}
                <div className="flex-1 overflow-y-auto p-5">
                    {stage === 'upload' && (
                        <div className="space-y-4">
                            {savedCheckpointCount > 0 && (
                                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-2 text-sm text-amber-800">
                                        <RotateCcw className="w-4 h-4 shrink-0" />
                                        <span>
                                            נמצאו {savedCheckpointCount} תוצאות סריקה קודמות לחודש זה שלא הוחלו.
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button
                                            onClick={handleRestoreCheckpoint}
                                            className="px-3 py-1.5 bg-amber-600 text-white text-xs font-semibold rounded-md hover:bg-amber-700"
                                        >
                                            טען תוצאות קודמות
                                        </button>
                                        <button
                                            onClick={clearCheckpoint}
                                            className="px-2.5 py-1.5 text-xs text-amber-700 hover:underline"
                                        >
                                            מחק
                                        </button>
                                    </div>
                                </div>
                            )}

                            <div
                                onDrop={handleDrop}
                                onDragOver={e => e.preventDefault()}
                                onClick={() => fileInputRef.current?.click()}
                                className="border-2 border-dashed border-gray-300 hover:border-purple-400 hover:bg-purple-50/30 rounded-xl p-10 text-center cursor-pointer transition-colors"
                            >
                                <Upload className="w-10 h-10 text-purple-500 mx-auto mb-3" />
                                <p className="text-base font-semibold text-gray-700">
                                    גרור תמונות מונים לכאן או לחץ לבחירה
                                </p>
                                <p className="text-xs text-gray-500 mt-1">
                                    ניתן לבחור עד ~160 תמונות בבת אחת. התמונות נדחסות אוטומטית בדפדפן ואינן נשמרות במסד הנתונים.
                                </p>
                                <input
                                    ref={fileInputRef}
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    className="hidden"
                                    onChange={e => handleFilesSelected(e.target.files)}
                                />
                            </div>

                            {selectedFiles.length > 0 && (
                                <div className="bg-gray-50 rounded-lg p-4 border border-gray-200 flex flex-wrap items-center justify-between gap-3">
                                    <div>
                                        <p className="text-sm font-bold text-gray-800">
                                            נבחרו {selectedFiles.length} תמונות
                                        </p>
                                        <p className="text-xs text-gray-500">
                                            לדוגמה: {selectedFiles.slice(0, 3).map(f => f.name).join(', ')}
                                            {selectedFiles.length > 3 ? ` ועוד ${selectedFiles.length - 3}...` : ''}
                                        </p>
                                    </div>
                                    <button
                                        onClick={() => setSelectedFiles([])}
                                        className="text-xs text-red-600 hover:underline font-medium"
                                    >
                                        נקה בחירה
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {stage === 'processing' && (
                        <div className="py-16 flex flex-col items-center justify-center text-center space-y-5">
                            <Loader2 className="w-12 h-12 text-purple-600 animate-spin" />
                            <div className="space-y-1">
                                <p className="text-lg font-bold text-gray-800">{phaseLabel}</p>
                                <p className="text-sm text-gray-500">
                                    {progressCurrent} מתוך {progressTotal} תמונות
                                </p>
                            </div>
                            <div className="w-full max-w-md bg-gray-200 rounded-full h-3 overflow-hidden">
                                <div
                                    className="bg-purple-600 h-full transition-all duration-300"
                                    style={{
                                        width: `${progressTotal > 0 ? Math.round((progressCurrent / progressTotal) * 100) : 0}%`
                                    }}
                                />
                            </div>
                            <div className="flex flex-wrap items-center justify-center gap-4 text-xs text-gray-600">
                                <span className="inline-flex items-center gap-1.5 bg-gray-100 px-3 py-1.5 rounded-full font-mono">
                                    <Clock className="w-3.5 h-3.5 text-purple-600" />
                                    זמן שחלף: {formatDuration(elapsedMs)}
                                </span>
                                {etaMs !== null && (
                                    <span className="inline-flex items-center gap-1.5 bg-purple-50 text-purple-700 px-3 py-1.5 rounded-full font-mono">
                                        משוער לסיום: ~{formatDuration(etaMs)}
                                    </span>
                                )}
                            </div>
                            <button
                                onClick={handleAbortProcessing}
                                className="px-4 py-2 text-sm font-medium text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition-colors"
                            >
                                עצור והצג תוצאות שהתקבלו עד כה
                            </button>
                        </div>
                    )}

                    {stage === 'review' && (
                        <div className="space-y-4">
                            {/* Bucket Filter Tabs */}
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        onClick={() => setBucketFilter('all')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                                            bucketFilter === 'all'
                                                ? 'bg-gray-800 text-white border-gray-800'
                                                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
                                        }`}
                                    >
                                        הכל ({stagedItems.length})
                                    </button>
                                    <button
                                        onClick={() => setBucketFilter('ready')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 transition-colors ${
                                            bucketFilter === 'ready'
                                                ? 'bg-green-600 text-white border-green-600'
                                                : 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100'
                                        }`}
                                    >
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        מוכן להזנה ({bucketCounts.ready})
                                    </button>
                                    <button
                                        onClick={() => setBucketFilter('review')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 transition-colors ${
                                            bucketFilter === 'review'
                                                ? 'bg-amber-500 text-white border-amber-500'
                                                : 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                                        }`}
                                    >
                                        <AlertTriangle className="w-3.5 h-3.5" />
                                        דורש בדיקה ({bucketCounts.review})
                                    </button>
                                    <button
                                        onClick={() => setBucketFilter('unmatched')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold border flex items-center gap-1.5 transition-colors ${
                                            bucketFilter === 'unmatched'
                                                ? 'bg-red-600 text-white border-red-600'
                                                : 'bg-red-50 text-red-700 border-red-200 hover:bg-red-100'
                                        }`}
                                    >
                                        <XCircle className="w-3.5 h-3.5" />
                                        לא זוהה ({bucketCounts.unmatched})
                                    </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                    {failedItems.length > 0 && (
                                        <button
                                            onClick={handleRetryFailed}
                                            className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-bold flex items-center gap-1.5 shadow-sm transition-colors"
                                        >
                                            <RefreshCw className="w-3.5 h-3.5" />
                                            נסה שוב {failedItems.length} שנכשלו
                                        </button>
                                    )}
                                    <button
                                        onClick={() => handleSelectAllInView(true)}
                                        className="px-2.5 py-1 text-blue-600 hover:bg-blue-50 rounded font-medium"
                                    >
                                        סמן הכל בתצוגה
                                    </button>
                                    <button
                                        onClick={() => handleSelectAllInView(false)}
                                        className="px-2.5 py-1 text-gray-600 hover:bg-gray-100 rounded font-medium"
                                    >
                                        בטל סימון
                                    </button>
                                </div>
                            </div>

                            {/* Review List */}
                            <div className="space-y-2.5">
                                {visibleItems.length === 0 ? (
                                    <div className="text-center py-10 text-sm text-gray-500 bg-gray-50 rounded-lg">
                                        אין פריטים בקטגוריה זו.
                                    </div>
                                ) : (
                                    visibleItems.map(item => {
                                        const searchQuery = (consumerSearch[item.imageId] || '').toLowerCase();
                                        const filteredOptions = searchQuery
                                            ? activeConsumers.filter(
                                                  c =>
                                                      c.name.toLowerCase().includes(searchQuery) ||
                                                      c.meter_number.toLowerCase().includes(searchQuery) ||
                                                      c.serial_number.toLowerCase().includes(searchQuery) ||
                                                      c.house_number.toLowerCase().includes(searchQuery)
                                              )
                                            : activeConsumers;

                                        return (
                                            <div
                                                key={item.imageId}
                                                className={`p-3 rounded-lg border flex flex-col md:flex-row items-start md:items-center gap-3 ${
                                                    item.bucket === 'ready'
                                                        ? 'border-green-200 bg-green-50/30'
                                                        : item.bucket === 'review'
                                                          ? 'border-amber-200 bg-amber-50/30'
                                                          : 'border-red-200 bg-red-50/30'
                                                }`}
                                            >
                                                {/* Checkbox + Thumbnail */}
                                                <div className="flex items-center gap-3 shrink-0">
                                                    <input
                                                        type="checkbox"
                                                        checked={item.selected}
                                                        disabled={!item.matchedConsumer || item.reading === null}
                                                        onChange={e =>
                                                            updateStagedItem(item.imageId, prev => ({
                                                                ...prev,
                                                                selected: e.target.checked
                                                            }))
                                                        }
                                                        className="w-4 h-4 accent-purple-600 cursor-pointer disabled:opacity-40"
                                                    />
                                                    {item.previewUrl ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => setZoomedItem(item)}
                                                            className="relative group w-16 h-16 rounded-md overflow-hidden border border-gray-200 bg-gray-100 shrink-0"
                                                            title="לחץ להגדלה"
                                                        >
                                                            <img
                                                                src={item.previewUrl}
                                                                alt={item.fileName}
                                                                className="w-full h-full object-cover"
                                                            />
                                                            <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                                                <ZoomIn className="w-4 h-4 text-white" />
                                                            </div>
                                                        </button>
                                                    ) : (
                                                        <div className="w-16 h-16 rounded-md border border-dashed border-gray-300 bg-gray-50 flex items-center justify-center text-[10px] text-gray-400 text-center p-1">
                                                            ללא תצוגה
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Consumer Info / Picker */}
                                                <div className="flex-1 min-w-0 space-y-1.5 w-full">
                                                    {item.matchedConsumer ? (
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="font-bold text-sm text-gray-800">
                                                                {item.matchedConsumer.name}
                                                            </span>
                                                            <span className="text-xs px-2 py-0.5 bg-white border border-gray-200 rounded text-gray-600">
                                                                מונה: {item.matchedConsumer.meter_number}
                                                            </span>
                                                            <span className="text-xs text-gray-500">
                                                                בית {item.matchedConsumer.house_number}
                                                            </span>
                                                        </div>
                                                    ) : (
                                                        <div className="flex flex-col sm:flex-row gap-2">
                                                            <input
                                                                type="text"
                                                                placeholder="סנן צרכן (שם / מונה / בית)..."
                                                                value={consumerSearch[item.imageId] || ''}
                                                                onChange={e =>
                                                                    setConsumerSearch(prev => ({
                                                                        ...prev,
                                                                        [item.imageId]: e.target.value
                                                                    }))
                                                                }
                                                                className="px-2.5 py-1 text-xs border border-gray-300 rounded-md bg-white w-full sm:w-48"
                                                            />
                                                            <select
                                                                value=""
                                                                onChange={e =>
                                                                    handleAssignConsumer(item.imageId, e.target.value)
                                                                }
                                                                className="px-2.5 py-1 text-xs border border-gray-300 rounded-md bg-white flex-1"
                                                            >
                                                                <option value="">-- שייך לצרכן ידנית --</option>
                                                                {filteredOptions.map(c => (
                                                                    <option key={c.id} value={c.id}>
                                                                        {c.name} | מונה {c.meter_number} | בית {c.house_number}
                                                                    </option>
                                                                ))}
                                                            </select>
                                                        </div>
                                                    )}

                                                    <div className="text-xs text-gray-500 flex flex-wrap gap-x-3 gap-y-1">
                                                        <span>קובץ: {item.fileName}</span>
                                                        {item.extractedMeterNumber && (
                                                            <span>זוהה מונה: {item.extractedMeterNumber}</span>
                                                        )}
                                                        {item.notes && (
                                                            <span className="text-purple-700">הערת AI: {item.notes}</span>
                                                        )}
                                                    </div>

                                                    {(item.reasons.length > 0 || item.infoNotice) && (
                                                        <div className="flex flex-wrap gap-1.5">
                                                            {item.infoNotice && (
                                                                <span className="text-[11px] px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-700 font-medium">
                                                                    {item.infoNotice}
                                                                </span>
                                                            )}
                                                            {item.reasons.map((reason, idx) => (
                                                                <span
                                                                    key={idx}
                                                                    className="text-[11px] px-2 py-0.5 rounded bg-white/80 border border-amber-300 text-amber-800 font-medium"
                                                                >
                                                                    {reason}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Reading Input, Consumption Preview & Skip */}
                                                <div className="flex items-center gap-2.5 shrink-0 self-end md:self-center">
                                                    <div className="text-left">
                                                        <label className="block text-[10px] text-gray-500 mb-0.5">
                                                            קריאה קודמת: {item.prevReading ?? '-'}
                                                        </label>
                                                        <input
                                                            type="number"
                                                            min={0}
                                                            value={item.reading ?? ''}
                                                            onChange={e =>
                                                                handleReadingChange(item.imageId, e.target.value)
                                                            }
                                                            placeholder="קריאה"
                                                            className="w-28 px-2.5 py-1.5 text-sm font-bold border border-gray-300 rounded-md bg-white focus:ring-2 focus:ring-purple-500 outline-none text-left"
                                                            dir="ltr"
                                                        />
                                                    </div>
                                                    <div className="w-16 text-center bg-white border border-gray-200 rounded-md py-1.5 px-1">
                                                        <div className="text-[10px] text-gray-400">צריכה</div>
                                                        <div className="text-xs font-bold text-gray-800">
                                                            {item.estimatedConsumption ?? '-'}
                                                        </div>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleSkipItem(item.imageId)}
                                                        className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                                                        title="דלג והסר תמונה זו מהרשימה"
                                                    >
                                                        <Trash2 className="w-4 h-4" />
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div className="px-5 py-3.5 border-t border-gray-100 bg-gray-50 flex flex-wrap items-center justify-between gap-3">
                    <button
                        onClick={handleMinimizeOrClose}
                        className="px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-200/70 rounded-lg transition-colors"
                    >
                        {stagedItems.length > 0 ? 'מזער וחזור לטבלה' : 'סגור'}
                    </button>

                    {stage === 'upload' && (
                        <button
                            onClick={handleStartProcessing}
                            disabled={selectedFiles.length === 0}
                            className="px-5 py-2 bg-purple-600 hover:bg-purple-700 disabled:bg-gray-300 text-white text-sm font-bold rounded-lg flex items-center gap-2 transition-colors"
                        >
                            <Sparkles className="w-4 h-4" />
                            התחל פענוח ({selectedFiles.length})
                        </button>
                    )}

                    {stage === 'review' && (
                        <div className="flex items-center gap-2">
                            <button
                                onClick={handleCancelJob}
                                className="px-3.5 py-2 text-xs font-medium text-red-600 border border-red-200 bg-red-50/50 rounded-lg hover:bg-red-100 transition-colors"
                            >
                                בטל סריקה נוכחית
                            </button>
                            <button
                                onClick={handleApplyApproved}
                                disabled={bucketCounts.selected === 0}
                                className="px-5 py-2 bg-green-600 hover:bg-green-700 disabled:bg-gray-300 text-white text-sm font-bold rounded-lg flex items-center gap-2 transition-colors"
                            >
                                <Check className="w-4 h-4" />
                                החל {bucketCounts.selected} קריאות ({stagedItems.length} נותרו)
                            </button>
                        </div>
                    )}
                </div>
            </div>

            {/* Lightbox for zoomed photo */}
            {zoomedItem && zoomedItem.previewUrl && (
                <div
                    onClick={() => setZoomedItem(null)}
                    className="fixed inset-0 bg-black/80 z-[60] flex flex-col items-center justify-center p-4"
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        className="relative max-w-3xl max-h-[85vh] bg-white rounded-xl overflow-hidden shadow-2xl"
                    >
                        <button
                            onClick={() => setZoomedItem(null)}
                            className="absolute top-3 left-3 p-1.5 bg-black/60 text-white rounded-full hover:bg-black/80"
                        >
                            <X className="w-5 h-5" />
                        </button>
                        <img
                            src={zoomedItem.previewUrl}
                            alt={zoomedItem.fileName}
                            className="max-h-[75vh] w-auto object-contain mx-auto"
                        />
                        <div className="p-3 bg-gray-900 text-white text-xs flex flex-wrap justify-between gap-2">
                            <span>{zoomedItem.fileName}</span>
                            <span>
                                מונה מזוהה: {zoomedItem.extractedMeterNumber ?? '-'} | קריאה: {zoomedItem.reading ?? '-'}
                            </span>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
