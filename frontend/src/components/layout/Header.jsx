import React, { useState, useEffect } from 'react';
import ThemeToggle from '../ui/ThemeToggle';
import { useTheme } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useDS } from '../../hooks/useDS';
import { isApiEnabled } from '../../services/apiClient';

const getProfileData = (currentUser) => {
  if (!currentUser) return { sexo: 'Masculino', name: 'USUARIO' };
  if (isApiEnabled()) {
    return {
      sexo: currentUser.sexo || 'Masculino',
      name: currentUser.name || 'USUARIO',
    };
  }
  if (currentUser.rol === 'MASTER' || currentUser.role === 'Master') {
    try {
      const saved = localStorage.getItem('ersoft_profile');
      if (saved) {
        const p = JSON.parse(saved);
        return {
          sexo: currentUser.sexo || p.sexo || 'Masculino',
          name: currentUser.name || p.name || 'USUARIO',
        };
      }
    } catch {
      // Ignorar error al parsear perfil
    }
    return { sexo: currentUser.sexo || 'Masculino', name: currentUser.name || 'USUARIO' };
  }
  try {
    const savedUsersStr = localStorage.getItem('ersoft_usuarios');
    if (savedUsersStr) {
      const usersList = JSON.parse(savedUsersStr);
      const found = usersList.find((u) => String(u.id) === String(currentUser.id));
      if (found) {
        return {
          sexo: currentUser.sexo || found.sexo || 'Masculino',
          name: currentUser.name || found.name || 'USUARIO',
        };
      }
    }
  } catch {
    // Ignorar error al parsear usuarios
  }
  return { sexo: currentUser.sexo || 'Masculino', name: currentUser.name || 'USUARIO' };
};

const Header = () => {
  const { theme } = useTheme();
  const ds = useDS();
  const { user } = useAuth();
  const [profileData, setProfileData] = useState(() => getProfileData(user));

  // Re-read name + gender whenever user changes or storage is updated
  useEffect(() => {
    setProfileData(getProfileData(user));
  }, [user]);

  useEffect(() => {
    const onStorage = () => setProfileData(getProfileData(user));
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [user]);

  const bgClass   = ds.headerBg;
  const textClass = theme === 'dark' ? 'text-white' : 'text-black';
  const roleClass = theme === 'dark' ? 'text-gray-300' : 'text-gray-700';

  const greeting    = profileData.sexo === 'Femenino' ? 'Bienvenida' : 'Bienvenido';
  const displayName = (profileData.name || 'USUARIO').toUpperCase();

  return (
    <header className={`flex items-center justify-between px-8 py-4 border-b transition-colors duration-300 ${bgClass}`}>
      {/* Welcome text */}
      <h2 className={`text-xl font-bold ${textClass}`}>
        {greeting}, {displayName}
      </h2>

      {/* Role and theme */}
      <div className="flex items-center gap-4">
        <span className={`font-medium ${roleClass}`}>{user?.rol || 'MASTER'}</span>
        <ThemeToggle />
      </div>
    </header>
  );
};

export default Header;
