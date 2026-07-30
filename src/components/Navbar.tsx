import React from 'react';
import { NavLink } from 'react-router-dom';
import { Home, Edit3, BarChart2, LogOut } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { signOut } from 'firebase/auth';
import { auth } from '../firebase';

export const Navbar: React.FC = () => {
    const { currentUser } = useAuth();

    if (!currentUser) return null;

    const handleLogout = () => {
        if (confirm('האם אתה בטוח שברצונך להתנתק?')) {
            signOut(auth);
        }
    };

    return (
        <nav className="bg-white border-b border-gray-200 shadow-sm">
            <div className="w-full md:container md:mx-auto px-2 md:px-4 h-16 flex items-center justify-between">
                <div className="flex items-center gap-2 md:gap-3 text-primary font-bold text-xl">
                    <img src="/logo.png" alt="לוגו ריחן" className="h-8 md:h-12 w-auto object-contain" />
                    <span className="text-gray-800 text-lg md:text-2xl mt-1" style={{ fontFamily: 'Miriwin, sans-serif' }}>ניהול מים ריחן</span>
                </div>

                <div className="flex items-center gap-2 sm:gap-6">
                    <NavLink
                        to="/"
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-3 py-2 rounded-md transition-colors ${isActive ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:text-indigo-600'
                            }`
                        }
                    >
                        <Home className="w-5 h-5" />
                        <span className="hidden sm:inline">ראשי</span>
                    </NavLink>

                    <NavLink
                        to="/entry"
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-3 py-2 rounded-md transition-colors ${isActive ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:text-indigo-600'
                            }`
                        }
                    >
                        <Edit3 className="w-5 h-5" />
                        <span className="hidden sm:inline">הזנה</span>
                    </NavLink>

                    <NavLink
                        to="/dashboard"
                        className={({ isActive }) =>
                            `flex items-center gap-2 px-3 py-2 rounded-md transition-colors ${isActive ? 'bg-indigo-50 text-indigo-600' : 'text-gray-600 hover:text-indigo-600'
                            }`
                        }
                    >
                        <BarChart2 className="w-5 h-5" />
                        <span className="hidden sm:inline">נתונים</span>
                    </NavLink>

                    <div className="h-6 w-px bg-gray-200 mx-2"></div>

                    <button
                        onClick={handleLogout}
                        className="flex items-center gap-2 px-3 py-2 rounded-md text-red-600 hover:bg-red-50 transition-colors"
                        title="התנתק"
                    >
                        <LogOut className="w-5 h-5" />
                        <span className="hidden sm:inline">התנתק</span>
                    </button>
                </div>
            </div>
        </nav>
    );
};
