import { Link, useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/useAuth';
import { MOD, openCommandPalette, openShortcuts } from '../lib/shortcuts';

export default function Navbar() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = async () => {
    await logout().catch(() => undefined); // signed out locally even if the request fails
    navigate('/login');
  };

  if (!user) return null;

  return (
    <nav className="fixed top-0 left-0 right-0 z-50 bg-surface-800/80 backdrop-blur-xl border-b border-gray-800">
      <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
        {/* Logo */}
        <Link to="/dashboard" className="flex items-center gap-3 group">
          <div className="w-8 h-8 bg-gradient-to-br from-brand-500 to-purple-600 rounded-lg flex items-center justify-center text-white font-bold text-sm shadow-lg shadow-brand-500/20 group-hover:shadow-brand-500/40 transition-shadow">
            AI
          </div>
          <span className="font-semibold text-gray-100 hidden sm:block">
            Codebase Assistant
          </span>
        </Link>

        {/* Navigation Links */}
        <div className="flex items-center gap-2">
          <Link
            to="/dashboard"
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              location.pathname === '/dashboard'
                ? 'bg-brand-600/20 text-brand-400'
                : 'text-gray-400 hover:text-gray-200 hover:bg-surface-700/50'
            }`}
          >
            Dashboard
          </Link>
          <button
            onClick={openCommandPalette}
            className="hidden md:flex items-center gap-3 ml-2 pl-3 pr-2 py-1.5 rounded-lg text-sm text-gray-500 bg-surface-900/60 border border-gray-800 hover:border-gray-700 hover:text-gray-300 transition-colors"
            title="Jump to a project, tab or file"
          >
            <span>🔍 Search…</span>
            <kbd className="px-1.5 py-0.5 rounded border border-gray-700 text-[11px] font-sans">{MOD} K</kbd>
          </button>
          <button
            onClick={openShortcuts}
            className="hidden md:flex w-8 h-8 items-center justify-center rounded-lg text-gray-500 hover:text-gray-300 hover:bg-surface-700/50 text-sm"
            title="Keyboard shortcuts (?)"
            aria-label="Keyboard shortcuts"
          >
            ?
          </button>
        </div>

        {/* User Menu */}
        <div className="flex items-center gap-4">
          <div className="hidden sm:flex items-center gap-2">
            <div className="w-8 h-8 bg-gradient-to-br from-brand-400 to-purple-500 rounded-full flex items-center justify-center text-white text-xs font-bold">
              {user.name.charAt(0).toUpperCase()}
            </div>
            <span className="text-sm text-gray-300">{user.name}</span>
          </div>
          <button
            onClick={handleLogout}
            className="text-sm text-gray-400 hover:text-red-400 transition-colors px-3 py-1.5 rounded-lg hover:bg-red-500/10"
          >
            Logout
          </button>
        </div>
      </div>
    </nav>
  );
}
