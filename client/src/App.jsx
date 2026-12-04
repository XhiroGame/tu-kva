import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AppProvider } from '@/context/AppContext'

// Pages
import LandingPage from '@/pages/LandingPage'
import ClientPage from '@/pages/ClientPage'
import PlayerPage from '@/pages/PlayerPage'
import RemoteControlPage from '@/pages/RemoteControlPage'
import AdminLoginPage from '@/pages/AdminLoginPage'
import AdminDashboardPage from '@/pages/AdminDashboardPage'
import SuperAdminLoginPage from '@/pages/SuperAdminLoginPage'
import SuperAdminDashboardPage from '@/pages/SuperAdminDashboardPage'
import NotFoundPage from '@/pages/NotFoundPage'

// Guards
import ProtectedRoute from '@/components/ui/ProtectedRoute'
import SuperAdminRoute from '@/components/ui/SuperAdminRoute'
import ErrorBoundary from '@/components/ui/ErrorBoundary'
import { useApp } from '@/context/AppContext'

function PlayerDefaultRedirect() {
  const { business } = useApp()
  const targetSlug = business?.slug || 'tu-kva'
  return <Navigate to={`/player/${targetSlug}`} replace />
}

/**
 * CJ SYSTEMS - Main App Router (Multi-Tenant SaaS)
 *
 * Routes:
 *   /                              → Landing Page Comercial (CJ Systems - Ing. Ciro José)
 *   /:businessSlug/table/:qrToken  → Client interface (mobile, via QR)
 *   /player/:businessSlug          → Central music player (connected to sound system)
 *   /admin/login                   → Admin authentication
 *   /admin/dashboard               → Protected admin & CJ Systems SuperAdmin panel
 */
function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppProvider>
        <Routes>
          {/* Landing Page Comercial de CJ Systems */}
          <Route path="/" element={<LandingPage />} />

          {/* Client interface - accessed via QR code */}
          <Route
            path="/:businessSlug/table/:qrToken"
            element={<ClientPage />}
          />

          {/* Central music player - solo accesible si se ha iniciado sesión en el Dashboard */}
          <Route
            path="/player"
            element={
              <ProtectedRoute>
                <PlayerDefaultRedirect />
              </ProtectedRoute>
            }
          />
          <Route
            path="/player/:businessSlug"
            element={
              <ProtectedRoute>
                <PlayerPage />
              </ProtectedRoute>
            }
          />

          {/* Control Remoto Móvil (Sin audio — manipula el reproductor del PC sin interferirse) */}
          <Route
            path="/remote/:businessSlug"
            element={
              <ProtectedRoute>
                <RemoteControlPage />
              </ProtectedRoute>
            }
          />

          {/* SuperAdmin portal exclusivo de CJ Systems (Ing. Ciro José) */}
          <Route path="/superadmin/login" element={<SuperAdminLoginPage />} />
          <Route
            path="/superadmin"
            element={
              <SuperAdminRoute>
                <SuperAdminDashboardPage />
              </SuperAdminRoute>
            }
          />

          {/* Admin authentication (Clientes — genérico y exclusivo por negocio /:businessSlug/login) */}
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route path="/:businessSlug/login" element={<AdminLoginPage />} />

          {/* Protected admin routes (Panel limpio del establecimiento cliente) */}
          <Route
            path="/admin/*"
            element={
              <ProtectedRoute>
                <AdminDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* 404 */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </AppProvider>
      </BrowserRouter>
    </ErrorBoundary>
  )
}

export default App
