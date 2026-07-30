import React, { useEffect, useState, useMemo } from 'react';
import { getConsumers, Consumer, updateConsumer, deleteConsumer } from '../services/db';
import { Search, Loader, X, FileText, Activity, Home as HomeIcon, Edit2, Check, Trash2 } from 'lucide-react';
import { ProtocolSummary } from '../components/ProtocolSummary';

export const Home: React.FC = () => {
    const [consumers, setConsumers] = useState<Consumer[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [sortField, setSortField] = useState<'name' | 'serial_number'>('serial_number');
    const [selectedConsumer, setSelectedConsumer] = useState<Consumer | null>(null);
    const [activeTab, setActiveTab] = useState<'water' | 'electricity' | 'protocols'>('water');

    // Edit Name State
    const [isEditingName, setIsEditingName] = useState(false);
    const [editNameValue, setEditNameValue] = useState('');

    // Edit Serial State
    const [isEditingSerial, setIsEditingSerial] = useState(false);
    const [editSerialValue, setEditSerialValue] = useState('');

    // Edit House Number State
    const [isEditingHouse, setIsEditingHouse] = useState(false);
    const [editHouseValue, setEditHouseValue] = useState('');

    useEffect(() => {
        const load = async () => {
            try {
                const data = await getConsumers();
                setConsumers(data);
            } catch (error) {
                console.error("Failed to load consumers", error);
            } finally {
                setLoading(false);
            }
        };
        load();
    }, []);

    // Reset edit state when selected consumer changes
    useEffect(() => {
        if (selectedConsumer) {
            setEditNameValue(selectedConsumer.name);
            setIsEditingName(false);
            setEditSerialValue(selectedConsumer.serial_number);
            setIsEditingSerial(false);
            setEditHouseValue(selectedConsumer.house_number);
            setIsEditingHouse(false);
        }
    }, [selectedConsumer]);

    const handleSaveName = async () => {
        if (!selectedConsumer || !editNameValue.trim()) return;
        try {
            await updateConsumer(selectedConsumer.id, { name: editNameValue });

            // Update local state
            const updated = { ...selectedConsumer, name: editNameValue };
            setSelectedConsumer(updated);
            setConsumers(prev => prev.map(c => c.id === updated.id ? updated : c));
            setIsEditingName(false);
        } catch (error) {
            console.error("Failed to update name", error);
            alert('שגיאה בעדכון שם');
        }
    };

    const handleSaveSerial = async () => {
        if (!selectedConsumer || !editSerialValue.trim()) return;
        try {
            await updateConsumer(selectedConsumer.id, { serial_number: editSerialValue });

            // Update local state
            const updated = { ...selectedConsumer, serial_number: editSerialValue };
            setSelectedConsumer(updated);
            setConsumers(prev => prev.map(c => c.id === updated.id ? updated : c));
            setIsEditingSerial(false);
        } catch (error) {
            console.error("Failed to update serial number", error);
            alert('שגיאה בעדכון מספר סידורי');
        }
    };

    const handleSaveHouse = async () => {
        if (!selectedConsumer || !editHouseValue.trim()) return;
        try {
            await updateConsumer(selectedConsumer.id, { house_number: editHouseValue });

            // Update local state
            const updated = { ...selectedConsumer, house_number: editHouseValue };
            setSelectedConsumer(updated);
            setConsumers(prev => prev.map(c => c.id === updated.id ? updated : c));
            setIsEditingHouse(false);
        } catch (error) {
            console.error("Failed to update house number", error);
            alert('שגיאה בעדכון מספר בית'); // Error translating house number update
        }
    };

    const handleDelete = async () => {
        if (!selectedConsumer) return;
        if (window.confirm('האם אתה בטוח שברצונך למחוק צרכן זה? פעולה זו אינה הפיכה.')) {
            try {
                await deleteConsumer(selectedConsumer.id);
                setConsumers(prev => prev.filter(c => c.id !== selectedConsumer.id));
                setSelectedConsumer(null);
            } catch (error) {
                console.error("Failed to delete consumer", error);
                alert('שגיאה במחיקת צרכן');
            }
        }
    };

    // Extract all unique month keys across all consumers and sort them
    const allMonthKeys = useMemo(() => {
        const keys = new Set<string>();
        consumers.forEach(c => {
            Object.keys(c.readings).forEach(k => keys.add(k));
        });
        // Sort keys: "MM_YY". 
        // Logic: Split by '_', compare YY then MM.
        return Array.from(keys).sort((a, b) => {
            const [ma, ya] = a.split('_').map(Number);
            const [mb, yb] = b.split('_').map(Number);
            if (ya !== yb) return ya - yb;
            return ma - mb;
        });
    }, [consumers]);

    // Only last 3 months for the main table
    const displayMonthKeys = useMemo(() => {
        return allMonthKeys.slice(-3);
    }, [allMonthKeys]);

    const filteredConsumers = useMemo(() => {
        return consumers.filter(c =>
            ((c.type || 'water') === activeTab) &&
            (c.name.includes(searchTerm) ||
                c.serial_number.includes(searchTerm))
        ).sort((a, b) => {
            if (sortField === 'name') return a.name.localeCompare(b.name);
            // Numeric sort for serial number
            return parseInt(a.serial_number) - parseInt(b.serial_number);
        });
    }, [consumers, searchTerm, sortField, activeTab]);


    if (loading) return <div className="p-8 text-center text-gray-500 flex justify-center"><Loader className="animate-spin" /></div>;

    return (
        <div className="space-y-6 relative">
            {/* Tab Navigation */}
            <div className="flex border-b border-gray-200">
                <button
                    onClick={() => setActiveTab('water')}
                    className={`px-6 py-3 text-sm font-bold transition-colors border-b-2 ${activeTab === 'water' ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                >
                    מים
                </button>
                <button
                    onClick={() => setActiveTab('electricity')}
                    className={`px-6 py-3 text-sm font-bold transition-colors border-b-2 ${activeTab === 'electricity' ? 'border-primary text-primary' : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                >
                    חשמל
                </button>
                <button
                    onClick={() => setActiveTab('protocols')}
                    className={`px-6 py-3 text-sm font-bold transition-colors border-b-2 ${activeTab === 'protocols' ? 'border-primary text-primary' : 'border-transparent text-gray-500 hover:text-gray-700'
                        }`}
                >
                    תקציר פרוטוקולים
                </button>
            </div>

            <header className="flex flex-col sm:flex-row justify-between items-center bg-white p-4 rounded-lg shadow-sm border border-gray-100 gap-4">
                <h1 className="text-2xl font-bold text-gray-800">
                    {activeTab === 'protocols' ? 'תקציר פרוטוקולים' : `טבלת צריכה ראשית - ${activeTab === 'water' ? 'מים' : 'חשמל'}`}
                </h1>
                {activeTab !== 'protocols' && (
                    <div className="flex flex-col sm:flex-row gap-4 w-full sm:w-auto">
                        <div className="relative">
                            <Search className="absolute right-3 top-2.5 w-4 h-4 text-gray-400" />
                            <input
                                type="text"
                                placeholder="חפש לפי שם או מס' סידורי..."
                                className="pr-10 pl-4 py-2 border rounded-md w-full sm:w-64 focus:ring-2 focus:ring-primary outline-none transition-shadow"
                                value={searchTerm}
                                onChange={e => setSearchTerm(e.target.value)}
                            />
                        </div>
                        <select
                            className="p-2 border rounded-md bg-white focus:ring-2 focus:ring-primary outline-none"
                            value={sortField}
                            onChange={e => setSortField(e.target.value as any)}
                        >
                            <option value="serial_number">מיון ע"פ מספר סידורי</option>
                            <option value="name">מיון ע"פ שם</option>
                        </select>
                    </div>
                )}
            </header>

            {activeTab === 'protocols' ? (
                <ProtocolSummary />
            ) : (
                <div className="bg-white rounded-lg shadow overflow-hidden border border-gray-200">
                    <div className="overflow-x-auto">
                        <table className="w-full text-right border-collapse">
                            <thead className="bg-gray-50 text-gray-600 font-medium text-sm">
                                <tr>
                                    <th className="p-3 border-b border-gray-200 w-24">#</th>
                                    <th className="p-3 border-b border-gray-200">שם הצרכן</th>
                                    {displayMonthKeys.map(key => (
                                        <React.Fragment key={key}>
                                            <th className="p-3 border-b border-gray-200 bg-green-50/50 text-green-800 border-l border-green-100/50 text-center min-w-[100px]">
                                                קריאה {key.replace('_', '/')}
                                            </th>
                                            <th className="p-3 border-b border-gray-200 bg-blue-50/50 text-blue-800 border-l border-gray-200 text-center min-w-[100px]">
                                                צריכה {key.replace('_', '/')}
                                            </th>
                                        </React.Fragment>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 text-sm">
                                {filteredConsumers.map(c => (
                                    <tr
                                        key={c.id}
                                        onClick={() => setSelectedConsumer(c)}
                                        className="hover:bg-blue-50/50 transition-colors cursor-pointer group"
                                    >
                                        <td className="p-3 font-mono text-gray-500 group-hover:text-blue-600 font-medium transition-colors">{c.serial_number}</td>
                                        <td className="p-3 font-bold text-gray-800 border-l border-gray-100">{c.name}</td>
                                        {displayMonthKeys.map(key => {
                                            const reading = c.readings[key];
                                            const [m, y] = key.split('_').map(Number);
                                            let pm = m - 1;
                                            let py = y;
                                            if (pm === 0) {
                                                pm = 12;
                                                py = y - 1;
                                            }
                                            const prevKey = `${pm.toString().padStart(2, '0')}_${py}`;
                                            const prevReading = c.readings[prevKey];

                                            let consumptionValue: number | null = null;
                                            if (reading !== undefined && prevReading !== undefined) {
                                                consumptionValue = reading - prevReading;
                                                if (consumptionValue < 0) consumptionValue = 0;
                                            }

                                            return (
                                                <React.Fragment key={key}>
                                                    <td className="p-3 text-center border-l border-green-50 font-mono text-gray-600">
                                                        {reading?.toLocaleString() ?? '-'}
                                                    </td>
                                                    <td className="p-3 text-center border-l border-gray-100 font-mono font-bold text-gray-900 bg-gray-50/30">
                                                        {consumptionValue !== null ? consumptionValue.toLocaleString() : '-'}
                                                    </td>
                                                </React.Fragment>
                                            );
                                        })}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {consumers.length === 0 && (
                        <div className="p-12 text-center text-gray-400">
                            אין נתונים להצגה
                        </div>
                    )}
                </div>
            )}

            {/* Detail Modal */}
            {selectedConsumer && (
                <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-in fade-in duration-200">
                    <div
                        className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col animate-in zoom-in-95 duration-200 border border-gray-100"
                        onClick={e => e.stopPropagation()}
                    >
                        {/* Modal Header */}
                        <div className="p-6 border-b border-gray-100 flex justify-between items-start bg-gray-50/50 rounded-t-2xl">
                            <div className="space-y-3 w-full">
                                <div className="text-2xl font-bold text-gray-900 flex items-center gap-3 w-full">
                                    {isEditingName ? (
                                        <div className="flex items-center gap-2 w-full max-w-md">
                                            <input
                                                type="text"
                                                className="border rounded px-2 py-1 text-lg font-bold outline-none ring-2 ring-blue-500 bg-white w-full"
                                                value={editNameValue}
                                                onChange={e => setEditNameValue(e.target.value)}
                                                autoFocus
                                                onClick={e => e.stopPropagation()}
                                            />
                                            <button
                                                onClick={(e) => { e.stopPropagation(); handleSaveName(); }}
                                                className="p-1.5 bg-green-100 text-green-700 rounded hover:bg-green-200 shrink-0"
                                                title="שמור"
                                            >
                                                <Check className="w-5 h-5" />
                                            </button>
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setIsEditingName(false); }}
                                                className="p-1.5 bg-gray-100 text-gray-600 rounded hover:bg-gray-200 shrink-0"
                                                title="ביטול"
                                            >
                                                <X className="w-5 h-5" />
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-2">
                                            <span>{selectedConsumer.name}</span>
                                            <button
                                                onClick={(e) => { e.stopPropagation(); setIsEditingName(true); }}
                                                className="text-gray-400 hover:text-blue-600 transition-colors p-1 rounded-full hover:bg-blue-50"
                                                title="ערוך שם"
                                            >
                                                <Edit2 className="w-4 h-4" />
                                            </button>
                                        </div>
                                    )}
                                    {!isEditingName && (
                                        isEditingSerial ? (
                                            <div className="flex items-center gap-1 w-full max-w-[150px] shrink-0">
                                                <input
                                                    type="text"
                                                    className="border rounded px-2 py-1 text-sm font-mono outline-none ring-2 ring-blue-500 bg-white w-full"
                                                    value={editSerialValue}
                                                    onChange={e => setEditSerialValue(e.target.value)}
                                                    autoFocus
                                                    onClick={e => e.stopPropagation()}
                                                    dir="ltr"
                                                />
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); handleSaveSerial(); }}
                                                    className="p-1 bg-green-100 text-green-700 rounded hover:bg-green-200 shrink-0"
                                                    title="שמור"
                                                >
                                                    <Check className="w-4 h-4" />
                                                </button>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); setIsEditingSerial(false); }}
                                                    className="p-1 bg-gray-100 text-gray-600 rounded hover:bg-gray-200 shrink-0"
                                                    title="ביטול"
                                                >
                                                    <X className="w-4 h-4" />
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-1 shrink-0 bg-blue-100 text-blue-700 px-3 py-1 rounded-full font-mono">
                                                <span className="text-sm font-normal">
                                                    #{selectedConsumer.serial_number}
                                                </span>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); setIsEditingSerial(true); }}
                                                    className="text-blue-500 hover:text-blue-800 transition-colors p-1 rounded-full hover:bg-blue-200"
                                                    title="ערוך מספר סידורי"
                                                >
                                                    <Edit2 className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        )
                                    )}
                                </div>
                                <div className="flex flex-wrap gap-4 text-sm text-gray-600">
                                    <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded border border-gray-200 shadow-sm shrink-0">
                                        <HomeIcon className="w-4 h-4 text-gray-400" />
                                        {isEditingHouse ? (
                                            <div className="flex items-center gap-1">
                                                <span>בית:</span>
                                                <input
                                                    type="text"
                                                    className="border rounded px-2 py-0.5 text-sm font-semibold outline-none ring-2 ring-blue-500 bg-white w-20"
                                                    value={editHouseValue}
                                                    onChange={e => setEditHouseValue(e.target.value)}
                                                    autoFocus
                                                    onClick={e => e.stopPropagation()}
                                                    dir="ltr"
                                                />
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); handleSaveHouse(); }}
                                                    className="p-0.5 bg-green-100 text-green-700 rounded hover:bg-green-200"
                                                    title="שמור"
                                                >
                                                    <Check className="w-3.5 h-3.5" />
                                                </button>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); setIsEditingHouse(false); }}
                                                    className="p-0.5 bg-gray-100 text-gray-600 rounded hover:bg-gray-200"
                                                    title="ביטול"
                                                >
                                                    <X className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-1 group/house">
                                                <span>בית: <span className="font-semibold">{selectedConsumer.house_number}</span></span>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); setIsEditingHouse(true); }}
                                                    className="text-gray-400 hover:text-blue-600 transition-colors p-1 rounded-full hover:bg-blue-50 opacity-0 group-hover/house:opacity-100 focus:opacity-100"
                                                    title="ערוך מספר בית"
                                                >
                                                    <Edit2 className="w-3 h-3" />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-1.5 bg-white px-2 py-1 rounded border border-gray-200 shadow-sm">
                                        <Activity className="w-4 h-4 text-gray-400" />
                                        <span>מונה: <span className="font-mono font-semibold">{selectedConsumer.meter_number}</span></span>
                                    </div>
                                    {selectedConsumer.note && (
                                        <div className="flex items-center gap-1.5 bg-yellow-50 text-yellow-700 px-2 py-1 rounded border border-yellow-100">
                                            <FileText className="w-4 h-4" />
                                            <span>{selectedConsumer.note}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className="flex flex-col gap-2">
                                <button
                                    onClick={() => setSelectedConsumer(null)}
                                    className="p-2 hover:bg-red-50 hover:text-red-600 rounded-full transition-colors shrink-0"
                                    title="סגור"
                                >
                                    <X className="w-6 h-6" />
                                </button>
                                <button
                                    onClick={handleDelete}
                                    className="p-2 hover:bg-red-50 text-gray-400 hover:text-red-600 rounded-full transition-colors shrink-0"
                                    title="מחק צרכן"
                                >
                                    <Trash2 className="w-5 h-5 mx-auto" />
                                </button>
                            </div>
                        </div>

                        {/* Modal Content - Scrollable History */}
                        <div className="flex-1 overflow-y-auto p-0">
                            <table className="w-full text-right text-sm">
                                <thead className="bg-gray-50 sticky top-0 shadow-sm">
                                    <tr>
                                        <th className="p-4 text-gray-600 font-medium border-b">חודש</th>
                                        <th className="p-4 text-gray-600 font-medium border-b text-center">קריאה</th>
                                        <th className="p-4 text-gray-600 font-medium border-b text-center">צריכה (מ"ק)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {allMonthKeys.slice().reverse().map(key => {
                                        const reading = selectedConsumer.readings[key];
                                        const [m, y] = key.split('_').map(Number);
                                        let pm = m - 1;
                                        let py = y;
                                        if (pm === 0) {
                                            pm = 12;
                                            py = y - 1;
                                        }
                                        const prevKey = `${pm.toString().padStart(2, '0')}_${py}`;
                                        const prevReading = selectedConsumer.readings[prevKey];

                                        let consumptionValue: number | null = null;
                                        if (reading !== undefined && prevReading !== undefined) {
                                            consumptionValue = reading - prevReading;
                                            if (consumptionValue < 0) consumptionValue = 0;
                                        }

                                        if (reading === undefined && consumptionValue === null) return null;

                                        return (
                                            <tr key={key} className="hover:bg-gray-50 transition-colors">
                                                <td className="p-4 font-mono text-gray-600 font-medium border-l border-gray-100">
                                                    {key.replace('_', '/')}
                                                </td>
                                                <td className="p-4 text-center font-mono text-gray-700 border-l border-gray-100">
                                                    {reading?.toLocaleString() ?? '-'}
                                                </td>
                                                <td className="p-4 text-center font-mono font-bold text-gray-900">
                                                    {consumptionValue !== null ? consumptionValue.toLocaleString() : '-'}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
