import React, { useState, useRef } from 'react';
import { FileText, Upload, X, AlertCircle, Sparkles, Copy, Check, Loader2 } from 'lucide-react';
import { extractTextFromFile } from '../services/fileExtractionService';
import { summarizeProtocols } from '../services/geminiService';

export const ProtocolSummary: React.FC = () => {
    const [files, setFiles] = useState<File[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [summary, setSummary] = useState<string>('');
    const [copied, setCopied] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const selectedFiles = Array.from(e.target.files || []);
        
        if (selectedFiles.length > 2) {
            setError('ניתן להעלות עד 2 קבצים בלבד.');
            if (fileInputRef.current) fileInputRef.current.value = '';
            setFiles([]);
            return;
        }

        setError(null);
        setFiles(selectedFiles);
    };

    const handleSummarize = async () => {
        if (files.length === 0) return;
        
        setLoading(true);
        setError(null);
        try {
            const texts = await Promise.all(files.map((file: File) => extractTextFromFile(file)));
            const result = await summarizeProtocols(texts);
            setSummary(result);
        } catch (err: any) {
            console.error(err);
            setError(err.message || 'כשלה הפעולה להפקת התקציר. אנא נסה שוב.');
        } finally {
            setLoading(false);
        }
    };

    const handleCopy = () => {
        navigator.clipboard.writeText(summary);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const removeFile = (index: number) => {
        const newFiles = [...files];
        newFiles.splice(index, 1);
        setFiles(newFiles);
        if (newFiles.length === 0 && fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    return (
        <div className="space-y-6">
            <div className="bg-white p-8 rounded-lg shadow-sm border border-gray-100">
                <div className="flex items-center gap-4 mb-6">
                    <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center">
                        <FileText className="w-6 h-6" />
                    </div>
                    <h2 className="text-2xl font-bold text-gray-800">תקציר הפרוטוקולים לווטסאפ</h2>
                </div>

                <div className="space-y-4">
                    <div className="flex flex-col gap-2">
                        <label className="text-gray-700 font-medium">הוסף קבצים: </label>
                        <div className="flex items-center gap-4">
                            <input
                                type="file"
                                multiple
                                onChange={handleFileChange}
                                ref={fileInputRef}
                                className="hidden"
                                id="file-upload"
                                accept=".pdf,.doc,.docx,.txt"
                            />
                            <label
                                htmlFor="file-upload"
                                className="flex items-center gap-2 px-4 py-2 bg-gray-50 border border-gray-200 rounded-md cursor-pointer hover:bg-gray-100 transition-colors text-gray-700"
                            >
                                <Upload className="w-4 h-4" />
                                <span>בחר קבצים</span>
                            </label>

                            <button
                                onClick={handleSummarize}
                                disabled={files.length === 0 || loading}
                                className={`flex items-center gap-2 px-6 py-2 rounded-md font-bold transition-all ${
                                    files.length > 0 && !loading
                                        ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-md'
                                        : 'bg-gray-200 text-gray-400 cursor-not-allowed'
                                }`}
                            >
                                {loading ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                    <Sparkles className="w-4 h-4" />
                                )}
                                <span>יאללה, תקצר!</span>
                            </button>
                        </div>
                    </div>

                    {error && (
                        <div className="flex items-center gap-2 text-red-600 bg-red-50 p-3 rounded-md border border-red-100">
                            <AlertCircle className="w-4 h-4" />
                            <span className="text-sm font-medium">{error}</span>
                        </div>
                    )}

                    {files.length > 0 && (
                        <div className="mt-4 space-y-2">
                            <div className="text-sm font-medium text-gray-500">קבצים נבחרים:</div>
                            {files.map((file: File, index: number) => (
                                <div key={index} className="flex items-center justify-between bg-blue-50/50 p-2 rounded-md border border-blue-100">
                                    <div className="flex items-center gap-2 truncate">
                                        <FileText className="w-4 h-4 text-blue-500" />
                                        <span className="text-sm text-gray-700 truncate">{file.name}</span>
                                    </div>
                                    <button
                                        onClick={() => removeFile(index)}
                                        className="text-gray-400 hover:text-red-500 p-1"
                                    >
                                        <X className="w-4 h-4" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}

                    {summary && (
                        <div className="mt-8 animate-in fade-in slide-in-from-top-4 duration-500">
                            <div className="flex items-center justify-between mb-2">
                                <label className="text-sm font-bold text-gray-700">תקציר מוצע (ניתן לעריכה):</label>
                                <button
                                    onClick={handleCopy}
                                    className="flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-800 transition-colors bg-blue-50 px-2.5 py-1.5 rounded-md"
                                >
                                    {copied ? (
                                        <>
                                            <Check className="w-3.5 h-3.5" />
                                            <span>הועתק!</span>
                                        </>
                                    ) : (
                                        <>
                                            <Copy className="w-3.5 h-3.5" />
                                            <span>העתק הכל</span>
                                        </>
                                    )}
                                </button>
                            </div>
                            <textarea
                                value={summary}
                                onChange={(e) => setSummary(e.target.value)}
                                className="w-full h-96 p-4 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-sans text-gray-800 leading-relaxed bg-slate-50 shadow-inner"
                                dir="rtl"
                            />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
