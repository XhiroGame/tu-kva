import { useState, useEffect } from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { useApp } from '@/context/AppContext'
import { getPublicBusinessInfo } from '@/lib/api'
import { applyBusinessTheme } from '@/lib/theme'
import Logo from '@/components/ui/Logo'
import { Mail, Lock, Loader2, Eye, EyeOff } from 'lucide-react'
import toast from 'react-hot-toast'

/**
 * Admin Login Page
 * Routes:
 *   /admin/login          → Login genérico CJ Systems
 *   /:businessSlug/login  → Login exclusivo y personalizado con marca, logo y colores del negocio
 */
function AdminLoginPage() {
  const { isAuthenticated } = useApp()
  const { businessSlug } = useParams()
  const location = useLocation()
  const from = location.state?.from?.pathname || '/admin/dashboard'

  const [email, setEmail]               = useState('')
  const [password, setPassword]         = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading]       = useState(false)
  const [brandInfo, setBrandInfo]       = useState(null)

  useEffect(() => {
    if (!businessSlug) {
      setBrandInfo(null)
      applyBusinessTheme({ primaryColor: '#f59e0b', secondaryColor: '#f97316' })
      return
    }

    let mounted = true
    getPublicBusinessInfo(businessSlug)
      .then((res) => {
        if (!mounted || !res?.success || !res.data) return
        setBrandInfo(res.data)
        if (res.data.branding) {
          applyBusinessTheme(res.data.branding)
        }
      })
      .catch(() => {
        if (mounted) setBrandInfo(null)
      })

    return () => {
      mounted = false
    }
  }, [businessSlug])

  // Already logged in → redirect
  if (isAuthenticated) {
    return <Navigate to={from} replace />
  }

  const handleLogin = async (e) => {
    e.preventDefault()

    if (!email || !password) {
      toast.error('Por favor completa todos los campos')
      return
    }

    setIsLoading(true)
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
      toast.success(`¡Bienvenido al panel${brandInfo?.name ? ` de ${brandInfo.name}` : ''}!`)
    } catch (error) {
      toast.error(
        error.message === 'Invalid login credentials'
          ? 'Credenciales incorrectas'
          : 'Error al iniciar sesión'
      )
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="relative min-h-screen bg-dark-200 flex flex-col items-center justify-center p-6 overflow-hidden">
      {/* Background gradient */}
      <div className="absolute inset-0 bg-gradient-radial from-beer-500/5 via-transparent to-transparent pointer-events-none" />

      <div className="w-full max-w-sm relative">
        {/* Logo dinámico del negocio si entró por /:businessSlug/login, o CJ Systems si entró por /admin/login */}
        <div className="text-center mb-10">
          <Logo
            size="lg"
            businessName={brandInfo?.name || 'CJ SYSTEMS'}
            subtitle={brandInfo?.branding?.subtitle || 'Plataforma Musical para Bares'}
            logoUrl={brandInfo?.branding?.logoUrl || ''}
          />
        </div>

        {/* Login card */}
        <div className="card p-6 shadow-beer">
          <h2 className="text-xl font-display font-bold text-white mb-1">
            {brandInfo?.name ? `Panel de ${brandInfo.name}` : 'Acceso a Establecimientos'}
          </h2>
          <p className="text-gray-400 text-sm mb-6">
            Ingresa con la cuenta de administrador de tu negocio
          </p>

          <form onSubmit={handleLogin} className="space-y-4">
            {/* Email */}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-300">
                Correo electrónico
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@tubar.com"
                  className="input-field pl-10"
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-gray-300">
                Contraseña
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="input-field pl-10 pr-10"
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-300 transition-colors"
                >
                  {showPassword
                    ? <EyeOff className="w-4 h-4" />
                    : <Eye className="w-4 h-4" />
                  }
                </button>
              </div>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={isLoading}
              className="btn-primary w-full flex items-center justify-center gap-2 mt-6"
            >
              {isLoading ? (
                <><Loader2 className="w-5 h-5 animate-spin" /> Ingresando...</>
              ) : (
                'Iniciar sesión'
              )}
            </button>
          </form>
        </div>

        <p className="text-center text-gray-500 text-xs mt-6">
          <strong className="text-beer-400">CJ Systems</strong> © {new Date().getFullYear()} — Ing. Ciro José
        </p>
      </div>
    </div>
  )
}

export default AdminLoginPage
