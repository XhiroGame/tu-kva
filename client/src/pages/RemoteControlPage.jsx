import React, { useState, useEffect, useRef } from 'react'
import { useParams, Link } from 'react-router-dom'
import {
  Play,
  Pause,
  SkipForward,
  Volume1,
  Volume2,
  VolumeX,
  Minus,
  Search,
  Plus,
  Zap,
  Trash2,
  ArrowUp,
  ArrowDown,
  Radio,
  Smartphone,
  MonitorSpeaker,
  RefreshCw,
  Loader2,
  X,
  LayoutDashboard,
  CheckCircle2,
  WifiOff,
  Eye,
} from 'lucide-react'
import toast from 'react-hot-toast'

import Logo from '@/components/ui/Logo'
import InstallPwaButton from '@/components/ui/InstallPwaButton'
import SearchBar from '@/components/ui/SearchBar'
import BillingReminderModal from '@/components/ui/BillingReminderModal'
import { formatDuration, getSongBadges } from '@/components/queue/SongCard'
import {
  getQueue,
  searchSongs,
  addToQueue,
  updateQueueItem,
  removeFromQueue,
  reorderQueue,
  sendRemoteCommandApi,
} from '@/lib/api'
import { supabase } from '@/lib/supabase'
import { applyBusinessTheme } from '@/lib/theme'

/**
 * Control Remoto Móvil (DJ / Barra) — CJ Systems
 * Route: /remote/:businessSlug
 *
 * NO reproduce audio ni carga el video de YouTube en el teléfono.
 * Envía órdenes en tiempo real al Reproductor Central del PC (/player/:businessSlug),
 * por lo que el dueño puede bloquear/apagar la pantalla de su teléfono sin interrumpir la música.
 */
export default function RemoteControlPage() {
  const { businessSlug = 'tu-kva' } = useParams()

  const [businessId, setBusinessId] = useState(null)
  const [businessName, setBusinessName] = useState('Mi Bar')
  const [businessBranding, setBusinessBranding] = useState({
    subtitle: 'Control Remoto DJ',
    logoUrl: '',
  })
  const [playerActive, setPlayerActive] = useState(false)
  const [currentTrack, setCurrentTrack] = useState(null)
  const [queue, setQueue] = useState([])
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [volume, setVolume] = useState(80)
  const volumeSendTimeoutRef = useRef(null)

  // Buscador móvil
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [isSearching, setIsSearching] = useState(false)
  const [busySongId, setBusySongId] = useState(null)
  const [previewSong, setPreviewSong] = useState(null)

  const remoteChannelRef = useRef(null)

  // Cargar cola y estado actual del Reproductor del PC
  const fetchState = async (showSpinner = false) => {
    if (showSpinner) setIsRefreshing(true)
    try {
      const res = await getQueue(businessSlug)
      if (res?.success) {
        if (res.business?.id) setBusinessId((prev) => prev || res.business.id)
        if (res.business?.name) setBusinessName(res.business.name)
        if (res.business?.branding) {
          setBusinessBranding((prev) => ({ ...prev, ...res.business.branding }))
          applyBusinessTheme(res.business.branding)
        }
        setPlayerActive(Boolean(res.playerActive))
        setCurrentTrack(res.currentTrack || null)
        setQueue(res.queue || [])
      }
    } catch (err) {
      console.warn('Error syncing remote state:', err)
    } finally {
      if (showSpinner) setIsRefreshing(false)
    }
  }

  // Suscripción en tiempo real filtrada por negocio + canal Broadcast para enviar comandos al PC
  useEffect(() => {
    fetchState(true)

    const cmdChannel = supabase.channel(`remote-control-${businessSlug}`).subscribe()
    remoteChannelRef.current = cmdChannel

    const poll = setInterval(() => fetchState(false), 7000)

    return () => {
      supabase.removeChannel(cmdChannel)
      remoteChannelRef.current = null
      clearInterval(poll)
    }
  }, [businessSlug])

  useEffect(() => {
    if (!businessId) return
    const dbChannel = supabase
      .channel(`remote-db-${businessId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'playlist_queue', filter: `business_id=eq.${businessId}` },
        () => {
          fetchState(false)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(dbChannel)
    }
  }, [businessId])

  // Enviar comando en vivo al Reproductor Central del PC (Doble vía: API HTTP garantizada + Supabase Broadcast instantáneo)
  const sendCommand = async (action, label, extraPayload = {}) => {
    const cmdId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const payload = { id: cmdId, action, ...extraPayload, sentAt: Date.now() }

    try {
      // 1. Vía HTTP al backend (entrega 100% garantizada)
      const apiPromise = sendRemoteCommandApi(businessSlug, payload)

      // 2. Vía Broadcast instantáneo (latencia < 100ms si ambos WebSockets están conectados)
      if (remoteChannelRef.current) {
        remoteChannelRef.current
          .send({
            type: 'broadcast',
            event: 'remote_command',
            payload,
          })
          .catch(() => {})
      }

      await apiPromise
      if (label) toast.success(label, { id: 'remote-action', duration: 1800 })
      if (action !== 'set_volume') {
        setTimeout(() => fetchState(false), 700)
      }
    } catch {
      toast.error('No se pudo enviar el comando al computador')
    }
  }

  // Cambiar volumen del Reproductor Central del PC (con debounce suave para la barra deslizante)
  const handleVolumeChange = (nextVol, immediate = false) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(nextVol))))
    setVolume(clamped)

    if (volumeSendTimeoutRef.current) {
      clearTimeout(volumeSendTimeoutRef.current)
    }

    if (immediate) {
      sendCommand('set_volume', `Volumen del PC: ${clamped}%`, { volume: clamped })
    } else {
      volumeSendTimeoutRef.current = setTimeout(() => {
        sendCommand('set_volume', null, { volume: clamped })
      }, 120)
    }
  }

  // Búsqueda musical para el dueño / DJ
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([])
      setIsSearching(false)
      return
    }

    setIsSearching(true)
    const timer = setTimeout(async () => {
      try {
        const res = await searchSongs(searchQuery.trim(), { limit: 25 })
        if (res?.data) {
          setSearchResults(res.data.filter((s) => s.duration > 30 && s.duration < 600))
        }
      } catch (err) {
        console.warn('Remote search error:', err)
      } finally {
        setIsSearching(false)
      }
    }, 220)

    return () => clearTimeout(timer)
  }, [searchQuery])

  // Sonar Ya en el PC desde el teléfono
  const handlePlayNow = async (song) => {
    if (busySongId) return
    setBusySongId(`play-${song.provider_song_id}`)
    try {
      const queueRes = await addToQueue({ businessSlug, song })
      if (queueRes?.data?.id) {
        await updateQueueItem(queueRes.data.id, { status: 'playing' })
        await sendCommand('sync_queue')
      }
      toast.success(`Enviado al PC: ${song.title}`)
      setIsSearchOpen(false)
      setSearchQuery('')
      fetchState(false)
    } catch (err) {
      toast.error(err.message || 'No se pudo enviar la canción')
      if (err?.data?.code === 'SONG_BLOCKED') {
        const blockedId = String(song.provider_song_id)
        setSearchResults((prev) => prev.filter((s) => String(s.provider_song_id) !== blockedId))
      }
    } finally {
      setBusySongId(null)
    }
  }

  // Agregar a la fila del PC desde el teléfono
  const handleAddToQueue = async (song) => {
    if (busySongId) return
    setBusySongId(`queue-${song.provider_song_id}`)
    try {
      await addToQueue({ businessSlug, song })
      toast.success(`Agregada a la fila: ${song.title}`)
      setIsSearchOpen(false)
      setSearchQuery('')
      fetchState(false)
    } catch (err) {
      toast.error(err.message || 'No se pudo agregar a la fila')
      if (err?.data?.code === 'SONG_BLOCKED') {
        const blockedId = String(song.provider_song_id)
        setSearchResults((prev) => prev.filter((s) => String(s.provider_song_id) !== blockedId))
      }
    } finally {
      setBusySongId(null)
    }
  }

  // Eliminar una canción de la fila
  const handleRemove = async (itemId, title) => {
    try {
      await removeFromQueue(itemId)
      setQueue((prev) => prev.filter((i) => i.id !== itemId))
      toast.success(`"${title}" eliminada de la fila`)
    } catch (err) {
      toast.error(err.message || 'No se pudo eliminar')
    }
  }

  // Mover canción arriba o abajo en la fila (ideal para pantallas táctiles)
  const handleMove = async (index, direction) => {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= queue.length) return

    const prev = [...queue]
    const next = [...queue]
    const [moved] = next.splice(index, 1)
    next.splice(targetIndex, 0, moved)

    setQueue(next)
    try {
      await reorderQueue(next.map((i) => i.id))
      toast.success('Orden actualizado', { id: 'remote-order', duration: 1500 })
    } catch {
      setQueue(prev)
      toast.error('No se pudo reordenar')
    }
  }

  return (
    <div className="min-h-[100dvh] bg-dark-950 text-white font-sans flex flex-col justify-between pb-28 overflow-x-clip">
      <BillingReminderModal businessSlug={businessSlug} businessName={businessName} />
      <div className="w-full max-w-lg mx-auto px-4 pt-4 space-y-4">
        {/* Cabecera Móvil */}
        <header className="flex items-center justify-between border-b border-white/10 pb-3">
          <Logo
            size="sm"
            businessName={businessName}
            subtitle="Control Remoto DJ"
            logoUrl={businessBranding.logoUrl}
          />

          <div className="flex items-center gap-2">
            <InstallPwaButton compact />
            <Link
              to="/admin/dashboard"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300"
              title="Panel Administrativo"
            >
              <LayoutDashboard className="w-4 h-4 text-beer-400" />
            </Link>
            <button
              type="button"
              onClick={() => fetchState(true)}
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300"
              title="Sincronizar"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-beer-400' : ''}`} />
            </button>
          </div>
        </header>

        {/* Estado de conexión con el Computador Central */}
        <div
          className={`px-3.5 py-2.5 rounded-2xl border flex items-center justify-between text-xs ${
            playerActive
              ? 'bg-green-500/10 border-green-500/30 text-green-300'
              : 'bg-yellow-500/10 border-yellow-500/30 text-yellow-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {playerActive ? (
              <CheckCircle2 className="w-4 h-4 text-green-400 flex-shrink-0" />
            ) : (
              <WifiOff className="w-4 h-4 text-yellow-400 flex-shrink-0" />
            )}
            <span className="font-semibold">
              {playerActive
                ? 'Conectado al PC del sonido (Puedes bloquear tu pantalla)'
                : 'PC en pausa o sin reproductor abierto'}
            </span>
          </div>
          <Smartphone className="w-4 h-4 opacity-70 flex-shrink-0" />
        </div>

        {/* Tarjeta: Sonando Ahora en el PC + Controles Remotos */}
        <div className="card p-4 rounded-3xl bg-gradient-to-br from-beer-950/40 via-dark-50 to-dark-100 border border-beer-500/30 space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-beer-400 flex items-center gap-1.5">
              <MonitorSpeaker className="w-3.5 h-3.5" />
              <span>Sonando en el Computador</span>
            </span>
            <span className="badge-beer text-[10px]">Modo Remoto (Sin Audio)</span>
          </div>

          {currentTrack?.songs ? (
            <div className="flex items-center gap-3.5">
              <div className="w-16 h-16 rounded-2xl overflow-hidden bg-black border border-white/10 flex-shrink-0">
                {currentTrack.songs.thumbnail_url && (
                  <img
                    src={currentTrack.songs.thumbnail_url}
                    alt={currentTrack.songs.title}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="font-display font-bold text-sm sm:text-base text-white line-clamp-2 leading-snug">
                  {currentTrack.songs.title}
                </h2>
                <p className="text-xs text-gray-400 truncate mt-0.5">
                  {currentTrack.songs.artist}
                </p>
                <span className="inline-block mt-1 text-[10px] px-2 py-0.5 rounded-full bg-white/10 text-beer-300 font-semibold">
                  {currentTrack.tables?.table_name || 'El Bar'}
                </span>
              </div>
            </div>
          ) : (
            <div className="py-4 text-center text-gray-400 text-xs">
              No hay canción activa reportada por el computador en este momento.
            </div>
          )}

          {/* Botones de Control Remoto Directo al PC */}
          <div className="grid grid-cols-3 gap-2.5 pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => sendCommand('toggle_play', playerActive ? 'Pausando en el PC...' : 'Reanudando en el PC...')}
              className="py-3 px-3 rounded-2xl bg-beer-gradient text-dark-200 font-black text-xs flex flex-col items-center justify-center gap-1 active:scale-95 transition-all shadow-md shadow-beer/25"
            >
              {playerActive ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current" />}
              <span>{playerActive ? 'Pausar PC' : 'Reanudar PC'}</span>
            </button>

            <button
              type="button"
              onClick={() => sendCommand('skip', 'Saltando canción en el PC...')}
              className="py-3 px-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex flex-col items-center justify-center gap-1 active:scale-95 transition-all border border-white/10"
            >
              <SkipForward className="w-5 h-5 text-beer-400" />
              <span>Siguiente</span>
            </button>

            <button
              type="button"
              onClick={() => sendCommand('toggle_mute', 'Cambiando silencio en el PC...')}
              className="py-3 px-3 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex flex-col items-center justify-center gap-1 active:scale-95 transition-all border border-white/10"
            >
              {volume === 0 ? (
                <VolumeX className="w-5 h-5 text-red-400" />
              ) : (
                <Volume2 className="w-5 h-5 text-gray-300" />
              )}
              <span>Silenciar</span>
            </button>
          </div>

          {/* Control de Volumen Remoto del Computador (Subir / Bajar) */}
          <div className="pt-3 border-t border-white/10 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-300 font-semibold flex items-center gap-1.5">
                {volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-red-400" />
                ) : volume < 50 ? (
                  <Volume1 className="w-4 h-4 text-beer-400" />
                ) : (
                  <Volume2 className="w-4 h-4 text-beer-400" />
                )}
                <span>Volumen del Sonido (PC)</span>
              </span>
              <span className="badge-beer font-mono text-[11px] font-bold">{volume}%</span>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => handleVolumeChange(volume - 10, true)}
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 flex items-center justify-center text-white active:scale-95 transition-all flex-shrink-0"
                title="Bajar volumen (-10%)"
              >
                <Minus className="w-4 h-4" />
              </button>

              <input
                type="range"
                min="0"
                max="100"
                step="5"
                value={volume}
                onChange={(e) => handleVolumeChange(e.target.value, false)}
                className="flex-1 h-2 rounded-lg appearance-none cursor-pointer bg-white/15 accent-amber-500 touch-pan-x"
                aria-label="Volumen de la música en el computador"
              />

              <button
                type="button"
                onClick={() => handleVolumeChange(volume + 10, true)}
                className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 flex items-center justify-center text-white active:scale-95 transition-all flex-shrink-0"
                title="Subir volumen (+10%)"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Próximos Turnos (Manipulables desde el teléfono) */}
        <div className="card p-4 rounded-3xl bg-dark-50/90 border border-white/10 space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-white/10">
            <h3 className="font-display font-bold text-sm text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-beer-400" />
              <span>Próximos Turnos</span>
            </h3>
            <span className="badge-beer text-xs font-bold">{queue.length} en fila</span>
          </div>

          {queue.length > 0 ? (
            <div className="space-y-2.5">
              {queue.map((item, idx) => (
                <div
                  key={item.id}
                  className="flex items-center gap-2.5 p-2.5 rounded-2xl bg-dark-100 border border-white/5"
                >
                  <span className="w-6 h-6 rounded-full bg-beer-500/20 text-beer-400 flex items-center justify-center font-bold text-[11px] flex-shrink-0">
                    {idx + 1}
                  </span>

                  <div className="w-10 h-10 rounded-xl overflow-hidden bg-black flex-shrink-0">
                    {item.songs?.thumbnail_url && (
                      <img
                        src={item.songs.thumbnail_url}
                        alt={item.songs.title}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white line-clamp-1">
                      {item.songs?.title}
                    </p>
                    <p className="text-[10px] text-gray-400 truncate">
                      {item.songs?.artist} • {item.tables?.table_name || 'La Barra'}
                    </p>
                  </div>

                  <div className="flex items-center gap-1 flex-shrink-0">
                    <button
                      type="button"
                      onClick={() => handleMove(idx, -1)}
                      disabled={idx === 0}
                      className="p-1.5 rounded-lg bg-white/5 text-gray-300 disabled:opacity-25 active:scale-95"
                      title="Subir turno"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMove(idx, 1)}
                      disabled={idx === queue.length - 1}
                      className="p-1.5 rounded-lg bg-white/5 text-gray-300 disabled:opacity-25 active:scale-95"
                      title="Bajar turno"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemove(item.id, item.songs?.title)}
                      className="p-1.5 rounded-lg bg-red-500/15 text-red-400 active:scale-95"
                      title="Eliminar"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-center py-6 text-xs text-gray-500">
              No hay canciones en espera. El computador reproduce música ambiental automáticamente.
            </p>
          )}
        </div>
      </div>

      {/* Botón Flotante Inferior: Buscar Música para el PC */}
      <div className="fixed bottom-4 inset-x-4 max-w-lg mx-auto z-40">
        <button
          type="button"
          onClick={() => setIsSearchOpen(true)}
          className="w-full btn-primary py-3.5 px-5 flex items-center justify-center gap-2 shadow-beer-lg text-sm"
        >
          <Search className="w-4 h-4" />
          <span>Buscar Música y Enviar al PC</span>
        </button>
      </div>

      {/* Modal de Búsqueda Móvil — usa dvh y text-base para no correrse al abrir el teclado */}
      {isSearchOpen && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden">
          <div className="bg-dark-100 border-t sm:border border-beer-500/40 rounded-t-3xl sm:rounded-3xl w-full max-w-lg max-h-[88dvh] h-[88dvh] sm:h-[82dvh] flex flex-col overflow-hidden">
            <div className="p-4 border-b border-white/10 flex items-center justify-between gap-2 flex-shrink-0">
              <div className="flex items-center gap-2 text-beer-400 font-bold text-sm min-w-0">
                <Search className="w-4 h-4 flex-shrink-0" />
                <span className="truncate">Enviar Música al PC ({businessName})</span>
              </div>
              <button
                type="button"
                onClick={() => setIsSearchOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/10 text-gray-400 flex-shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 border-b border-white/10 bg-dark-50 flex-shrink-0 relative z-30">
              <SearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                onClear={() => setSearchQuery('')}
                isLoading={isSearching}
                placeholder="Buscar canción o artista..."
              />
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y p-3 space-y-2.5">
              {isSearching ? (
                <div className="flex flex-col items-center justify-center py-14 text-center space-y-2">
                  <Loader2 className="w-8 h-8 text-beer-400 animate-spin" />
                  <p className="text-sm font-bold text-white">Buscando canciones...</p>
                  <p className="text-xs text-gray-400">"{searchQuery}"</p>
                </div>
              ) : searchResults.length > 0 ? (
                searchResults.map((song) => {
                  const badges = getSongBadges(song.title)
                  return (
                    <div
                      key={song.provider_song_id}
                      className="flex flex-col gap-2.5 p-2.5 rounded-2xl bg-dark-50 border border-white/10 hover:border-beer-500/35 w-full max-w-full overflow-hidden"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => setPreviewSong(song)}
                          title="Ver vista previa del video"
                          className="relative w-28 h-16 rounded-xl overflow-hidden bg-black border border-white/10 flex-shrink-0 group focus:outline-none focus:ring-2 focus:ring-beer-400"
                        >
                          <img
                            src={song.thumbnail_url}
                            alt={song.title}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute inset-0 flex items-center justify-center bg-black/25 group-hover:bg-black/40 transition-colors">
                            <span className="w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center">
                              <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                            </span>
                          </span>
                          {song.duration > 0 && (
                            <span className="absolute bottom-1 right-1 bg-black/85 px-1.5 py-0.5 rounded text-[10px] font-bold font-mono text-white leading-none">
                              {formatDuration(song.duration)}
                            </span>
                          )}
                        </button>

                        <div className="min-w-0 flex-1 overflow-hidden">
                          <p className="text-sm font-bold text-white line-clamp-2 break-words leading-snug">
                            {song.title}
                          </p>
                          <p className="text-xs text-gray-400 truncate mt-0.5">
                            {song.artist}
                          </p>
                          {badges.length > 0 && (
                            <div className="flex items-center gap-1 flex-wrap mt-1">
                              {badges.map((badge) => (
                                <span
                                  key={badge}
                                  className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-beer-500/15 text-beer-400 border border-beer-500/25 leading-none"
                                >
                                  {badge}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1 border-t border-white/5">
                        <button
                          type="button"
                          disabled={Boolean(busySongId)}
                          onClick={() => handlePlayNow(song)}
                          className="flex-1 py-2 px-3 rounded-xl bg-beer-gradient text-dark-200 text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <Zap className="w-3.5 h-3.5 fill-current" />
                          <span>Sonar Ya</span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busySongId)}
                          onClick={() => handleAddToQueue(song)}
                          className="flex-1 py-2 px-3 rounded-xl bg-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-50"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>A la Fila</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewSong(song)}
                          className="py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 text-xs font-semibold flex items-center justify-center gap-1 border border-white/10"
                          title="Ver video antes de enviar"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Ver</span>
                        </button>
                      </div>
                    </div>
                  )
                })
              ) : (
                <p className="text-center py-10 text-xs text-gray-500">
                  {searchQuery
                    ? isSearching
                      ? 'Buscando canciones...'
                      : 'Sin resultados.'
                    : 'Escribe una canción para enviarla al computador del sonido.'}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Vista Previa del Video (Control Remoto Móvil) */}
      {previewSong && (
        <div className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
          <div className="bg-dark-100 border border-beer-500/40 rounded-3xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="p-3.5 border-b border-white/10 flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-beer-400">
                Vista Previa (solo en tu celular)
              </span>
              <button
                type="button"
                onClick={() => setPreviewSong(null)}
                className="p-1.5 rounded-full hover:bg-white/10 text-gray-400 hover:text-white"
                aria-label="Cerrar vista previa"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="aspect-video w-full bg-black">
              <iframe
                src={`https://www.youtube.com/embed/${previewSong.provider_song_id}?autoplay=1&rel=0&modestbranding=1`}
                title={previewSong.title}
                className="w-full h-full"
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
              />
            </div>

            <div className="p-4 space-y-3">
              <div>
                <h4 className="font-bold text-sm text-white leading-snug">
                  {previewSong.title}
                </h4>
                <p className="text-xs text-gray-400 mt-1">
                  {previewSong.artist}
                  {previewSong.duration > 0 ? ` • ${formatDuration(previewSong.duration)}` : ''}
                </p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={Boolean(busySongId)}
                  onClick={() => {
                    const target = previewSong
                    setPreviewSong(null)
                    handlePlayNow(target)
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-beer-gradient text-dark-200 text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"
                >
                  <Zap className="w-3.5 h-3.5 fill-current" />
                  <span>Sonar Ya</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(busySongId)}
                  onClick={() => {
                    const target = previewSong
                    setPreviewSong(null)
                    handleAddToQueue(target)
                  }}
                  className="flex-1 py-2.5 px-3 rounded-xl bg-white/10 text-white text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>A la Fila</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewSong(null)}
                  className="py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 text-xs font-semibold"
                >
                  Cerrar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
