import { createContext, useContext, useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { getAdminProfile } from '@/lib/api'
import { applyBusinessTheme } from '@/lib/theme'

/**
 * Global App Context for CJ Systems — Plataforma Musical Multi-Negocio
 * Manages: auth session, user role (admin / superadmin), active business info, loading state
 */

const AppContext = createContext(null)

const SUPERADMIN_BIZ_KEY = 'cj_superadmin_active_business'

export function AppProvider({ children }) {
  const [session, setSession]         = useState(null)
  const [user, setUser]               = useState(null)
  const [business, setBusinessState]  = useState(() => {
    try {
      const saved = sessionStorage.getItem(SUPERADMIN_BIZ_KEY)
      return saved ? JSON.parse(saved) : null
    } catch {
      return null
    }
  })
  const [isSuperAdmin, setIsSuperAdmin] = useState(false)
  const [isLoading, setIsLoading]     = useState(true)
  const [isProfileLoading, setIsProfileLoading] = useState(false)

  const setBusiness = (nextBizOrUpdater) => {
    setBusinessState((prev) => {
      const resolved =
        typeof nextBizOrUpdater === 'function' ? nextBizOrUpdater(prev) : nextBizOrUpdater
      try {
        if (resolved) {
          sessionStorage.setItem(SUPERADMIN_BIZ_KEY, JSON.stringify(resolved))
        } else {
          sessionStorage.removeItem(SUPERADMIN_BIZ_KEY)
        }
      } catch {}
      return resolved
    })
  }

  const syncUserProfile = async (currentSession) => {
    if (!currentSession?.user) {
      setBusiness(null)
      setIsSuperAdmin(false)
      setIsProfileLoading(false)
      return
    }

    setIsProfileLoading(true)
    try {
      const res = await getAdminProfile()
      if (res?.success && res.data) {
        const superFlag = Boolean(res.data.user?.isSuperAdmin)
        setIsSuperAdmin(superFlag)

        // Si es SuperAdmin y ya seleccionó un cliente para soporte (guardado en sessionStorage),
        // respetar ese cliente; si es un cliente normal, SIEMPRE usar su negocio real del servidor
        let savedSuperBiz = null
        if (superFlag) {
          try {
            const raw = sessionStorage.getItem(SUPERADMIN_BIZ_KEY)
            if (raw) savedSuperBiz = JSON.parse(raw)
          } catch {}
        } else {
          try {
            sessionStorage.removeItem(SUPERADMIN_BIZ_KEY)
          } catch {}
        }

        const effectiveBiz = savedSuperBiz || res.data.business
        if (effectiveBiz) {
          setBusinessState(effectiveBiz)
          applyBusinessTheme(effectiveBiz.branding)
        }
      }
    } catch (err) {
      console.warn('No se pudo cargar perfil extendido, usando metadata del usuario:', err)
      const fallbackSlug = currentSession.user?.user_metadata?.business_slug || 'tu-kva'
      const fallbackName = currentSession.user?.user_metadata?.business_name || 'Tu K-VA'
      setBusinessState((prev) =>
        prev || {
          id: 'a1b2c3d4-0000-0000-0000-000000000001',
          name: fallbackName,
          slug: fallbackSlug,
        }
      )
    } finally {
      setIsProfileLoading(false)
    }
  }

  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      setSession(session)
      setUser(session?.user ?? null)
      if (session) {
        await syncUserProfile(session)
      }
      setIsLoading(false)
    })

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setSession(session)
        setUser(session?.user ?? null)
        if (session) {
          syncUserProfile(session)
        } else {
          setBusiness(null)
          setIsSuperAdmin(false)
        }
      }
    )

    return () => subscription.unsubscribe()
  }, [])

  const signOut = async () => {
    await supabase.auth.signOut()
    setBusiness(null)
    setIsSuperAdmin(false)
  }

  const value = {
    session,
    user,
    business,
    setBusiness,
    isSuperAdmin,
    isLoading: isLoading || isProfileLoading,
    isAuthenticated: !!session,
    signOut,
    refreshProfile: () => syncUserProfile(session),
  }

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  )
}

/**
 * Hook to access global app context.
 * Must be used within <AppProvider>.
 */
export function useApp() {
  const context = useContext(AppContext)
  if (!context) {
    throw new Error('useApp must be used within an AppProvider')
  }
  return context
}

export default AppContext
