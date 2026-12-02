import React, { useState, useEffect, useMemo, useRef } from 'react';
import { getConsumers, Consumer, saveBatchReadings, addConsumer, sealMonth, isMonthSealed } from '../services/db';
import { Save, Search, Download, Plus, X, Loader, Filter, CheckCircle, AlertTriangle, Printer, Sparkles } from 'lucide-react';
import { AiMeterImportModal } from '../components/AiMeterImportModal';

interface DeviationEntry {
    consumer: Consumer;
    prevMonthConsumption: number;
    currentReading: number;
    currentConsumption: number;
    prevMonthDeviationType: 'higher';
    prevMonthDiffPercent: number;
    lastYearConsumption: number | null;
    lastYearDeviationType: 'higher' | 'normal' | null;
    lastYearDiffPercent: number | null;
}

export const BatchEntry: React.FC = () => {
    // Current Month/Year selection
    const now = new Date();
    const [month, setMonth] = useState(now.getMonth() + 1); // 1-12
    const [year, setYear] = useState(now.getFullYear() % 100); // 25

    // Data & Search
    const [consumers, setConsumers] = useState<Consumer[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [readings, setReadings] = useState<Record<string, number>>({});
    // Dirty tracking: store IDs of changed records
    const [dirty, setDirty] = useState<Set<string>>(new Set());
    const [loading, setLoading] = useState(false);
    const [activeTab, setActiveTab] = useState<'water' | 'electricity'>('water');

    // New Consumer Modal State
    const [isAddModalOpen, setIsAddModalOpen] = useState(false);
    const [isSubmittingConsumer, setIsSubmittingConsumer] = useState(false);
    const [newConsumer, setNewConsumer] = useState({
        name: '',
        serial_number: '',
        meter_number: '',
        house_number: '',
        type: activeTab
    });

    // Sticky Missing Filter State
    const [missingFilterActive, setMissingFilterActive] = useState(false);
    const [missingInitialIds, setMissingInitialIds] = useState<Set<string>>(new Set());

    // Seal State
    const [isSealed, setIsSealed] = useState(false);
    const [isSealing, setIsSealing] = useState(false);
    const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);

    // Deviations Modal State
    const [isDeviationsModalOpen, setIsDeviationsModalOpen] = useState(false);

    // AI Meter Import Modal State
    const [isAiImportOpen, setIsAiImportOpen] = useState(false);
    const [aiPendingCount, setAiPendingCount] = useState(0);

    const handleApplyAiReadings = (entries: Record<string, number>) => {
        if (isSealed) return;
        const entryIds = Object.keys(entries);
        if (entryIds.length === 0) return;

        setReadings(prev => ({
            ...prev,
            ...entries
        }));
        setDirty(prev => {
            const next = new Set(prev);
            entryIds.forEach(id => next.add(id));
            return next;
        });
    };

    // Auto-save State
    const [autoSaveTick, setAutoSaveTick] = useState(Date.now());

    const targetKey = `${month.toString().padStart(2, '0')}_${year}`;

    // Calculate previous key (Month - 1)
    const prevKey = useMemo(() => {
        let m = month - 1;
        let y = year;
        if (m === 0) {
            m = 12;
            y = y - 1;
        }
        return `${m.toString().padStart(2, '0')}_${y}`;
    }, [month, year]);

    // Keep live refs to prevent stale closure issues in async callbacks (auto-save / loadData / unmount)
    const readingsRef = useRef(readings);
    const dirtyRef = useRef(dirty);
    const targetKeyRef = useRef(targetKey);
    const consumersRef = useRef(consumers);
    const isSealedRef = useRef(isSealed);
    const prevKeyRef = useRef(prevKey);
    useEffect(() => { readingsRef.current = readings; }, [readings]);
    useEffect(() => { dirtyRef.current = dirty; }, [dirty]);
    useEffect(() => { targetKeyRef.current = targetKey; }, [targetKey]);
    useEffect(() => { consumersRef.current = consumers; }, [consumers]);
    useEffect(() => { isSealedRef.current = isSealed; }, [isSealed]);
    useEffect(() => { prevKeyRef.current = prevKey; }, [prevKey]);

    // Auto-save on component unmount (navigating away from page)
    useEffect(() => {
        return () => {
            if (dirtyRef.current.size > 0 && !isSealedRef.current) {
                const dirtyIds = Array.from(dirtyRef.current);
                const snapshotValues: Record<string, number | undefined> = {};
                dirtyIds.forEach(id => {
                    snapshotValues[id] = readingsRef.current[id];
                });

                const updates = dirtyIds.map(id => {
                    const val = snapshotValues[id];
                    const c = consumersRef.current.find(x => x.id === id);
                    let cons = 0;
                    if (c && val !== undefined) {
                        const prev = c.readings[prevKeyRef.current] || 0;
                        const diff = val - prev;
                        cons = diff < 0 ? 0 : diff;
                    }

                    return { consumerId: id, reading: val || 0, consumption: cons };
                });

                saveBatchReadings(targetKeyRef.current, updates).catch(e => {
                    console.error('Failed to auto-save on unmount:', e);
                });
            }
        };
    }, []);

    // Calculate previous-previous key (Month - 2) for Previous Consumption calc
    const prevPrevKey = useMemo(() => {
        let m = month - 2;
        let y = year;
        if (m <= 0) {
            m += 12;
            y -= 1;
        }
        return `${m.toString().padStart(2, '0')}_${y}`;
    }, [month, year]);

    // Same Month Last Year
    const lastYearKey = useMemo(() => {
        const m = month;
        const y = year - 1;
        return `${m.toString().padStart(2, '0')}_${y}`;
    }, [month, year]);

    // Previous Month Last Year (for consumption calc)
    const prevLastYearKey = useMemo(() => {
        let m = month - 1;
        let y = year - 1;
        if (m === 0) {
            m = 12;
            y = y - 1;
        }
        return `${m.toString().padStart(2, '0')}_${y}`;
    }, [month, year]);



    useEffect(() => {
        loadData(true);
    }, [targetKey, activeTab]);

    const loadData = async (resetDirty = false) => {
        setLoading(true);
        try {
            const sealed = await isMonthSealed(targetKey, activeTab);
            setIsSealed(sealed);

            const data = await getConsumers();
            // Sort numerically by serial number
            data.sort((a, b) => parseInt(a.serial_number) - parseInt(b.serial_number));
            setConsumers(data);

            // Pre-fill existing readings for this month if any
            const existing: Record<string, number> = {};
            data.forEach(c => {
                if (c.readings[targetKey] !== undefined) {
                    existing[c.id] = c.readings[targetKey];
                }
            });

            if (resetDirty) {
                setReadings(existing);
                setDirty(new Set());
            } else {
                // Merge DB readings with current unsaved local edits
                setReadings(prev => {
                    const merged = { ...existing };
                    dirtyRef.current.forEach(id => {
                        if (prev[id] !== undefined) {
                            merged[id] = prev[id];
                        } else {
                            delete merged[id];
                        }
                    });
                    return merged;
                });
            }

            // Reset sticky filter initial IDs if filter is active, so it re-evaluates missing rows
            if (missingFilterActive) {
                const missingIds = new Set<string>();
                data.forEach(c => {
                    if (existing[c.id] === undefined) {
                        missingIds.add(c.id);
                    }
                });
                setMissingInitialIds(missingIds);
            }
        } catch (error) {
            console.error("Failed to load", error);
        } finally {
            setLoading(false);
        }
    };

    // Auto-save Timer
    useEffect(() => {
        const intervalId = setInterval(() => {
            setAutoSaveTick(Date.now());
        }, 10000);
        return () => clearInterval(intervalId);
    }, []);

    // Auto-save Execution
    useEffect(() => {
        if (dirty.size > 0 && !loading && !isSealed) {
            handleSave(true); // Silent save
        }
    }, [autoSaveTick, isSealed]);

    const handleReadingChange = (id: string, value: string) => {
        const val = parseInt(value, 10);
        if (!isNaN(val)) {
            setReadings(prev => ({ ...prev, [id]: val }));
            // Mark as dirty
            setDirty(prev => new Set(prev).add(id));
        } else {
            // Handle empty
            setReadings(prev => {
                const next = { ...prev };
                delete next[id];
                return next;
            });
            // If cleared, still mark as dirty so we can remove/update logic if needed (though DB expects number)
            setDirty(prev => new Set(prev).add(id));
        }
    };

    const calculateConsumption = (c: Consumer) => {
        const current = readings[c.id];
        if (current === undefined) return null;

        const prev = c.readings[prevKey] || 0;
        const diff = current - prev;
        return diff < 0 ? 0 : diff;
    };

    const handleSealMonth = async () => {
        setIsSealing(true);
        try {
            if (dirty.size > 0) {
                const saved = await handleSave(true);
                if (!saved) {
                    setIsSealing(false);
                    return;
                }
            }

            await sealMonth(targetKey, activeTab);
            setIsSealed(true);
            setIsConfirmModalOpen(false);
        } catch (error) {
            console.error(error);
            alert('שגיאה בחתימת החודש');
        } finally {
            setIsSealing(false);
        }
    };

    const handleSave = async (silent = false, skipReload = false) => {
        if (isSealedRef.current) return false;

        const dirtyIds = Array.from(dirtyRef.current);

        // If no changes, just reload or do nothing
        if (dirtyIds.length === 0) {
            if (!silent) alert('לא בוצעו שינויים לשמירה');
            if (!skipReload) await loadData(false); // Reload to get latest data from other users
            return true;
        }

        if (!silent && !confirm(`האם לשמור ${dirtyIds.length} שינויים עבור ${targetKey}?`)) return false;

        // Snapshot values being saved to DB
        const snapshotValues: Record<string, number | undefined> = {};
        dirtyIds.forEach(id => {
            snapshotValues[id] = readingsRef.current[id];
        });

        setLoading(true);
        try {
            // Only prepare updates for dirty records
            const updates = dirtyIds.map(id => {
                const val = snapshotValues[id];
                const c = consumersRef.current.find(x => x.id === id)!;
                // Recalculate consumption based on the new reading
                const cons = calculateConsumption(c) ?? 0;

                return { consumerId: id, reading: val || 0, consumption: cons };
            });

            await saveBatchReadings(targetKeyRef.current, updates);

            if (!silent) alert('הנתונים נשמרו בהצלחה');

            // Clear dirty flags only for IDs whose current reading matches what was saved.
            // If the user edited a field while saveBatchReadings was in flight, it remains dirty!
            setDirty(prev => {
                const nextDirty = new Set(prev);
                dirtyIds.forEach(id => {
                    if (readingsRef.current[id] === snapshotValues[id]) {
                        nextDirty.delete(id);
                    }
                });
                return nextDirty;
            });

            // Reload data to reflect our changes AND fetch any updates from other users, preserving unsaved edits
            if (!skipReload) {
                await loadData(false);
            }
            return true;
        } catch (e) {
            console.error(e);
            alert('שגיאה בשמירה');
            return false;
        } finally {
            setLoading(false);
        }
    };

    const handleTabChange = async (newTab: 'water' | 'electricity') => {
        if (newTab === activeTab) return;
        if (dirtyRef.current.size > 0 && !isSealedRef.current) {
            const saved = await handleSave(true, true);
            if (!saved) return;
        }
        setActiveTab(newTab);
    };

    const handleMonthChange = async (newMonth: number) => {
        if (newMonth === month) return;
        if (dirtyRef.current.size > 0 && !isSealedRef.current) {
            const saved = await handleSave(true, true);
            if (!saved) return;
        }
        setMonth(newMonth);
    };

    const handleYearChange = async (newYear: number) => {
        if (newYear === year) return;
        if (dirtyRef.current.size > 0 && !isSealedRef.current) {
            const saved = await handleSave(true, true);
            if (!saved) return;
        }
        setYear(newYear);
    };

    const handleAddConsumer = async (e: React.FormEvent) => {
        e.preventDefault();
        setIsSubmittingConsumer(true);
        try {
            // Calculate next serial number safely, filtered by type
            const typeConsumers = consumers.filter(c => (c.type || 'water') === activeTab);
            const maxSerial = Math.max(...typeConsumers.map(c => parseInt(c.serial_number) || 0), 0);
            const nextSerial = (maxSerial + 1).toString();

            await addConsumer({
                ...newConsumer,
                serial_number: nextSerial,
                note: '',
                type: activeTab
            });
            setIsAddModalOpen(false);
            setNewConsumer({ name: '', serial_number: '', meter_number: '', house_number: '', type: activeTab });
            alert(`צרכן נוסף בהצלחה (מספר סידורי: ${nextSerial})`);
            loadData();
        } catch (error) {
            console.error(error);
            alert('שגיאה בהוספת צרכן');
        } finally {
            setIsSubmittingConsumer(false);
        }
    };

    const tabConsumers = useMemo(() => consumers.filter(c => (c.type || 'water') === activeTab), [consumers, activeTab]);
    const totalCount = tabConsumers.length;
    const filledCount = tabConsumers.filter(c => readings[c.id] !== undefined).length;

    // Calculate Water Consumption Deviations (>30% higher vs previous month)
    const deviationsList = useMemo(() => {
        if (activeTab !== 'water') return [];

        const list: DeviationEntry[] = [];

        tabConsumers.forEach(c => {
            const currentReading = readings[c.id];
            if (currentReading === undefined) return;

            const currentConsumption = calculateConsumption(c);
            if (currentConsumption === null) return;

            const prevReading = c.readings[prevKey];
            const prevPrevReading = c.readings[prevPrevKey];

            // If there is no last month consumption baseline, skip entry
            if (prevReading === undefined || prevPrevReading === undefined) return;

            const prevMonthConsumption = prevReading - prevPrevReading;
            if (prevMonthConsumption <= 0) return;

            const higherThreshold = prevMonthConsumption * 1.3;

            let prevMonthDeviationType: 'higher' | null = null;
            if (currentConsumption > higherThreshold) {
                prevMonthDeviationType = 'higher';
            }

            if (!prevMonthDeviationType) return;

            const prevMonthDiffPercent = Math.round(((currentConsumption - prevMonthConsumption) / prevMonthConsumption) * 100);

            // Same Month Last Year
            const lastYearReading = c.readings[lastYearKey];
            const prevLastYearReading = c.readings[prevLastYearKey];

            let lastYearConsumption: number | null = null;
            let lastYearDeviationType: 'higher' | 'normal' | null = null;
            let lastYearDiffPercent: number | null = null;

            if (lastYearReading !== undefined && prevLastYearReading !== undefined) {
                const lyCons = lastYearReading - prevLastYearReading;
                lastYearConsumption = lyCons < 0 ? 0 : lyCons;

                if (lastYearConsumption > 0) {
                    if (currentConsumption > lastYearConsumption * 1.3) {
                        lastYearDeviationType = 'higher';
                    } else {
                        lastYearDeviationType = 'normal';
                    }
                    lastYearDiffPercent = Math.round(((currentConsumption - lastYearConsumption) / lastYearConsumption) * 100);
                } else {
                    lastYearDeviationType = 'normal';
                }
            }

            list.push({
                consumer: c,
                prevMonthConsumption,
                currentReading,
                currentConsumption,
                prevMonthDeviationType,
                prevMonthDiffPercent,
                lastYearConsumption,
                lastYearDeviationType,
                lastYearDiffPercent
            });
        });

        return list;
    }, [tabConsumers, readings, prevKey, prevPrevKey, lastYearKey, prevLastYearKey, activeTab]);

    const handlePrintDeviations = () => {
        window.print();
    };

    const filteredConsumers = useMemo(() => {
        let result = consumers;

        // Filter by Search
        if (searchTerm) {
            const lower = searchTerm.toLowerCase();
            result = result.filter(c =>
                c.name.toLowerCase().includes(lower) ||
                c.meter_number.includes(lower) ||
                c.serial_number.includes(lower)
            );
        }

        // Filter by Tab Type (Water/Electricity)
        result = result.filter(c => (c.type || 'water') === activeTab);

        // Filter by Missing Readings (Sticky)
        if (missingFilterActive) {
            result = result.filter(c => missingInitialIds.has(c.id));
        }

        return result;
    }, [consumers, searchTerm, missingFilterActive, missingInitialIds, activeTab]);

    const handleToggleMissingFilter = () => {
        if (missingFilterActive) {
            // Turn off
            setMissingFilterActive(false);
            setMissingInitialIds(new Set());
        } else {
            // Turn on - capture current missing IDs
            const currentMissing = new Set<string>();
            consumers.forEach(c => {
                if (readings[c.id] === undefined) {
                    currentMissing.add(c.id);
                }
            });
            setMissingInitialIds(currentMissing);
            setMissingFilterActive(true);
        }
    };

    const handleExport = async () => {
        if (confirm("האם ברצונך לשמור את השינויים לפני הייצוא?")) {
            const saved = await handleSave(true); // silent save
            if (!saved) return; // Abort if save failed
        }

        // Generate CSV
        const headers = ["מספר סידורי", "שם", "מונה", "קריאה קודמת", "צריכה קודמת", "קריאה נוכחית", "צריכה"];
        const rows = filteredConsumers.map(c => {
            const prev = c.readings[prevKey] || 0;
            const prevPrev = c.readings[prevPrevKey] || 0;
            const prevCons = prev - prevPrev > 0 ? prev - prevPrev : 0;

            const current = readings[c.id] || 0;
            const consumption = readings[c.id] !== undefined ? calculateConsumption(c) || 0 : 0;

            return [
                c.serial_number,
                `"${c.name}"`, // Quote name to handle commas
                c.meter_number,
                prev,
                prevCons,
                current,
                consumption
            ].join(",");
        });

        const csvContent = "\uFEFF" + [headers.join(","), ...rows].join("\n");
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.setAttribute("href", url);
        link.setAttribute("download", `water_readings_${targetKey}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    return (
        <div className="space-y-6 relative w-full">
            {/* Tab Navigation */}
            <div className="flex border-b border-gray-200">
                <button
                    onClick={() => handleTabChange('water')}
                    className={`px-6 py-3 text-sm font-bold transition-colors border-b-2 ${activeTab === 'water' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                >
                    מים
                </button>
                <button
                    onClick={() => handleTabChange('electricity')}
                    className={`px-6 py-3 text-sm font-bold transition-colors border-b-2 ${activeTab === 'electricity' ? 'border-primary text-primary' : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                >
                    חשמל
                </button>
            </div>

            <header className="flex flex-col lg:flex-row justify-between items-start lg:items-center bg-white p-3 md:p-4 md:rounded-lg shadow-sm border-y md:border border-gray-100 sticky top-[49px] lg:top-0 z-20 gap-4">
                <div className="flex flex-col gap-2 w-full lg:w-auto">
                    <div className="flex items-center justify-between lg:justify-start gap-4">
                        <h1 className="text-xl md:text-2xl font-bold text-gray-800">
                            הזנה חודשית - {activeTab === 'water' ? 'מים' : 'חשמל'}
                        </h1>
                        <div className="flex items-center gap-2 bg-blue-50 p-1.5 md:p-2 rounded-md">
                            <select value={month} onChange={e => handleMonthChange(Number(e.target.value))} className="bg-transparent font-bold text-blue-800 outline-none cursor-pointer text-sm md:text-base">
                                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                                    <option key={m} value={m}>{m}</option>
                                ))}
                            </select>
                            <span className="text-blue-400">/</span>
                            <select value={year} onChange={e => handleYearChange(Number(e.target.value))} className="bg-transparent font-bold text-blue-800 outline-none cursor-pointer text-sm md:text-base">
                                <option value={24}>2024</option>
                                <option value={25}>2025</option>
                                <option value={26}>2026</option>
                            </select>
                        </div>
                    </div>
                    {/* Progress Counter */}
                    <div className="text-sm font-medium text-gray-500 flex items-center gap-2">
                        הוזנו:
                        <span className={`px-2 py-0.5 rounded-full text-xs font-bold ${filledCount === totalCount ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-700'}`}>
                            {filledCount} / {totalCount}
                        </span>
                    </div>
                </div>

                {/* Legend for Asterisks - Centered */}
                <div className="hidden xl:flex flex-col justify-center gap-0.5 text-[11px] font-medium bg-gray-50/50 px-3 py-1.5 rounded-lg border border-gray-100 min-w-[150px]">
                    <div className="flex items-center gap-1.5">
                        <span className="text-green-500 text-base leading-none font-bold">*</span>
                        <span className="text-gray-600">חודש קודם</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                        <span className="text-purple-500 text-base leading-none font-bold">*</span>
                        <span className="text-gray-600">חודש מקביל אשתקד</span>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                    <button
                        onClick={() => setIsAddModalOpen(true)}
                        className="btn p-2 bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 shadow-sm"
                        title="הוסף רשומה"
                    >
                        <Plus className="w-5 h-5 text-green-600" />
                    </button>

                    <div className="flex-1 relative min-w-[140px]">
                        <Search className="absolute right-3 top-2.5 w-4 h-4 text-gray-400" />
                        <input
                            type="text"
                            placeholder="חפש..."
                            className="pr-9 pl-8 py-2 border rounded-md w-full focus:ring-2 focus:ring-primary outline-none transition-shadow text-sm"
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                        />
                        {searchTerm && (
                            <button
                                onClick={() => setSearchTerm('')}
                                className="absolute left-2 top-2 text-gray-400 hover:text-gray-600"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        )}
                    </div>

                    <button
                        onClick={handleToggleMissingFilter}
                        className={`btn p-2 border border-gray-200 shadow-sm transition-colors ${missingFilterActive ? 'bg-orange-100 text-orange-700 border-orange-300' : 'bg-white text-gray-700 hover:bg-gray-50'}`}
                        title="הצג רק שורות ללא קריאה"
                    >
                        <Filter className="w-5 h-5" />
                    </button>

                    <div className="flex gap-2">
                        <button
                            onClick={() => setIsAiImportOpen(true)}
                            disabled={isSealed}
                            className={`btn p-2 shadow-sm font-bold text-sm md:text-base px-3 md:px-4 rounded-md flex items-center gap-1.5 transition-colors ${
                                isSealed
                                    ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                                    : 'bg-purple-600 hover:bg-purple-700 text-white'
                            }`}
                            title={isSealed ? 'לא ניתן לסרוק - החודש חתום' : 'סריקת תמונות מונים באמצעות AI'}
                        >
                            <Sparkles className="w-4 h-4" />
                            <span className="hidden md:inline">
                                {aiPendingCount > 0 ? `AI סריקת מונים (${aiPendingCount} ממתינים)` : 'AI סריקת מונים'}
                            </span>
                            {aiPendingCount > 0 && (
                                <span className="md:hidden text-xs bg-white/20 px-1.5 py-0.5 rounded-full">
                                    {aiPendingCount}
                                </span>
                            )}
                        </button>
                        {activeTab === 'water' && (
                            <button
                                onClick={() => setIsDeviationsModalOpen(true)}
                                className="btn p-2 bg-amber-500 hover:bg-amber-600 text-white shadow-sm font-bold text-sm md:text-base px-3 md:px-4 rounded-md flex items-center gap-1.5 transition-colors"
                                title="בדוק חריגות צריכה (30% ומעלה)"
                            >
                                <AlertTriangle className="w-4 h-4" />
                                <span className="hidden md:inline">בדוק חריגות</span>
                            </button>
                        )}
                        <button
                            onClick={handleExport}
                            className="btn p-2 bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 shadow-sm"
                            title="ייצוא לאקסל"
                        >
                            <Download className="w-5 h-5 text-blue-600" />
                        </button>
                        {!isSealed ? (
                            <button
                                onClick={() => setIsConfirmModalOpen(true)}
                                className="btn p-2 bg-green-600 text-white hover:bg-green-700 shadow-sm font-bold text-sm md:text-base px-3 md:px-4 rounded-md flex items-center gap-1"
                                title="חתום חודש (לא ניתן יהיה לערוך יותר)"
                            >
                                <CheckCircle className="w-4 h-4" />
                                <span className="hidden md:inline">חתום חודש</span>
                            </button>
                        ) : (
                            <div className="flex items-center gap-1 bg-gray-100 text-gray-500 font-bold px-3 md:px-4 py-2 rounded-md border border-gray-200 text-sm md:text-base" title="חודש זה חתום ולא ניתן לעריכה">
                                <CheckCircle className="w-4 h-4" />
                                <span className="hidden md:inline">חודש חתום</span>
                            </div>
                        )}
                        <button
                            onClick={() => handleSave(false)}
                            disabled={loading || isSealed}
                            className={`btn p-2 shadow-lg ${isSealed ? 'bg-gray-300 text-gray-500 cursor-not-allowed hidden md:flex' : 'btn-primary shadow-blue-200'}`}
                            title={isSealed ? 'לא ניתן לשמור - החודש חתום' : 'שמור שינויים'}
                        >
                            {loading ? <Loader className="w-5 h-5 animate-spin" /> : <Save className="w-5 h-5" />}
                        </button>
                    </div>
                </div>
            </header >

            {/* Table Container - Mobile Full Bleed using negative margin */}
            <div className="bg-white md:rounded-lg shadow border-y md:border border-gray-200 overflow-hidden">
                <div className="overflow-auto max-h-[calc(100vh-210px)] md:max-h-[calc(100vh-190px)]">
                    <table className="w-full text-right min-w-[600px] md:min-w-[800px] border-separate border-spacing-0">
                        <thead className="bg-gray-50 text-gray-600 font-medium text-xs md:text-sm">
                            <tr>
                                {/* Sticky # Column - Hidden on Mobile */}
                                <th className="hidden md:table-cell p-2 md:p-3 w-16 sticky top-0 right-0 bg-gray-50 z-30 border-l border-b border-gray-200">#</th>
                                {/* Sticky Name Column - Mobile: Right-0, Desktop: Right-16 */}
                                <th className="p-2 md:p-3 sticky top-0 right-0 md:right-16 bg-gray-50 z-30 border-l border-b border-gray-200 w-[45vw] md:w-auto text-right">שם</th>
                                <th className="p-2 md:p-3 sticky top-0 bg-gray-50 z-20 border-b border-gray-200 whitespace-nowrap">מונה</th>
                                <th className="p-2 md:p-3 sticky top-0 bg-gray-50 z-20 border-b border-gray-200 text-center whitespace-nowrap">קודם ({prevKey.split('_')[0]})</th>
                                <th className="p-2 md:p-3 sticky top-0 bg-orange-100/90 text-orange-900 z-20 border-b border-gray-200 text-center whitespace-nowrap">צריכה קודמת</th>
                                <th className="p-2 md:p-3 sticky top-0 bg-green-100/90 text-green-900 z-20 border-b border-gray-200 text-center whitespace-nowrap">נוכחי ({targetKey.split('_')[0]})</th>
                                <th className="p-2 md:p-3 sticky top-0 bg-blue-100/90 text-blue-900 z-20 border-b border-gray-200 text-center whitespace-nowrap">צריכה</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 text-xs md:text-sm">
                            {filteredConsumers.map(c => {
                                const prev = c.readings[prevKey] || 0;
                                const prevPrev = c.readings[prevPrevKey] || 0;
                                const prevCons = prev - prevPrev;
                                const displayPrevCons = prevCons < 0 ? 0 : prevCons;

                                const curr = readings[c.id];
                                const calc = calculateConsumption(c);

                                // Alert Logic
                                // 1. Last Month Consumption
                                const lastMonthReading = c.readings[prevKey] || 0;
                                const lastMonthPrevReading = c.readings[prevPrevKey] || 0;
                                const lastMonthConsumption = lastMonthReading - lastMonthPrevReading;

                                // 2. Last Year Same Month Consumption
                                const lastYearReading = c.readings[lastYearKey] || 0;
                                const lastYearPrevReading = c.readings[prevLastYearKey] || 0;
                                const lastYearConsumption = lastYearReading - lastYearPrevReading;

                                const isHighVsLastMonth = calc !== null && lastMonthConsumption > 0 && calc > lastMonthConsumption * 1.3;
                                const isHighVsLastYear = calc !== null && lastYearConsumption > 0 && calc > lastYearConsumption * 1.3;

                                return (
                                    <tr key={c.id} className="hover:bg-gray-50 group">
                                        <td className="hidden md:table-cell p-2 md:p-3 text-gray-400 font-mono sticky right-0 bg-white group-hover:bg-gray-50 z-20 border-l border-gray-100 text-xs">{c.serial_number}</td>
                                        <td className="p-2 md:p-3 font-medium sticky right-0 md:right-16 bg-white group-hover:bg-gray-50 z-10 border-l border-gray-100 truncate max-w-[45vw] md:max-w-xs" title={c.name}>
                                            {c.name}
                                        </td>
                                        <td className="p-2 md:p-3 font-mono text-gray-600">{c.meter_number}</td>
                                        <td className="p-2 md:p-3 text-center text-gray-500 font-mono">
                                            {c.readings[prevKey] !== undefined ? prev.toLocaleString() : <span className="text-red-300 text-[10px]">חסר</span>}
                                        </td>
                                        <td className="p-2 md:p-3 text-center text-orange-600 font-mono bg-orange-50/20 font-medium">
                                            {displayPrevCons.toLocaleString()}
                                        </td>
                                        <td className="p-2 md:p-3 text-center bg-green-50/30">
                                            <input
                                                type="number"
                                                className={`w-20 md:w-24 text-center p-1 border rounded focus:ring-2 focus:ring-green-500 focus:border-green-500 font-bold bg-white text-base md:text-sm shadow-sm ${isSealed ? 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed' : 'border-green-200'}`}
                                                value={curr !== undefined ? curr : ''}
                                                onChange={e => handleReadingChange(c.id, e.target.value)}
                                                placeholder="..."
                                                disabled={isSealed}
                                            />
                                        </td>
                                        <td className="p-2 md:p-3 text-center bg-blue-50/30 font-bold text-blue-700 font-mono whitespace-nowrap">
                                            {calc !== null ? calc.toLocaleString() : '-'}
                                            {isHighVsLastMonth && (
                                                <span className="text-green-500 text-lg leading-none ml-1 align-middle" title={`חריגה של מעל 30% לעומת חודש שעבר (${lastMonthConsumption})`}>*</span>
                                            )}
                                            {isHighVsLastYear && (
                                                <span className="text-purple-500 text-lg leading-none ml-1 align-middle" title={`חריגה של מעל 30% לעומת אותו חודש שנה שעברה (${lastYearConsumption})`}>*</span>
                                            )}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div >

            {/* Add Consumer Modal - Fixed Mobile Layout & Auto Serial */}
            {
                isAddModalOpen && (
                    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
                        <div className="bg-white rounded-xl shadow-xl w-full max-w-xs sm:max-w-md p-4 sm:p-6 animate-in zoom-in-95 duration-200">
                            <div className="flex justify-between items-center mb-4 sm:mb-6">
                                <h2 className="text-lg sm:text-xl font-bold text-gray-800">הוספת צרכן {activeTab === 'water' ? 'מים' : 'חשמל'} חדש</h2>
                                <button onClick={() => setIsAddModalOpen(false)} className="text-gray-400 hover:text-red-500">
                                    <X className="w-5 h-5 sm:w-6 sm:h-6" />
                                </button>
                            </div>
                            <form onSubmit={handleAddConsumer} className="space-y-4">
                                <div className="bg-blue-50 p-3 rounded-md border border-blue-100 flex justify-between items-center">
                                    <span className="text-sm text-blue-800 font-medium">מספר סידורי אוטומטי:</span>
                                    <span className="text-lg font-bold text-blue-600 font-mono">
                                        {(Math.max(...consumers.filter(c => (c.type || 'water') === activeTab).map(c => parseInt(c.serial_number) || 0), 0) + 1)}
                                    </span>
                                </div>

                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-1">שם מלא</label>
                                    <input required type="text" className="w-full p-2 border rounded-md focus:ring-2 focus:ring-blue-500 outline-none" value={newConsumer.name} onChange={e => setNewConsumer({ ...newConsumer, name: e.target.value })} />
                                </div>

                                <div className="flex gap-4">
                                    <div className="flex-1">
                                        <label className="block text-sm font-medium text-gray-700 mb-1">מספר מונה</label>
                                        <input required type="text" className="w-full p-2 border rounded-md focus:ring-2 focus:ring-blue-500 outline-none" value={newConsumer.meter_number} onChange={e => setNewConsumer({ ...newConsumer, meter_number: e.target.value })} />
                                    </div>
                                    <div className="flex-1">
                                        <label className="block text-sm font-medium text-gray-700 mb-1">מספר בית</label>
                                        <input required type="text" className="w-full p-2 border rounded-md focus:ring-2 focus:ring-blue-500 outline-none" value={newConsumer.house_number} onChange={e => setNewConsumer({ ...newConsumer, house_number: e.target.value })} />
                                    </div>
                                </div>

                                <div className="pt-2 sm:pt-4 flex gap-3">
                                    <button type="button" onClick={() => setIsAddModalOpen(false)} className="flex-1 py-2 border rounded-md hover:bg-gray-50 text-gray-700 font-medium">ביטול</button>
                                    <button type="submit" disabled={isSubmittingConsumer} className="flex-1 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 font-medium shadow-sm disabled:opacity-50 disabled:cursor-not-allowed">
                                        {isSubmittingConsumer ? <Loader className="w-5 h-5 animate-spin mx-auto" /> : 'שמור'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                )
            }

            {/* Confirm Seal Modal */}
            {isConfirmModalOpen && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
                    <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 text-center animate-in zoom-in-95 duration-200">
                        <div className="mx-auto w-12 h-12 bg-green-100 text-green-600 rounded-full flex items-center justify-center mb-4">
                            <CheckCircle className="w-6 h-6" />
                        </div>
                        <h2 className="text-xl font-bold text-gray-800 mb-2">חתימת חודש</h2>
                        <p className="text-gray-600 mb-6 text-sm md:text-base">
                            האם אתה בטוח שברצונך לחתום את החודש?
                            <br />
                            <strong className="text-red-500">לא ניתן יהיה לערוך את הנתונים לאחר מכן.</strong>
                        </p>
                        <div className="flex gap-3 mt-4">
                            <button onClick={() => setIsConfirmModalOpen(false)} className="flex-1 py-2 border border-gray-200 rounded-md hover:bg-gray-50 text-gray-700 font-medium transition-colors">ביטול</button>
                            <button onClick={handleSealMonth} disabled={isSealing} className="flex-1 py-2 bg-green-600 text-white rounded-md hover:bg-green-700 font-medium shadow-sm disabled:opacity-50 transition-colors flex items-center justify-center">
                                {isSealing ? <Loader className="w-5 h-5 animate-spin" /> : 'אישור'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Deviations Modal */}
            {isDeviationsModalOpen && activeTab === 'water' && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-2 md:p-4 animate-in fade-in duration-200">
                    <style>{`
                        @media print {
                            body * {
                                visibility: hidden !important;
                            }
                            #printable-deviations-modal, #printable-deviations-modal * {
                                visibility: visible !important;
                            }
                            #printable-deviations-modal {
                                position: absolute !important;
                                left: 0 !important;
                                top: 0 !important;
                                width: 100% !important;
                                max-width: 100% !important;
                                max-height: none !important;
                                height: auto !important;
                                box-shadow: none !important;
                                border: none !important;
                                overflow: visible !important;
                            }
                            .no-print {
                                display: none !important;
                            }
                        }
                    `}</style>
                    <div
                        id="printable-deviations-modal"
                        className="bg-white rounded-xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200 border border-gray-100"
                    >
                        {/* Modal Header */}
                        <div className="p-4 md:p-6 border-b border-gray-200 flex justify-between items-center bg-gray-50 no-print">
                            <div className="flex items-center gap-3">
                                <div className="p-2.5 bg-amber-100 text-amber-700 rounded-lg">
                                    <AlertTriangle className="w-6 h-6" />
                                </div>
                                <div>
                                    <h2 className="text-lg md:text-xl font-bold text-gray-800">
                                        בדיקת חריגות צריכת מים - {month.toString().padStart(2, '0')}/20{year}
                                    </h2>
                                    <p className="text-xs md:text-sm text-gray-500">
                                        נמצאו <strong className="text-amber-700 font-bold">{deviationsList.length}</strong> צרכנים עם חריגת צריכה של מעל 30% (עליה) לעומת חודש קודם
                                    </p>
                                </div>
                            </div>
                            <button
                                onClick={() => setIsDeviationsModalOpen(false)}
                                className="text-gray-400 hover:text-red-500 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
                                title="סגור חלון"
                            >
                                <X className="w-6 h-6" />
                            </button>
                        </div>

                        {/* Print Only Header */}
                        <div className="hidden print:block p-4 border-b text-right">
                            <h1 className="text-xl font-bold text-gray-900">דוח חריגות צריכת מים - {month.toString().padStart(2, '0')}/20{year}</h1>
                            <p className="text-sm text-gray-600">צרכנים עם חריגה של 30% ומעלה לעומת חודש קודם</p>
                        </div>

                        {/* Legend Bar */}
                        <div className="px-4 md:px-6 py-3 bg-slate-50 border-b border-gray-200 text-xs md:text-sm flex flex-wrap items-center justify-between gap-3 no-print">
                            <div className="flex flex-wrap items-center gap-3">
                                <span className="font-semibold text-gray-700">מקרא חריגות:</span>
                                <div className="flex items-center gap-1.5 bg-green-100 text-green-800 px-2.5 py-1 rounded-full text-xs font-bold border border-green-200">
                                    <span className="w-2 h-2 rounded-full bg-green-600"></span>
                                    חריגה כלפי מעלה (&gt; 30% עליה)
                                </div>
                            </div>
                        </div>

                        {/* Table Content */}
                        <div className="p-4 md:p-6 overflow-y-auto flex-1">
                            {deviationsList.length === 0 ? (
                                <div className="text-center py-12 bg-gray-50 rounded-lg border border-dashed border-gray-200">
                                    <CheckCircle className="w-12 h-12 text-green-500 mx-auto mb-3" />
                                    <h3 className="text-lg font-bold text-gray-800">לא נמצאו חריגות צריכה!</h3>
                                    <p className="text-gray-500 text-sm mt-1">
                                        כל הצריכות שנבדקו נמצאות בטווח תקין (עליה של פחות מ-30% לעומת חודש קודם).
                                    </p>
                                </div>
                            ) : (
                                <div className="overflow-auto rounded-lg border border-gray-200 max-h-[60vh]">
                                    <table className="w-full text-right text-xs md:text-sm border-separate border-spacing-0">
                                        <thead className="bg-gray-100 text-gray-700 font-bold">
                                            <tr>
                                                <th className="p-3 text-right sticky top-0 bg-gray-100 z-10 border-b border-gray-200">שם</th>
                                                <th className="p-3 text-right sticky top-0 bg-gray-100 z-10 border-b border-gray-200">מספר מונה</th>
                                                <th className="p-3 text-center sticky top-0 bg-gray-100 z-10 border-b border-gray-200">צריכה חודש קודם</th>
                                                <th className="p-3 text-center sticky top-0 bg-gray-100 z-10 border-b border-gray-200">קריאה נוכחית</th>
                                                <th className="p-3 text-center sticky top-0 bg-gray-100 z-10 border-b border-gray-200">צריכה נוכחית</th>
                                                <th className="p-3 text-center sticky top-0 bg-gray-100 z-10 border-b border-gray-200">צריכה אשתקד (אותו חודש)</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gray-200">
                                            {deviationsList.map(item => (
                                                <tr key={item.consumer.id} className="hover:bg-gray-50">
                                                    <td className="p-3 font-bold text-gray-800">{item.consumer.name}</td>
                                                    <td className="p-3 font-mono text-gray-600">{item.consumer.meter_number}</td>

                                                    {/* Previous Month Consumption KPI */}
                                                    <td className="p-3 text-center">
                                                        <span className="inline-flex items-center gap-1 font-mono font-bold px-2.5 py-1 rounded-full text-xs bg-green-100 text-green-800 border border-green-300">
                                                            {item.prevMonthConsumption.toLocaleString()}
                                                            <span className="text-[10px] opacity-80">
                                                                ({item.prevMonthDiffPercent > 0 ? `+${item.prevMonthDiffPercent}%` : `${item.prevMonthDiffPercent}%`})
                                                            </span>
                                                        </span>
                                                    </td>

                                                    {/* Current Month Reading */}
                                                    <td className="p-3 text-center font-mono font-bold text-gray-700">
                                                        {item.currentReading.toLocaleString()}
                                                    </td>

                                                    {/* Current Month Consumption */}
                                                    <td className="p-3 text-center font-mono font-bold text-blue-700 bg-blue-50/50">
                                                        {item.currentConsumption.toLocaleString()}
                                                    </td>

                                                    {/* Last Year (Same Month) Consumption KPI */}
                                                    <td className="p-3 text-center">
                                                        {item.lastYearConsumption !== null ? (
                                                            <span className={`inline-flex items-center gap-1 font-mono font-bold px-2.5 py-1 rounded-full text-xs ${
                                                                item.lastYearDeviationType === 'higher'
                                                                    ? 'bg-green-100 text-green-800 border border-green-300'
                                                                    : 'text-gray-700'
                                                            }`}>
                                                                {item.lastYearConsumption.toLocaleString()}
                                                                {item.lastYearDiffPercent !== null && item.lastYearDeviationType !== 'normal' && (
                                                                    <span className="text-[10px] opacity-80">
                                                                        ({item.lastYearDiffPercent > 0 ? `+${item.lastYearDiffPercent}%` : `${item.lastYearDiffPercent}%`})
                                                                    </span>
                                                                )}
                                                            </span>
                                                        ) : (
                                                            <span className="text-gray-400 font-mono">-</span>
                                                        )}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>

                        {/* Modal Footer */}
                        <div className="p-4 border-t border-gray-200 bg-gray-50 flex justify-between items-center no-print">
                            <button
                                onClick={handlePrintDeviations}
                                className="btn px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-md font-medium text-sm flex items-center gap-2 shadow-sm transition-colors"
                            >
                                <Printer className="w-4 h-4" />
                                <span>הדפס רשימה</span>
                            </button>
                            <button
                                onClick={() => setIsDeviationsModalOpen(false)}
                                className="btn px-4 py-2 bg-gray-200 hover:bg-gray-300 text-gray-800 rounded-md font-medium text-sm transition-colors"
                            >
                                סגור חלון
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <AiMeterImportModal
                isOpen={isAiImportOpen}
                onClose={() => setIsAiImportOpen(false)}
                consumers={consumers}
                activeTab={activeTab}
                targetKey={targetKey}
                prevKey={prevKey}
                prevPrevKey={prevPrevKey}
                currentReadings={readings}
                onApplyReadings={handleApplyAiReadings}
                onPendingCountChange={setAiPendingCount}
            />
        </div >
    );
};
