import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { EmpresaProvider } from './context/EmpresaContext';
import { InventarioProvider } from './context/InventarioContext';
import { FinanzasProvider } from './context/FinanzasContext';
import { CRMProvider } from './context/CRMContext';
import { usePermission } from './hooks/usePermission';
import CRM from './pages/CRM';
import MainLayout from './components/layout/MainLayout';
import Login from './pages/Login';
import Principal from './pages/Principal';
import Perfil from './pages/Perfil';
import Inventario from './pages/Inventario';
import Lotes from './pages/Lotes';
import Transpasos from './pages/Transpasos';
import Ventas from './pages/Ventas';
import TBF from './pages/TBF';
import Graficos from './pages/Graficos';
import Promociones from './pages/Promociones';
import Caja from './pages/Caja';
import Calendario from './pages/Calendario';
import Kardex from './pages/Kardex';
import Rendiciones from './pages/Rendiciones';

// Empresa subpages
import DatosUbi from './pages/empresa/DatosUbi';
import SeriesCo from './pages/empresa/SeriesCo';
import Sucursales from './pages/empresa/Sucursales';
import RolesPer from './pages/empresa/RolesPer';
import Usuarios from './pages/empresa/Usuarios';
import MetodosPago from './pages/empresa/MetodosPago';
import Auditoria from './pages/empresa/Auditoria';
import { EmpresaLayout } from './pages/Empresa';

// Protects routes from unauthenticated access
const ProtectedRoute = ({ children }) => {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }
  return children;
};

const AdminMasterRoute = ({ children }) => {
  const { can } = usePermission();
  return can('empresa', 'VER') ? children : <Navigate to="/principal" replace />;
};

const ModuleProtectedRoute = ({ children, moduleKey }) => {
  const { can } = usePermission();
  return can(moduleKey, 'VER') ? children : <Navigate to="/principal" replace />;
};

const VentasRedirectToProductos = () => {
  const location = useLocation();
  return <Navigate to="/ventas/productos" state={location.state} replace />;
};

function AppRoutes() {
  return (
    <Routes>
      {/* Public */}
      <Route path="/login" element={<Login />} />

      {/* Protected: wrapped inside MainLayout */}
      <Route
        path="/"
        element={
          <ProtectedRoute>
            <MainLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<Navigate to="/principal" replace />} />
        <Route path="principal" element={<Principal />} />
        <Route path="perfil" element={<Perfil />} />
        
        {/* Empresa modular routes (Strictly protected by AdminMasterRoute) */}
        <Route path="empresa" element={<AdminMasterRoute><EmpresaLayout /></AdminMasterRoute>}>
          <Route index element={<Navigate to="/empresa/datos-ubi" replace />} />
          <Route path="datos-ubi" element={<DatosUbi />} />
          <Route path="series-co" element={<SeriesCo />} />
          <Route path="sucursales" element={<Sucursales />} />
          <Route path="roles-per" element={<RolesPer />} />
          <Route path="usuarios" element={<Usuarios />} />
          <Route path="metodos-pago" element={<MetodosPago />} />
          <Route path="auditoria" element={<Auditoria />} />
        </Route>

        <Route path="graficos" element={<ModuleProtectedRoute moduleKey="graficos"><Graficos /></ModuleProtectedRoute>} />
        <Route path="ventas" element={<ModuleProtectedRoute moduleKey="ventas"><Ventas /></ModuleProtectedRoute>}>
          <Route index element={<VentasRedirectToProductos />} />
          <Route path="productos" element={null} />
          <Route path="cliente" element={null} />
          <Route path="cotizar" element={null} />
          <Route path="pagar" element={null} />
          <Route path="*" element={<VentasRedirectToProductos />} />
        </Route>
        <Route path="tbf" element={<ModuleProtectedRoute moduleKey="tbf"><TBF /></ModuleProtectedRoute>} />
        <Route path="inventario" element={<Navigate to="/inventario/productos" replace />} />
        <Route path="inventario/kardex" element={<ModuleProtectedRoute moduleKey="inventario"><Kardex /></ModuleProtectedRoute>} />
        <Route path="inventario/lotes" element={<ModuleProtectedRoute moduleKey="lotes"><Lotes /></ModuleProtectedRoute>} />
        <Route path="inventario/:seccion" element={<ModuleProtectedRoute moduleKey="inventario"><Inventario /></ModuleProtectedRoute>} />
        <Route path="kardex" element={<Navigate to="/inventario/kardex" replace />} />
        <Route path="lotes" element={<Navigate to="/inventario/lotes" replace />} />
        <Route path="transpasos" element={<ModuleProtectedRoute moduleKey="transpasos"><Transpasos /></ModuleProtectedRoute>} />
        <Route path="promociones" element={<ModuleProtectedRoute moduleKey="promociones"><Promociones /></ModuleProtectedRoute>} />
        <Route path="caja" element={<ModuleProtectedRoute moduleKey="caja"><Caja /></ModuleProtectedRoute>} />
        
        <Route path="tesoreria" element={<Navigate to="/tesoreria/cuentas-por-cobrar" replace />} />
        <Route path="tesoreria/:seccion" element={<ModuleProtectedRoute moduleKey="rendiciones_cxc_cxp"><Rendiciones /></ModuleProtectedRoute>} />
        <Route path="rendiciones" element={<Navigate to="/tesoreria/rendiciones-gasto" replace />} />
        <Route path="finanzas/estado-resultados" element={<Navigate to="/tesoreria/estado-resultados" replace />} />
        <Route path="finanzas/estado-resultados/:viewMode" element={<Navigate to="/tesoreria/estado-resultados" replace />} />
        <Route path="pyl" element={<Navigate to="/tesoreria/estado-resultados" replace />} />
        <Route path="p-and-l" element={<Navigate to="/tesoreria/estado-resultados" replace />} />
        <Route path="estado-resultados" element={<Navigate to="/tesoreria/estado-resultados" replace />} />
        <Route path="crm" element={<ModuleProtectedRoute moduleKey="crm"><CRM /></ModuleProtectedRoute>} />
        <Route path="calendario" element={<ModuleProtectedRoute moduleKey="calendario"><Calendario /></ModuleProtectedRoute>} />
        <Route path="usuarios" element={<Navigate to="/empresa/usuarios" replace />} />
        <Route path="herramientas" element={<Navigate to="/empresa/datos-ubi" replace />} />
      </Route>

      {/* Catch-all */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

function App() {
  return (
    <AuthProvider>
      <EmpresaProvider>
        <InventarioProvider>
          <FinanzasProvider>
          <CRMProvider>
          <ThemeProvider>
            <Router>
              <AppRoutes />
            </Router>
          </ThemeProvider>
          </CRMProvider>
          </FinanzasProvider>
        </InventarioProvider>
      </EmpresaProvider>
    </AuthProvider>
  );
}

export default App;
