import React, { useState } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from '../firebase';
import { useNavigate } from 'react-router-dom';
import { Lock, Mail, Loader, Droplets } from 'lucide-react';

export const Login: React.FC = () => {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const navigate = useNavigate();

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setLoading(true);

        try {
            await signInWithEmailAndPassword(auth, email, password);
            navigate('/');
        } catch (err: any) {
            console.error(err);
            setError('שגיאה בהתחברות: בדוק את פרטי הכניסה.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
            <div className="max-w-md w-full bg-white rounded-xl shadow-lg p-8 border border-gray-100">
                <div className="flex flex-col items-center mb-8">
                    <div className="bg-blue-50 p-3 rounded-full mb-4">
                        <Droplets className="w-8 h-8 text-blue-600" />
                    </div>
                    <h2 className="text-2xl font-bold text-gray-900">התחברות למערכת</h2>
                    <p className="text-gray-500 mt-2">ניהול מים ריחן</p>
                </div>

                {error && (
                    <div className="bg-red-50 text-red-700 p-3 rounded-md mb-6 text-sm border border-red-100">
                        {error}
                    </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-6">
                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">אימייל</label>
                        <div className="relative">
                            <Mail className="absolute right-3 top-2.5 w-5 h-5 text-gray-400" />
                            <input
                                type="email"
                                required
                                className="w-full pr-10 pl-4 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 outline-none text-left"
                                dir="ltr"
                                placeholder="user@example.com"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-gray-700 mb-1">סיסמה</label>
                        <div className="relative">
                            <Lock className="absolute right-3 top-2.5 w-5 h-5 text-gray-400" />
                            <input
                                type="password"
                                required
                                className="w-full pr-10 pl-4 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 outline-none text-left"
                                dir="ltr"
                                placeholder="••••••••"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                            />
                        </div>
                    </div>

                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full bg-blue-600 text-white py-2 rounded-md hover:bg-blue-700 transition duration-200 font-medium flex items-center justify-center shadow-sm shadow-blue-200"
                    >
                        {loading ? <Loader className="w-5 h-5 animate-spin" /> : 'התחבר'}
                    </button>
                </form>
            </div>
        </div>
    );
};
