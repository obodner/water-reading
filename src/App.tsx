import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { Home } from './pages/Home';
import { BatchEntry } from './pages/BatchEntry';
import { Dashboard } from './pages/Dashboard';
import { Login } from './pages/Login';
import { AuthProvider } from './contexts/AuthContext';
import { PrivateRoute } from './components/PrivateRoute';

function App() {
    return (
        <BrowserRouter>
            <AuthProvider>
                <div className="min-h-screen bg-slate-50 text-slate-900 w-full overflow-x-hidden">
                    <Navbar />
                    <main className="w-full md:max-w-7xl md:mx-auto py-4 md:py-8 px-0 md:px-4">
                        <Routes>
                            <Route path="/login" element={<Login />} />

                            <Route path="/" element={
                                <PrivateRoute>
                                    <Home />
                                </PrivateRoute>
                            } />

                            <Route path="/entry" element={
                                <PrivateRoute>
                                    <BatchEntry />
                                </PrivateRoute>
                            } />

                            <Route path="/dashboard" element={
                                <PrivateRoute>
                                    <Dashboard />
                                </PrivateRoute>
                            } />

                            <Route path="*" element={<Navigate to="/" replace />} />
                        </Routes>
                    </main>
                </div>
            </AuthProvider>
        </BrowserRouter>
    );
}

export default App;
