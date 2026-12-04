import { useState, useEffect } from 'react'
import { Download, Smartphone, X } from 'lucide-react'
import toast from 'react-hot-toast'

/**
 * Botón reutilizable para instalar la app como acceso directo PWA en el teléfono del dueño
 * - En Android/Chrome/Edge: dispara el diálogo nativo de instalación (beforeinstallprompt)
 * - En iPhone/Safari: muestra guía rápida de 2 pasos ("Compartir → Agregar a inicio")
 * - Si ya está abierta como App instalada (standalone), se oculta automáticamente.
 */
export default function InstallPwaButton({ className = '', compact = false }) {
  const [deferredPrompt, setDeferredPrompt] = useState(null)
  const [isInstalled, setIsInstalled] = useState(false)
  const [showIosGuide, setShowIosGuide] = useState(false)

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator?.standalone === true

    if (standalone) {
      setIsInstalled(true)
      return
    }

    const handleBeforeInstall = (e) => {
      e.preventDefault()
      setDeferredPrompt(e)
    }

    const handleAppInstalled = () => {
      setIsInstalled(true)
      setDeferredPrompt(null)
      toast.success('¡App instalada en tu pantalla de inicio!')
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleAppInstalled)

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  if (isInstalled) return null

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt()
      const { outcome } = await deferredPrompt.userChoice
      if (outcome === 'accepted') {
        setDeferredPrompt(null)
      }
      return
    }

    // Fallback para iOS Safari o navegadores donde el prompt aún no disparó
    setShowIosGuide(true)
  }

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        className={
          className ||
          'flex items-center gap-1.5 px-3 py-2 rounded-xl bg-beer-500/15 hover:bg-beer-500/25 text-beer-400 border border-beer-500/35 text-xs font-bold transition-all active:scale-95'
        }
        title="Instalar acceso directo en la pantalla de inicio de tu teléfono"
      >
        <Download className="w-4 h-4" />
        <span>{compact ? 'Instalar App' : 'Instalar App en Teléfono'}</span>
      </button>

      {showIosGuide && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="card max-w-sm w-full p-5 rounded-3xl bg-dark-100 border border-beer-500/40 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-beer-400 font-bold text-sm">
                <Smartphone className="w-4 h-4" />
                <span>Crear Acceso Directo en tu Teléfono</span>
              </div>
              <button
                type="button"
                onClick={() => setShowIosGuide(false)}
                className="p-1 rounded-full hover:bg-white/10 text-gray-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-gray-300 leading-relaxed">
              <p>
                <strong className="text-white">En Android (Chrome):</strong> Toca los{' '}
                <strong className="text-beer-400">3 puntitos (⋮)</strong> arriba a la derecha y elige{' '}
                <strong className="text-white">"Instalar aplicación"</strong> o{' '}
                <strong className="text-white">"Agregar a la pantalla principal"</strong>.
              </p>
              <p>
                <strong className="text-white">En iPhone (Safari):</strong> Toca el botón{' '}
                <strong className="text-beer-400">Compartir (⬆️)</strong> abajo y selecciona{' '}
                <strong className="text-white">"Agregar a inicio"</strong>.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="btn-primary w-full py-2.5 text-xs"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </>
  )
}
