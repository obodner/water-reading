import React, { useEffect, useState, useMemo } from 'react';
import { getConsumers, Consumer } from '../services/db';
import { Chart as ChartJS, ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, Title } from 'chart.js';
import { Bar } from 'react-chartjs-2';
import { Search, Calendar } from 'lucide-react';

ChartJS.register(ArcElement, Tooltip, Legend, CategoryScale, LinearScale, BarElement, Title);

export const Dashboard: React.FC = () => {
    // State
    const [consumers, setConsumers] = useState<Consumer[]>([]);
    const now = new Date();
    // Global Month Context (Anchor)
    const [month, setMonth] = useState(now.getMonth() + 1);
    const [year, setYear] = useState(now.getFullYear() % 100);
    const monthKey = `${month.toString().padStart(2, '0')}_${year}`;

    // Panel 4 State
    const [selectedConsumerId, setSelectedConsumerId] = useState<string>('');
    const [historyRange, setHistoryRange] = useState<3 | 6 | 12 | 'custom'>(6);
    const [customStart, setCustomStart] = useState({ m: now.getMonth() + 1, y: now.getFullYear() % 100 });
    const [customEnd, setCustomEnd] = useState({ m: now.getMonth() + 1, y: now.getFullYear() % 100 });
    const [consumerSearch, setConsumerSearch] = useState('');

    // Total Consumption Panel State
    const [totalConsumptionRange, setTotalConsumptionRange] = useState<'6' | '12' | 'all'>('12');

    // Electric Private History State
    const [selectedElectricConsumerId, setSelectedElectricConsumerId] = useState<string>('');
    const [electricHistoryRange, setElectricHistoryRange] = useState<3 | 6 | 12 | 'custom'>(6);
    const [electricCustomStart, setElectricCustomStart] = useState({ m: now.getMonth() + 1, y: now.getFullYear() % 100 });
    const [electricCustomEnd, setElectricCustomEnd] = useState({ m: now.getMonth() + 1, y: now.getFullYear() % 100 });
    const [electricConsumerSearch, setElectricConsumerSearch] = useState('');

    useEffect(() => {
        getConsumers().then(setConsumers);
    }, []);

    // Helper: Keys
    const generateKeys = (endM: number, endY: number, count: number) => {
        const keys = [];
        for (let i = count - 1; i >= 0; i--) {
            let m = endM - i;
            let y = endY;
            while (m <= 0) { m += 12; y -= 1; }
            keys.push(`${m.toString().padStart(2, '0')}_${y}`);
        }
        return keys;
    };

    // Helper: Range
    const generateKeyRange = (start: { m: number, y: number }, end: { m: number, y: number }) => {
        const keys = [];
        let currM = start.m;
        let currY = start.y;
        let safety = 0;
        while ((currY < end.y || (currY === end.y && currM <= end.m)) && safety < 100) {
            keys.push(`${currM.toString().padStart(2, '0')}_${currY}`);
            currM++;
            if (currM > 12) { currM = 1; currY++; }
            safety++;
        }
        return keys;
    };

    // Exclude Electricity from Dashboard
    const waterConsumers = useMemo(() => {
        return consumers.filter(c => c.type !== 'electricity');
    }, [consumers]);

    const electricityConsumers = useMemo(() => {
        return consumers.filter(c => c.type === 'electricity');
    }, [consumers]);

    // Helper: Calculate consumption on-the-fly
    const getConsumption = (c: Consumer, k: string) => {
        const reading = c.readings[k];
        if (reading === undefined) return 0;

        const [mStr, yStr] = k.split('_');
        const m = parseInt(mStr);
        const y = parseInt(yStr);

        let pm = m - 1;
        let py = y;
        if (pm === 0) {
            pm = 12;
            py = y - 1;
        }
        const prevKey = `${pm.toString().padStart(2, '0')}_${py}`;
        const prevReading = c.readings[prevKey];

        if (prevReading === undefined) return 0;
        const diff = reading - prevReading;
        return diff < 0 ? 0 : diff;
    };

    // 1 & 2: Top Consumers
    const consumersWithConsumption = useMemo(() => {
        return waterConsumers.map(c => ({
            ...c,
            val: getConsumption(c, monthKey)
        })).filter(c => c.val > 0);
    }, [waterConsumers, monthKey]);

    const topHeavy = useMemo(() => [...consumersWithConsumption].sort((a, b) => b.val - a.val).slice(0, 10), [consumersWithConsumption]);
    const topLight = useMemo(() => [...consumersWithConsumption].sort((a, b) => a.val - b.val).slice(0, 10), [consumersWithConsumption]);

    // 3: Monthly Totals (New Bar Chart Logic)
    const monthlyTotalsChartData = useMemo(() => {
        let keys: string[] = [];

        if (totalConsumptionRange === 'all') {
            // Find min date across all consumers
            let minM = month;
            let minY = year;
            let found = false;

            waterConsumers.forEach(c => {
                Object.keys(c.readings).forEach(k => {
                    const [mStr, yStr] = k.split('_');
                    const m = parseInt(mStr);
                    const y = parseInt(yStr);
                    if (!found || y < minY || (y === minY && m < minM)) {
                        minY = y;
                        minM = m;
                        found = true;
                    }
                });
            });
            // If no data found, just show current month
            if (!found) {
                keys = generateKeys(month, year, 1);
            } else {
                keys = generateKeyRange({ m: minM, y: minY }, { m: month, y: year });
            }
        } else {
            keys = generateKeys(month, year, parseInt(totalConsumptionRange));
        }

        // Ensure keys are sorted chronologically
        // generateKeys returns reverse order (newest first)? No, let's check generateKeys implementation.
        // generateKeys implementation:
        // for (let i = count - 1; i >= 0; i--) --> pushes oldest first. Correct.

        // generateKeyRange implementation:
        // while loop incrementing --> pushes oldest first. Correct.

        const data = keys.map(k => {
            const total = waterConsumers.reduce((acc, c) => acc + getConsumption(c, k), 0);
            return { key: k, total };
        });

        return {
            labels: data.map(d => d.key.replace('_', '/')),
            datasets: [{
                label: 'סה"כ צריכה (מ"ק)',
                data: data.map(d => d.total),
                backgroundColor: '#3b82f6',
                borderRadius: 4,
            }]
        };
    }, [waterConsumers, month, year, totalConsumptionRange]);

    // 4: History Logic (Water)
    const historyData = useMemo(() => {
        const consumer = waterConsumers.find(c => c.id === selectedConsumerId);
        if (!consumer) return null;

        let keys: string[] = [];
        if (historyRange === 'custom') {
            keys = generateKeyRange(customStart, customEnd);
        } else {
            keys = generateKeys(month, year, historyRange);
        }

        const labels = keys.map(k => k.replace('_', '/'));
        const values = keys.map(k => getConsumption(consumer, k));
        const totalSum = values.reduce((acc, v) => acc + v, 0);

        return {
            totalSum,
            chartData: {
                labels,
                datasets: [{
                    label: `צריכה (מ"ק) - ${consumer.name}`,
                    data: values,
                    backgroundColor: '#3b82f6', // Blue for water
                }]
            }
        };
    }, [waterConsumers, selectedConsumerId, historyRange, customStart, customEnd, month, year]);

    // 5: History Logic (Electric)
    const electricHistoryData = useMemo(() => {
        const consumer = electricityConsumers.find(c => c.id === selectedElectricConsumerId);
        if (!consumer) return null;

        let keys: string[] = [];
        if (electricHistoryRange === 'custom') {
            keys = generateKeyRange(electricCustomStart, electricCustomEnd);
        } else {
            keys = generateKeys(month, year, electricHistoryRange as number);
        }

        const labels = keys.map(k => k.replace('_', '/'));
        const values = keys.map(k => getConsumption(consumer, k));
        const totalSum = values.reduce((acc, v) => acc + v, 0);

        return {
            totalSum,
            chartData: {
                labels,
                datasets: [{
                    label: `צריכה (קוט"ש) - ${consumer.name}`,
                    data: values,
                    backgroundColor: '#10b981', // Green for electricity
                }]
            }
        };
    }, [electricityConsumers, selectedElectricConsumerId, electricHistoryRange, electricCustomStart, electricCustomEnd, month, year]);


    const filteredForSearch = useMemo(() => {
        if (!consumerSearch) return [];
        const q = consumerSearch.trim().toLowerCase();
        return waterConsumers.filter(c => c.name.toLowerCase().includes(q)).slice(0, 10);
    }, [waterConsumers, consumerSearch]);

    const filteredElectricForSearch = useMemo(() => {
        if (!electricConsumerSearch) return [];
        const q = electricConsumerSearch.trim().toLowerCase();
        return electricityConsumers.filter(c => c.name.toLowerCase().includes(q)).slice(0, 10);
    }, [electricityConsumers, electricConsumerSearch]);

    // Fixed width for buttons
    const btnClass = (isActive: boolean) =>
        `h-10 px-4 rounded-lg text-sm font-medium transition-colors flex items-center justify-center w-36 ${isActive ? 'bg-blue-600 text-white shadow-md' : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
        }`;

    return (
        <div className="space-y-8 pb-12">
            {/* Header */}
            <header className="flex flex-col sm:flex-row justify-between items-center bg-white p-6 rounded-xl shadow-md border border-gray-200 gap-4">
                <h1 className="text-2xl font-bold text-gray-800 text-center sm:text-right">לוח בקרה וניתוח נתונים</h1>
                <div className="flex items-center gap-3 bg-blue-50 px-4 py-2 rounded-lg border border-blue-100">
                    <span className="text-sm text-blue-600 font-bold ml-2">חודש לתצוגה:</span>
                    <select value={month} onChange={e => setMonth(Number(e.target.value))} className="bg-transparent font-bold text-blue-800 outline-none cursor-pointer">
                        {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                            <option key={m} value={m}>{m}</option>
                        ))}
                    </select>
                    <span className="text-blue-400">/</span>
                    <select value={year} onChange={e => setYear(Number(e.target.value))} className="bg-transparent font-bold text-blue-800 outline-none cursor-pointer">
                        <option value={24}>2024</option>
                        <option value={25}>2025</option>
                        <option value={26}>2026</option>
                    </select>
                </div>
            </header>

            {/* Layout: Grid for Top Consumers */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Panel 1: Top Heavy */}
                <div className="bg-white p-5 rounded-xl border-2 border-gray-100 shadow-md h-96 flex flex-col hover:border-red-100 transition-colors w-full">
                    <h2 className="text-lg font-bold mb-4 text-red-600 border-b border-red-100 pb-2">Top 10: צרכנים כבדים</h2>
                    <div className="overflow-y-auto flex-1 custom-scrollbar">
                        <table className="w-full text-sm text-right">
                            <thead className="bg-red-50 text-red-800 sticky top-0 z-10">
                                <tr>
                                    <th className="p-2 rounded-r">שם</th>
                                    <th className="p-2 rounded-l">צריכה</th>
                                </tr>
                            </thead>
                            <tbody>
                                {topHeavy.map(c => (
                                    <tr key={c.id} className="border-b last:border-0 hover:bg-gray-50 transition-colors">
                                        <td className="p-2 font-medium text-gray-700">{c.name}</td>
                                        <td className="p-2 font-mono font-bold text-gray-900">{c.val}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Panel 2: Top Light */}
                <div className="bg-white p-5 rounded-xl border-2 border-gray-100 shadow-md h-96 flex flex-col hover:border-green-100 transition-colors w-full">
                    <h2 className="text-lg font-bold mb-4 text-green-600 border-b border-green-100 pb-2">Top 10: צרכנים קלים</h2>
                    <div className="overflow-y-auto flex-1 custom-scrollbar">
                        <table className="w-full text-sm text-right">
                            <thead className="bg-green-50 text-green-800 sticky top-0 z-10">
                                <tr>
                                    <th className="p-2 rounded-r">שם</th>
                                    <th className="p-2 rounded-l">צריכה</th>
                                </tr>
                            </thead>
                            <tbody>
                                {topLight.map(c => (
                                    <tr key={c.id} className="border-b last:border-0 hover:bg-gray-50 transition-colors">
                                        <td className="p-2 font-medium text-gray-700">{c.name}</td>
                                        <td className="p-2 font-mono font-bold text-gray-900">{c.val}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>

            {/* Panel 3: Total Consumption Chart (New Location) */}
            <div className="bg-white p-6 rounded-xl border-2 border-gray-100 shadow-md">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                    <h2 className="text-xl font-bold text-blue-600">סה"כ צריכה יישובית</h2>
                    <div className="flex flex-wrap gap-2 items-center w-full md:w-auto">
                        <button
                            onClick={() => setTotalConsumptionRange('6')}
                            className={btnClass(totalConsumptionRange === '6')}
                        >
                            6 חודשים
                        </button>
                        <button
                            onClick={() => setTotalConsumptionRange('12')}
                            className={btnClass(totalConsumptionRange === '12')}
                        >
                            12 חודשים
                        </button>
                        <button
                            onClick={() => setTotalConsumptionRange('all')}
                            className={btnClass(totalConsumptionRange === 'all')}
                        >
                            מתחילת הזמן
                        </button>
                    </div>
                </div>

                <div className="h-80 w-full bg-gray-50 rounded-xl border border-dashed border-gray-200 p-4 flex items-center justify-center">
                    <Bar
                        data={monthlyTotalsChartData}
                        options={{
                            responsive: true,
                            maintainAspectRatio: false,
                            plugins: {
                                legend: { display: false },
                                tooltip: {
                                    backgroundColor: 'rgba(255, 255, 255, 0.9)',
                                    titleColor: '#1f2937',
                                    bodyColor: '#1f2937',
                                    borderColor: '#e5e7eb',
                                    borderWidth: 1,
                                    padding: 10,
                                    displayColors: false,
                                }
                            },
                            scales: {
                                y: { beginAtZero: true, grid: { color: '#f3f4f6' } },
                                x: { grid: { display: false } }
                            }
                        }}
                    />
                </div>
            </div>

            {/* Panel 4: Water Individual History */}
            <div className="bg-white p-6 rounded-xl border-2 border-gray-100 shadow-md">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                    <h2 className="text-xl font-bold text-gray-800">
                        היסטוריית צריכת <span className="text-blue-600 font-black">מים</span> פרטנית
                    </h2>

                    <div className="flex flex-wrap gap-2 items-center w-full md:w-auto">
                        {[3, 6, 12].map(r => (
                            <button
                                key={r}
                                onClick={() => setHistoryRange(r as any)}
                                className={btnClass(historyRange === r)}
                            >
                                {r} חודשים
                            </button>
                        ))}
                        <button
                            onClick={() => setHistoryRange('custom')}
                            className={btnClass(historyRange === 'custom')}
                        >
                            <Calendar className="w-4 h-4 ml-2" />
                            טווח מותאם
                        </button>
                    </div>
                </div>

                {/* Controls & Custom Range Inputs */}
                <div className="space-y-4 mb-6">
                    <div className="flex flex-col md:flex-row gap-4">
                        <div className="relative flex-1 max-w-md">
                            {/* Search Icon Removed to avoid duplication if needed, but usually one is fine. User said 'No need for 2'. */}
                            <Search className="absolute right-3 top-3 w-5 h-5 text-gray-400" />
                            <input
                                type="text"
                                className="w-full pl-4 pr-10 py-2.5 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-100 focus:border-blue-400 outline-none transition-all"
                                placeholder="בחר צרכן להצגת נתונים גרפיים"
                                value={consumerSearch}
                                onChange={e => setConsumerSearch(e.target.value)}
                            />
                            {consumerSearch && filteredForSearch.length > 0 && (
                                <div className="absolute top-full right-0 w-full bg-white border border-gray-100 shadow-xl rounded-lg mt-1 z-20 overflow-hidden">
                                    {filteredForSearch.map(c => (
                                        <div
                                            key={c.id}
                                            className="p-3 hover:bg-blue-50 cursor-pointer border-b last:border-0 flex justify-between items-center"
                                            onClick={() => {
                                                setSelectedConsumerId(c.id);
                                                setConsumerSearch('');
                                            }}
                                        >
                                            <span className="font-medium text-gray-700">{c.name}</span>
                                            <span className="text-gray-400 text-xs bg-gray-50 px-2 py-1 rounded">#{c.serial_number}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {historyRange === 'custom' && (
                            <div className="flex items-center gap-2 bg-gray-50 p-2 rounded-lg border border-gray-200 animate-in fade-in slide-in-from-top-2">
                                <span className="text-sm font-medium text-gray-600">מ:</span>
                                <input
                                    type="number" className="w-14 p-1.5 border rounded text-center text-sm" placeholder="MM" value={customStart.m}
                                    onChange={e => setCustomStart({ ...customStart, m: +e.target.value })} min={1} max={12}
                                />
                                <span className="text-gray-300">/</span>
                                <input
                                    type="number" className="w-16 p-1.5 border rounded text-center text-sm" placeholder="YY" value={customStart.y}
                                    onChange={e => setCustomStart({ ...customStart, y: +e.target.value })} min={20} max={30}
                                />

                                <span className="text-sm font-medium text-gray-600 mx-2">עד:</span>
                                <input
                                    type="number" className="w-14 p-1.5 border rounded text-center text-sm" placeholder="MM" value={customEnd.m}
                                    onChange={e => setCustomEnd({ ...customEnd, m: +e.target.value })} min={1} max={12}
                                />
                                <span className="text-gray-300">/</span>
                                <input
                                    type="number" className="w-16 p-1.5 border rounded text-center text-sm" placeholder="YY" value={customEnd.y}
                                    onChange={e => setCustomEnd({ ...customEnd, y: +e.target.value })} min={20} max={30}
                                />
                            </div>
                        )}
                    </div>
                </div>

                {/* Chart */}
                <div className="h-80 w-full bg-gray-50 rounded-xl border border-dashed border-gray-200 p-4 flex items-center justify-center">
                    {selectedConsumerId && historyData ? (
                        <Bar
                            data={historyData.chartData}
                            options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                plugins: {
                                    legend: { display: false },
                                    tooltip: {
                                        backgroundColor: 'rgba(255, 255, 255, 0.9)',
                                        titleColor: '#1f2937',
                                        bodyColor: '#1f2937',
                                        borderColor: '#e5e7eb',
                                        borderWidth: 1,
                                        padding: 10,
                                        displayColors: false,
                                    }
                                },
                                scales: {
                                    y: { beginAtZero: true, grid: { color: '#f3f4f6' } },
                                    x: { grid: { display: false } }
                                }
                            }}
                        />
                    ) : (
                        <div className="text-center">
                            {/* Removed Magnifying Glass here to avoid duplication as requested. The user said 'No need for 2 magnifying glasses', likely comparing this one to the search bar one. */}
                            <div className="p-3 mb-3">
                                {/* Empty spacer or just omit */}
                            </div>
                            {/* Text removed here as it is moved to placeholder */}
                        </div>
                    )}
                </div>
                {selectedConsumerId && (
                    <div className="mt-4 text-center">
                        <h3 className="text-lg font-bold text-blue-600 flex items-center justify-center gap-2">
                            {waterConsumers.find(c => c.id === selectedConsumerId)?.name}
                            <div className="flex gap-2">
                                <span className="text-xs font-normal text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                                    #{waterConsumers.find(c => c.id === selectedConsumerId)?.serial_number}
                                </span>
                                <span className="text-xs font-normal text-gray-500 bg-gray-50 px-2 py-0.5 rounded-full border border-gray-200">
                                    מונה: {waterConsumers.find(c => c.id === selectedConsumerId)?.meter_number}
                                </span>
                            </div>
                        </h3>
                        {historyData && (
                            <div className="mt-2 inline-flex items-center gap-2 bg-blue-50 text-blue-700 px-4 py-1.5 rounded-full border border-blue-100 shadow-sm animate-in zoom-in duration-300">
                                <span className="text-sm font-medium">סה"כ צריכה בתקופה:</span>
                                <span className="text-lg font-black font-mono">{historyData.totalSum.toLocaleString()}</span>
                                <span className="text-xs font-bold opacity-75">מ"ק</span>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Panel 5: Electric Individual History */}
            <div className="bg-white p-6 rounded-xl border-2 border-gray-100 shadow-md">
                <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6 gap-4">
                    <h2 className="text-xl font-bold text-gray-800">
                        היסטוריית צריכת <span className="text-green-600 font-black">חשמל</span> פרטנית
                    </h2>

                    <div className="flex flex-wrap gap-2 items-center w-full md:w-auto">
                        {[3, 6, 12].map(r => (
                            <button
                                key={r}
                                onClick={() => setElectricHistoryRange(r as any)}
                                className={btnClass(electricHistoryRange === r)}
                            >
                                {r} חודשים
                            </button>
                        ))}
                        <button
                            onClick={() => setElectricHistoryRange('custom')}
                            className={btnClass(electricHistoryRange === 'custom')}
                        >
                            <Calendar className="w-4 h-4 ml-2" />
                            טווח מותאם
                        </button>
                    </div>
                </div>

                {/* Controls & Custom Range Inputs */}
                <div className="space-y-4 mb-6">
                    <div className="flex flex-col md:flex-row gap-4">
                        <div className="relative flex-1 max-w-md">
                            <Search className="absolute right-3 top-3 w-5 h-5 text-gray-400" />
                            <input
                                type="text"
                                className="w-full pl-4 pr-10 py-2.5 border border-gray-200 rounded-lg focus:ring-2 focus:ring-green-100 focus:border-green-400 outline-none transition-all"
                                placeholder="בחר צרכן חשמל להצגת נתונים גרפיים"
                                value={electricConsumerSearch}
                                onChange={e => setElectricConsumerSearch(e.target.value)}
                            />
                            {electricConsumerSearch && filteredElectricForSearch.length > 0 && (
                                <div className="absolute top-full right-0 w-full bg-white border border-gray-100 shadow-xl rounded-lg mt-1 z-20 overflow-hidden">
                                    {filteredElectricForSearch.map(c => (
                                        <div
                                            key={c.id}
                                            className="p-3 hover:bg-green-50 cursor-pointer border-b last:border-0 flex justify-between items-center"
                                            onClick={() => {
                                                setSelectedElectricConsumerId(c.id);
                                                setElectricConsumerSearch('');
                                            }}
                                        >
                                            <span className="font-medium text-gray-700">{c.name}</span>
                                            <span className="text-gray-400 text-xs bg-gray-50 px-2 py-1 rounded">#{c.serial_number}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>

                        {electricHistoryRange === 'custom' && (
                            <div className="flex items-center gap-2 bg-gray-50 p-2 rounded-lg border border-gray-200 animate-in fade-in slide-in-from-top-2">
                                <span className="text-sm font-medium text-gray-600">מ:</span>
                                <input
                                    type="number" className="w-14 p-1.5 border rounded text-center text-sm" placeholder="MM" value={electricCustomStart.m}
                                    onChange={e => setElectricCustomStart({ ...electricCustomStart, m: +e.target.value })} min={1} max={12}
                                />
                                <span className="text-gray-300">/</span>
                                <input
                                    type="number" className="w-16 p-1.5 border rounded text-center text-sm" placeholder="YY" value={electricCustomStart.y}
                                    onChange={e => setElectricCustomStart({ ...electricCustomStart, y: +e.target.value })} min={20} max={30}
                                />

                                <span className="text-sm font-medium text-gray-600 mx-2">עד:</span>
                                <input
                                    type="number" className="w-14 p-1.5 border rounded text-center text-sm" placeholder="MM" value={electricCustomEnd.m}
                                    onChange={e => setElectricCustomEnd({ ...electricCustomEnd, m: +e.target.value })} min={1} max={12}
                                />
                                <span className="text-gray-300">/</span>
                                <input
                                    type="number" className="w-16 p-1.5 border rounded text-center text-sm" placeholder="YY" value={electricCustomEnd.y}
                                    onChange={e => setElectricCustomEnd({ ...electricCustomEnd, y: +e.target.value })} min={20} max={30}
                                />
                            </div>
                        )}
                    </div>
                </div>

                {/* Chart */}
                <div className="h-80 w-full bg-gray-50 rounded-xl border border-dashed border-gray-200 p-4 flex items-center justify-center">
                    {selectedElectricConsumerId && electricHistoryData ? (
                        <Bar
                            data={electricHistoryData.chartData}
                            options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                plugins: {
                                    legend: { display: false },
                                    tooltip: {
                                        backgroundColor: 'rgba(255, 255, 255, 0.9)',
                                        titleColor: '#1f2937',
                                        bodyColor: '#1f2937',
                                        borderColor: '#e5e7eb',
                                        borderWidth: 1,
                                        padding: 10,
                                        displayColors: false,
                                    }
                                },
                                scales: {
                                    y: { beginAtZero: true, grid: { color: '#f3f4f6' } },
                                    x: { grid: { display: false } }
                                }
                            }}
                        />
                    ) : (
                        <div className="text-center">
                            <div className="p-3 mb-3"></div>
                        </div>
                    )}
                </div>
                {selectedElectricConsumerId && (
                    <div className="mt-4 text-center">
                        <h3 className="text-lg font-bold text-green-600 flex items-center justify-center gap-2">
                            {electricityConsumers.find(c => c.id === selectedElectricConsumerId)?.name}
                            <div className="flex gap-2">
                                <span className="text-xs font-normal text-gray-400 bg-gray-100 px-2 py-0.5 rounded-full">
                                    #{electricityConsumers.find(c => c.id === selectedElectricConsumerId)?.serial_number}
                                </span>
                                <span className="text-xs font-normal text-gray-500 bg-gray-50 px-2 py-0.5 rounded-full border border-gray-200">
                                    מונה: {electricityConsumers.find(c => c.id === selectedElectricConsumerId)?.meter_number}
                                </span>
                            </div>
                        </h3>
                        {electricHistoryData && (
                            <div className="mt-2 inline-flex items-center gap-2 bg-green-50 text-green-700 px-4 py-1.5 rounded-full border border-green-100 shadow-sm animate-in zoom-in duration-300">
                                <span className="text-sm font-medium">סה"כ צריכת חשמל בתקופה:</span>
                                <span className="text-lg font-black font-mono">{electricHistoryData.totalSum.toLocaleString()}</span>
                                <span className="text-xs font-bold opacity-75">קוט"ש</span>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};
