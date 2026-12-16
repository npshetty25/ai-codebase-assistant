import { useState, useEffect, type ReactNode } from 'react';
import { authAPI } from '../services/api';
import { AuthContext, type User } from './auth';

/**
 * The session lives in an httpOnly cookie set by the server, so scripts never
 * see the token. On load we ask the server who we are.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Older versions kept the token in localStorage; don't leave it there
    localStorage.removeItem('token');
    localStorage.removeItem('user');

    authAPI
      .getMe()
      .then((res) => setUser(res.data.data.user))
      .catch(() => setUser(null))
      .finally(() => setIsLoading(false));
  }, []);

  const login = async (email: string, password: string) => {
    const res = await authAPI.login({ email, password });
    setUser(res.data.data.user);
  };

  const register = async (name: string, email: string, password: string) => {
    const res = await authAPI.register({ name, email, password });
    setUser(res.data.data.user);
  };

  const logout = async () => {
    try {
      await authAPI.logout();
    } finally {
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider value={{ user, isLoading, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
