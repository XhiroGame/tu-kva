import React, { useState, useEffect, useRef } from 'react'
import { useParams, Link } from 'react-router-dom'
import { 
  Play, Pause, SkipForward, Volume2, VolumeX, 
  MonitorSpeaker, Users, Disc3, Radio, RefreshCw,
  Search, Plus, Zap, X, Loader2, LayoutDashboard, Trash2, GripVertical,
  WifiOff, Wifi, HardDrive, Upload, Music, Film,
  Copy, Check, ExternalLink, TrendingUp, AlertTriangle, AudioWaveform,
  Maximize2, Minimize2, Sun
} from 'lucide-react'
import toast from 'react-hot-toast'

import Logo from '@/components/ui/Logo'
import SearchBar from '@/components/ui/SearchBar'
import BillingReminderModal from '@/components/ui/BillingReminderModal'
import { formatDuration, getSongBadges } from '@/components/queue/SongCard'
import { getQueue, updateQueueItem, removeFromQueue, reorderQueue, sendPlayerHeartbeat, getSmartFallback, searchSongs, addToQueue, reportBlockedSong, verifyQueueItem } from '@/lib/api'
import { supabase } from '@/lib/supabase'
import { applyBusinessTheme } from '@/lib/theme'
import {
  getOfflineTracks,
  addOfflineTracks,
  removeOfflineTrack,
  clearOfflineTracks,
  createOfflineTrackUrl,
  isOfflineVideoTrack,
} from '@/lib/offlineAudio'

export default function PlayerPage({ businessSlugProp = null, isMinimized = false, onCloseMinimized = null } = {}) {
  const { businessSlug: routeBusinessSlug } = useParams()
  const businessSlug = businessSlugProp || routeBusinessSlug || 'tu-kva'

  const [currentTrack, setCurrentTrack] = useState(null)
  const [queue, setQueue] = useState([])
  const [businessId, setBusinessId] = useState(null)
  const [businessName, setBusinessName] = useState('Tu K-VA')
  const [businessBranding, setBusinessBranding] = useState({
    subtitle: 'Cervecería & Música',
    logoUrl: '',
  })
  const [isPlaying, setIsPlaying] = useState(false)
  const [isMuted, setIsMuted] = useState(false)
  const [volume, setVolume] = useState(100)
  const volumeRef = useRef(100)
  const [playerReady, setPlayerReady] = useState(false)
  const [needsAudioUnlock, setNeedsAudioUnlock] = useState(false)
  const [ambientGenre, setAmbientGenre] = useState('')

  // Estados del Buscador integrado para el personal del Bar
  const [isSearchOpen, setIsSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [isSearching, setIsSearching] = useState(false)
  const [busySongActionId, setBusySongActionId] = useState(null)

  // Historial de IDs fallidos durante la sesión para nunca reintentar el mismo video bloqueado
  const failedVideoIdsRef = useRef(new Set())

  // Estados de Drag & Drop para reordenar Próximos Turnos
  const [draggedIndex, setDraggedIndex] = useState(null)
  const [dragOverIndex, setDragOverIndex] = useState(null)

  // Estados del Modo Respaldo Offline (MP3 locales cuando se cae el internet)
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))
  const [isOfflineMode, setIsOfflineMode] = useState(false)
  const [offlineTracks, setOfflineTracks] = useState([])
  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false)
  const [isUploadingOffline, setIsUploadingOffline] = useState(false)
  const [offlineModalTab, setOfflineModalTab] = useState('local')
  const [topBarSongs, setTopBarSongs] = useState([])
  const [isLoadingTopSongs, setIsLoadingTopSongs] = useState(false)
  const [copiedTopList, setCopiedTopList] = useState(false)
  const [duplicatePlayerWarning, setDuplicatePlayerWarning] = useState(false)
  const [activeDeck, setActiveDeck] = useState('A')
  const [crossfadeEnabled, setCrossfadeEnabled] = useState(true)
  const [isCrossfading, setIsCrossfading] = useState(false)
  const [wakeLockActive, setWakeLockActive] = useState(false)
  const [isStageFullscreen, setIsStageFullscreen] = useState(false)

  // Parámetros de mezcla DJ (precarga anticipada + crossfade suave para eliminar silencios entre videos)
  const CROSSFADE_PRELOAD_BEFORE_SEC = 18
  const CROSSFADE_TRIGGER_BEFORE_SEC = 6
  const CROSSFADE_DURATION_MS = 4500

  const videoStageRef = useRef(null)
  const wakeLockRef = useRef(null)
  const isPlayingRef = useRef(false)
  const backgroundResumeTimerRef = useRef(null)

  // Detecta si el navegador puso un solo <iframe> de YouTube en pantalla completa (en vez del contenedor unificado)
  const isSingleIframeFullscreen = () => {
    if (typeof document === 'undefined') return false
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement
    return Boolean(fsEl && fsEl.tagName === 'IFRAME')
  }

  // Pantalla completa del contenedor unificado (cubre Deck A + Deck B + Video Offline MP4 sin congelarse al cambiar de canción)
  const toggleStageFullscreen = async () => {
    if (typeof document === 'undefined') return
    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement
      if (fsEl) {
        if (document.exitFullscreen) {
          await document.exitFullscreen()
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen()
        }
        return
      }
      const el = videoStageRef.current
      if (!el) return
      if (el.requestFullscreen) {
        await el.requestFullscreen()
      } else if (el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen()
      }
    } catch (err) {
      console.warn('No se pudo alternar pantalla completa:', err)
    }
  }

  const offlineAudioRef = useRef(null)
  const offlineObjectUrlRef = useRef(null)
  const isOfflineModeRef = useRef(false)
  const offlineTracksRef = useRef([])
  const recentOfflineIdsRef = useRef([])
  const pendingOnlineRecoveryRef = useRef(false)
  const offlineDebounceTimerRef = useRef(null)

  const playerInstanceIdRef = useRef(`player-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const sameDeviceDuplicateRef = useRef(false)
  const playersRef = useRef({ A: null, B: null })
  const deckReadyRef = useRef({ A: false, B: false })
  const activeDeckRef = useRef('A')
  const playerRef = useRef(null)
  const crossfadeEnabledRef = useRef(true)
  const isMutedRef = useRef(false)
  const preloadedNextTrackRef = useRef(null)
  const isFetchingPreloadRef = useRef(false)
  const standbyStateRef = useRef('idle') // 'idle' | 'prebuffering' | 'ready' | 'starting' | 'fading'
  const crossfadeIntervalRef = useRef(null)
  const crossfadeTimeoutRef = useRef(null)
  const crossfadeContextRef = useRef(null)
  const onDeckStateChangeRef = useRef(null)
  const onDeckErrorRef = useRef(null)
  const currentTrackRef = useRef(null)
  const queueRef = useRef([])
  const isTransitioningRef = useRef(false)
  const loadedVideoIdRef = useRef(null)
  const lastEndedVideoIdRef = useRef(null)
  const recentPlayedIdsRef = useRef((() => {
    try {
      const saved = sessionStorage.getItem(`cj_recent_played_${businessSlug}`)
      const parsed = saved ? JSON.parse(saved) : []
      return Array.isArray(parsed) ? parsed.slice(0, 40) : []
    } catch {
      return []
    }
  })())
  const completedQueueIdsRef = useRef(new Set())
  const handleTrackEndedRef = useRef(null)
  const onErrorHandlerRef = useRef(null)
  const retryCountRef = useRef(0)
  const html5RetryCountRef = useRef(0)
  const lastKnownPlaybackTimeRef = useRef(0)
  const bufferingSinceRef = useRef(null)
  const bufferingRecoveryAttemptedRef = useRef(false)
  const stablePlayTicksRef = useRef(0)
  const nearEndTicksRef = useRef(0)
  const unstartedSinceRef = useRef(null)
  const manualPausedRef = useRef(false)
  const verifiedQueueIdsRef = useRef(new Set())

  // Pre-verificar silenciosamente el siguiente turno en cola mientras suena la canción actual
  useEffect(() => {
    if (isOfflineMode) return
    const nextPending = queue[0]
    if (!nextPending?.id || verifiedQueueIdsRef.current.has(nextPending.id)) return
    verifiedQueueIdsRef.current.add(nextPending.id)
    if (verifiedQueueIdsRef.current.size > 80) {
      const oldest = verifiedQueueIdsRef.current.values().next().value
      verifiedQueueIdsRef.current.delete(oldest)
    }

    verifyQueueItem(nextPending.id)
      .then((res) => {
        if (res?.swapped || res?.skipped) {
          if (res?.swapped) {
            toast('Siguiente turno optimizado para evitar bloqueo de YouTube', { icon: '🛡️' })
          }
          remoteControlActionsRef.current.fetchQueue?.()
        }
      })
      .catch(() => {})
  }, [queue, currentTrack?.id, isOfflineMode])

  const getStandbyDeckKey = (deck = activeDeckRef.current) => (deck === 'A' ? 'B' : 'A')
  const getActivePlayer = () => playersRef.current[activeDeckRef.current] || playerRef.current
  const getStandbyPlayer = () => playersRef.current[getStandbyDeckKey()]

  // Registrar IDs de cola ya finalizados para evitar que un fetchQueue lento vuelva a cargar la canción anterior
  const markQueueIdCompleted = (itemId) => {
    if (!itemId) return
    completedQueueIdsRef.current.add(itemId)
    if (completedQueueIdsRef.current.size > 50) {
      const oldest = completedQueueIdsRef.current.values().next().value
      completedQueueIdsRef.current.delete(oldest)
    }
  }

  // Detener cualquier crossfade en curso y dejar limpio el deck de reserva
  const cancelCrossfadeAndResetStandby = (keepPreload = false) => {
    if (crossfadeIntervalRef.current) {
      clearInterval(crossfadeIntervalRef.current)
      crossfadeIntervalRef.current = null
    }
    if (crossfadeTimeoutRef.current) {
      clearTimeout(crossfadeTimeoutRef.current)
      crossfadeTimeoutRef.current = null
    }
    crossfadeContextRef.current = null
    setIsCrossfading(false)

    const activePlayer = getActivePlayer()
    if (activePlayer && typeof activePlayer.setVolume === 'function') {
      try {
        if (isMutedRef.current) {
          activePlayer.mute?.()
        } else {
          activePlayer.unMute?.()
          activePlayer.setVolume(volumeRef.current)
        }
      } catch {}
    }

    if (!keepPreload) {
      const standbyPlayer = getStandbyPlayer()
      if (standbyPlayer) {
        try {
          standbyPlayer.pauseVideo?.()
          standbyPlayer.mute?.()
          standbyPlayer.setVolume?.(0)
        } catch {}
      }
      preloadedNextTrackRef.current = null
      standbyStateRef.current = 'idle'
      isFetchingPreloadRef.current = false
    }
  }

  // Mantener referencias sincronizadas con el estado actual
  useEffect(() => {
    crossfadeEnabledRef.current = crossfadeEnabled
    if (!crossfadeEnabled && standbyStateRef.current !== 'fading') {
      cancelCrossfadeAndResetStandby(false)
    }
  }, [crossfadeEnabled])

  useEffect(() => {
    isMutedRef.current = isMuted
  }, [isMuted])

  useEffect(() => {
    isPlayingRef.current = isPlaying
  }, [isPlaying])

  // Cerrar modales y salir de pantalla completa automáticamente si el reproductor pasa a modo Mini-Player flotante
  useEffect(() => {
    if (isMinimized) {
      setIsSearchOpen(false)
      setIsOfflineModalOpen(false)
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement
      if (fsEl && fsEl === videoStageRef.current) {
        document.exitFullscreen?.().catch?.(() => {})
      }
    }
  }, [isMinimized])

  // Sincronizar estado visual de pantalla completa unificada
  useEffect(() => {
    const handleFsChange = () => {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement
      setIsStageFullscreen(Boolean(fsEl && fsEl === videoStageRef.current))
    }
    document.addEventListener('fullscreenchange', handleFsChange)
    document.addEventListener('webkitfullscreenchange', handleFsChange)
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange)
      document.removeEventListener('webkitfullscreenchange', handleFsChange)
    }
  }, [])

  // Screen Wake Lock API: evita que la tablet apague/bloquee la pantalla por inactividad mientras suena música
  const requestWakeLock = async () => {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return
    if (document.visibilityState !== 'visible') return
    if (wakeLockRef.current && !wakeLockRef.current.released) return
    try {
      const lock = await navigator.wakeLock.request('screen')
      wakeLockRef.current = lock
      setWakeLockActive(true)
      lock.addEventListener('release', () => {
        setWakeLockActive(false)
      })
    } catch {
      // Algunos navegadores bloquean Wake Lock si la batería está en modo ahorro extremo
      setWakeLockActive(false)
    }
  }

  const releaseWakeLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release()
      } catch {}
      wakeLockRef.current = null
      setWakeLockActive(false)
    }
  }

  useEffect(() => {
    if (isPlaying) {
      requestWakeLock()
    } else if (manualPausedRef.current) {
      releaseWakeLock()
    }
  }, [isPlaying])

  // Media Session API: registra controles nativos y prioridad de audio en Android / iPadOS (pantalla bloqueada / Bluetooth)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    const song = currentTrack?.songs
    if (song?.title) {
      try {
        navigator.mediaSession.metadata = new window.MediaMetadata({
          title: song.title,
          artist: song.artist || businessName,
          album: businessName,
          artwork: song.thumbnail_url
            ? [{ src: song.thumbnail_url, sizes: '512x512', type: 'image/jpeg' }]
            : [],
        })
      } catch {}
    }
    try {
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused'
    } catch {}
  }, [currentTrack?.songs?.title, currentTrack?.songs?.artist, currentTrack?.songs?.thumbnail_url, businessName, isPlaying])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        if (!isPlayingRef.current) remoteControlActionsRef.current.togglePlay?.()
      })
      navigator.mediaSession.setActionHandler('pause', () => {
        if (isPlayingRef.current) remoteControlActionsRef.current.togglePlay?.()
      })
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        remoteControlActionsRef.current.handleSkip?.()
      })
    } catch {}
    return () => {
      try {
        navigator.mediaSession.setActionHandler('play', null)
        navigator.mediaSession.setActionHandler('pause', null)
        navigator.mediaSession.setActionHandler('nexttrack', null)
      } catch {}
    }
  }, [])

  // Protección de segundo plano y cambio de pantalla en tablets:
  // 1) Si el navegador intenta pausar al minimizar, intenta reanudar (funciona en modo Escritorio / Firefox / Brave)
  // 2) Al volver a la pestaña, re-activa Wake Lock y reanuda automáticamente si la pausa fue forzada por el sistema
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (isPlayingRef.current && !manualPausedRef.current && !isOfflineModeRef.current) {
          if (backgroundResumeTimerRef.current) clearTimeout(backgroundResumeTimerRef.current)
          backgroundResumeTimerRef.current = setTimeout(() => {
            if (!manualPausedRef.current && !isOfflineModeRef.current) {
              const activePlayer = getActivePlayer()
              try {
                if (activePlayer?.getPlayerState?.() === 2) {
                  activePlayer.playVideo?.()
                }
              } catch {}
            }
          }, 220)
        }
        return
      }

      // Al regresar a la pestaña (visible)
      if (backgroundResumeTimerRef.current) {
        clearTimeout(backgroundResumeTimerRef.current)
        backgroundResumeTimerRef.current = null
      }

      if (!manualPausedRef.current) {
        requestWakeLock()
      }

      if (!isOfflineModeRef.current && !manualPausedRef.current && currentTrackRef.current) {
        const activePlayer = getActivePlayer()
        try {
          const st = activePlayer?.getPlayerState?.()
          if (st === 0) {
            // La canción terminó mientras el temporizador estaba ralentizado en segundo plano
            handleTrackEndedRef.current?.()
          } else if (st === 2 || st === 5 || st === -1) {
            activePlayer.playVideo?.()
          }
        } catch {}
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      if (backgroundResumeTimerRef.current) clearTimeout(backgroundResumeTimerRef.current)
      releaseWakeLock()
    }
  }, [])

  useEffect(() => {
    return () => {
      if (crossfadeIntervalRef.current) clearInterval(crossfadeIntervalRef.current)
      if (crossfadeTimeoutRef.current) clearTimeout(crossfadeTimeoutRef.current)
    }
  }, [])

  // Mantener referencias sincronizadas con el estado actual
  useEffect(() => {
    currentTrackRef.current = currentTrack
  }, [currentTrack])

  useEffect(() => {
    queueRef.current = queue
  }, [queue])

  useEffect(() => {
    isOfflineModeRef.current = isOfflineMode
  }, [isOfflineMode])

  useEffect(() => {
    offlineTracksRef.current = offlineTracks
  }, [offlineTracks])

  // Cargar canciones MP3 locales guardadas en IndexedDB para este establecimiento
  const refreshOfflineTracks = async () => {
    try {
      const list = await getOfflineTracks(businessSlug)
      setOfflineTracks(list || [])
      offlineTracksRef.current = list || []
    } catch (err) {
      console.warn('Error cargando respaldo offline:', err)
    }
  }

  useEffect(() => {
    refreshOfflineTracks()
    return () => {
      if (offlineObjectUrlRef.current) {
        URL.revokeObjectURL(offlineObjectUrlRef.current)
        offlineObjectUrlRef.current = null
      }
    }
  }, [businessSlug])

  // Silenciar por completo ambos decks de YouTube para evitar interferencia o audio doble
  const silenceAllYouTubeDecks = () => {
    cancelCrossfadeAndResetStandby(false)
    ;['A', 'B'].forEach((deckKey) => {
      const deckPlayer = playersRef.current[deckKey]
      if (!deckPlayer) return
      try {
        deckPlayer.mute?.()
        deckPlayer.setVolume?.(0)
        deckPlayer.pauseVideo?.()
        deckPlayer.stopVideo?.()
      } catch {}
    })
  }

  // Detener y liberar por completo el reproductor local MP3/MP4
  const stopOfflineMedia = () => {
    const mediaEl = offlineAudioRef.current
    if (mediaEl) {
      try {
        mediaEl.pause()
        mediaEl.muted = true
        mediaEl.removeAttribute('src')
        mediaEl.load()
      } catch {}
    }
    if (offlineObjectUrlRef.current) {
      URL.revokeObjectURL(offlineObjectUrlRef.current)
      offlineObjectUrlRef.current = null
    }
  }

  // Reproducir una canción o video MP4 local aleatorio desde IndexedDB
  const playNextOfflineTrack = async () => {
    const pool = offlineTracksRef.current || []
    if (pool.length === 0) {
      toast.error('No hay archivos cargados en el Respaldo Offline (MP3/MP4).', {
        id: 'no-offline-tracks',
        duration: 4500,
      })
      return false
    }

    const candidates = pool.filter((t) => !recentOfflineIdsRef.current.includes(t.id))
    const finalPool = candidates.length > 0 ? candidates : pool
    const chosen = finalPool[Math.floor(Math.random() * finalPool.length)]

    recentOfflineIdsRef.current = [chosen.id, ...recentOfflineIdsRef.current.filter((id) => id !== chosen.id)].slice(0, 10)

    if (offlineObjectUrlRef.current) {
      URL.revokeObjectURL(offlineObjectUrlRef.current)
      offlineObjectUrlRef.current = null
    }

    const objectUrl = createOfflineTrackUrl(chosen)
    if (!objectUrl) return false
    offlineObjectUrlRef.current = objectUrl

    // Silenciar ambos decks de YouTube por completo antes de reproducir el archivo local
    silenceAllYouTubeDecks()

    const isVideo = isOfflineVideoTrack(chosen)

    const offlineTrackObj = {
      id: `offline-${chosen.id}-${Date.now()}`,
      isFallback: true,
      isOfflineTrack: true,
      isOfflineVideo: isVideo,
      songs: {
        provider_song_id: chosen.id,
        title: chosen.title,
        artist: chosen.artist,
        thumbnail_url: null,
        duration: 0,
      },
      tables: {
        table_name: isVideo ? 'Respaldo Sin Internet (Video MP4)' : 'Respaldo Sin Internet (MP3 Local)',
      },
    }

    currentTrackRef.current = offlineTrackObj
    setCurrentTrack(offlineTrackObj)

    const mediaEl = offlineAudioRef.current
    if (mediaEl) {
      try {
        mediaEl.pause()
        mediaEl.currentTime = 0
      } catch {}
      mediaEl.src = objectUrl
      mediaEl.volume = Math.max(0, Math.min(1, (volumeRef.current ?? 100) / 100))
      mediaEl.muted = isMutedRef.current
      try {
        await mediaEl.play()
        setIsPlaying(true)
        setNeedsAudioUnlock(false)
      } catch {
        setNeedsAudioUnlock(true)
      }
    }
    return true
  }

  // Entrar en Modo Respaldo Offline
  const enterOfflineMode = async (reasonMsg) => {
    if (offlineTracksRef.current.length === 0) {
      toast.error('Se cayó el internet y no tienes archivos MP3/MP4 en Respaldo Offline.', {
        id: 'offline-empty-warn',
        duration: 5000,
      })
      return false
    }
    pendingOnlineRecoveryRef.current = false
    isOfflineModeRef.current = true
    setIsOfflineMode(true)
    silenceAllYouTubeDecks()
    if (reasonMsg) {
      toast(reasonMsg, { id: 'offline-mode-toast', duration: 4000 })
    }
    return await playNextOfflineTrack()
  }

  // Volver al Modo Online (YouTube en vivo + pedidos de mesas)
  const exitOfflineModeToLive = async () => {
    pendingOnlineRecoveryRef.current = false
    isOfflineModeRef.current = false
    setIsOfflineMode(false)
    stopOfflineMedia()
    loadedVideoIdRef.current = null
    toast.success('🌐 Volviendo a la playlist en vivo...', { id: 'online-recover', duration: 3000 })
    currentTrackRef.current = null
    setCurrentTrack(null)
    await advanceToNextOrRandom(true)
  }

  // Subir archivos MP3 o videos MP4 desde el computador del bar
  const handleUploadOfflineFiles = async (e) => {
    const files = e.target.files
    if (!files || files.length === 0) return
    setIsUploadingOffline(true)
    try {
      const added = await addOfflineTracks(businessSlug, files)
      await refreshOfflineTracks()
      if (added.length > 0) {
        toast.success(`¡${added.length} ${added.length === 1 ? 'archivo guardado' : 'archivos guardados'} para reproducir sin internet!`)
      } else {
        toast.error('Selecciona archivos de audio o video válidos (.mp3, .mp4, .m4a, .wav, .ogg, .webm)')
      }
    } catch (err) {
      toast.error(err.message || 'No se pudieron guardar los archivos locales')
    } finally {
      setIsUploadingOffline(false)
      e.target.value = ''
    }
  }

  const handleDeleteOfflineTrack = async (trackId) => {
    try {
      await removeOfflineTrack(trackId)
      await refreshOfflineTracks()
      toast.success('Canción eliminada del respaldo offline')
    } catch {
      toast.error('No se pudo eliminar la canción')
    }
  }

  const handleClearAllOfflineTracks = async () => {
    if (!window.confirm('¿Vaciar todas las canciones del respaldo offline de este computador?')) return
    try {
      await clearOfflineTracks(businessSlug)
      await refreshOfflineTracks()
      toast.success('Respaldo offline vaciado')
    } catch {
      toast.error('Error al vaciar respaldo offline')
    }
  }

  const loadTopBarSongs = async () => {
    setIsLoadingTopSongs(true)
    try {
      const res = await getSmartFallback(businessSlug, [], 20)
      setTopBarSongs(res?.data || [])
    } catch {
      toast.error('No se pudo cargar el Top 20 del bar')
    } finally {
      setIsLoadingTopSongs(false)
    }
  }

  const handleCopyTop20List = async () => {
    if (topBarSongs.length === 0) return
    const text = topBarSongs
      .map((s, idx) => `${idx + 1}. ${s.artist ? `${s.artist} - ` : ''}${s.title} (https://www.youtube.com/watch?v=${s.provider_song_id})`)
      .join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopiedTopList(true)
      toast.success('Lista Top 20 copiada al portapapeles')
      setTimeout(() => setCopiedTopList(false), 2500)
    } catch {
      toast.error('No se pudo copiar la lista')
    }
  }

  // Detectar automáticamente caída y regreso de internet en el navegador
  // Con tolerancia a micro-cortes de WiFi: no corta un video que aún tiene búfer reproduciéndose
  useEffect(() => {
    const handleOffline = () => {
      setIsOnline(false)
      if (offlineDebounceTimerRef.current) {
        clearTimeout(offlineDebounceTimerRef.current)
      }
      offlineDebounceTimerRef.current = setTimeout(() => {
        offlineDebounceTimerRef.current = null
        if (navigator.onLine || isOfflineModeRef.current || offlineTracksRef.current.length === 0) {
          return
        }
        let ytState = -1
        try {
          ytState = playerRef.current?.getPlayerState?.() ?? -1
        } catch {}

        // Si YouTube sigue sonando con el búfer descargado, dejarlo continuar y cambiar solo cuando se agote o termine
        if (ytState === 1) {
          toast('📡 Sin internet: al agotarse o terminar este video pasará a Respaldo Offline.', {
            id: 'offline-buffer-wait',
            duration: 4500,
          })
          return
        }
        enterOfflineMode('📡 Sin internet: activando Respaldo Offline automático...')
      }, 7000)
    }

    const handleOnline = () => {
      if (offlineDebounceTimerRef.current) {
        clearTimeout(offlineDebounceTimerRef.current)
        offlineDebounceTimerRef.current = null
      }
      setIsOnline(true)
      if (isOfflineModeRef.current) {
        pendingOnlineRecoveryRef.current = true
        toast.success(
          '🌐 Internet restablecido: al terminar esta canción volverá a la playlist en vivo.',
          { id: 'online-back-toast', duration: 5000 }
        )
      }
    }

    window.addEventListener('offline', handleOffline)
    window.addEventListener('online', handleOnline)
    return () => {
      if (offlineDebounceTimerRef.current) {
        clearTimeout(offlineDebounceTimerRef.current)
        offlineDebounceTimerRef.current = null
      }
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('online', handleOnline)
    }
  }, [businessSlug])

  // Detectar si abrieron otra pestaña de /player/:businessSlug en el mismo PC
  useEffect(() => {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return
    const bc = new BroadcastChannel(`tu-kva-player-tab-${businessSlug}`)
    const myId = playerInstanceIdRef.current

    bc.onmessage = (event) => {
      const msg = event.data
      if (!msg || msg.senderId === myId) return
      if (msg.type === 'hello') {
        sameDeviceDuplicateRef.current = true
        setDuplicatePlayerWarning(true)
        bc.postMessage({ type: 'ack', senderId: myId })
      } else if (msg.type === 'ack') {
        sameDeviceDuplicateRef.current = true
        setDuplicatePlayerWarning(true)
      } else if (msg.type === 'bye') {
        sameDeviceDuplicateRef.current = false
        setDuplicatePlayerWarning(false)
      }
    }

    bc.postMessage({ type: 'hello', senderId: myId })

    return () => {
      try {
        bc.postMessage({ type: 'bye', senderId: myId })
        bc.close()
      } catch {}
    }
  }, [businessSlug])

  // Registrar ID de canción reproducida para no repetirla en modo aleatorio (memoria + sessionStorage, últimos 80)
  const recordPlayedSongId = (videoId) => {
    if (!videoId) return
    const idStr = String(videoId)
    const filtered = recentPlayedIdsRef.current.filter((id) => id !== idStr)
    const updated = [idStr, ...filtered].slice(0, 80)
    recentPlayedIdsRef.current = updated
    try {
      sessionStorage.setItem(`cj_recent_played_${businessSlug}`, JSON.stringify(updated))
    } catch {}
  }

  // Cargar y reproducir un video de forma segura en el deck activo de YouTube
  // Si startSeconds > 0, reanuda el mismo video en el segundo exacto (recuperación de red/HTML5 sin reiniciar)
  const loadVideoInPlayer = (videoId, startSeconds = 0) => {
    if (!videoId || isOfflineModeRef.current) return
    stopOfflineMedia()
    const idStr = String(videoId)
    const isRecovery = startSeconds > 0 && loadedVideoIdRef.current === idStr
    if (!isRecovery) {
      cancelCrossfadeAndResetStandby(false)
    }
    loadedVideoIdRef.current = idStr
    lastEndedVideoIdRef.current = null // Permitir que este video dispare su propio fin
    nearEndTicksRef.current = 0
    stablePlayTicksRef.current = 0
    if (!isRecovery) {
      lastKnownPlaybackTimeRef.current = 0
      bufferingRecoveryAttemptedRef.current = false
      bufferingSinceRef.current = null
      html5RetryCountRef.current = 0
    }
    const activePlayer = getActivePlayer()
    playerRef.current = activePlayer
    if (activePlayer && typeof activePlayer.loadVideoById === 'function') {
      if (!isMutedRef.current) {
        activePlayer.unMute?.()
        activePlayer.setVolume?.(volumeRef.current)
      } else {
        activePlayer.mute?.()
      }
      if (startSeconds > 0) {
        activePlayer.loadVideoById({ videoId: idStr, startSeconds: Math.floor(startSeconds) })
      } else {
        activePlayer.loadVideoById(idStr)
      }
      activePlayer.playVideo()
      setIsPlaying(true)
    }
  }

  // Obtener una canción candidata de las más sonadas del bar (sin reproducirla aún)
  const fetchAmbientCandidateTrack = async () => {
    try {
      const currentVid = currentTrackRef.current?.songs?.provider_song_id
      const excludeList = Array.from(
        new Set([...recentPlayedIdsRef.current, ...(currentVid ? [String(currentVid)] : [])])
      )
      let songs = []
      let style = ''
      try {
        const fallbackRes = await getSmartFallback(businessSlug, excludeList)
        songs = fallbackRes?.data || []
        style = fallbackRes?.detectedStyle || ''
      } catch (err) {
        console.warn('Smart fallback falló, usando búsqueda de respaldo:', err)
      }

      if (songs.length === 0) {
        const searchRes = await searchSongs('exitos populares canciones', { limit: 20 })
        songs = (searchRes?.data || []).filter(
          (s) => !excludeList.includes(String(s.provider_song_id))
        )
        if (songs.length === 0) songs = searchRes?.data || []
      }

      const validSongs = songs.filter((s) => {
        const sid = String(s.provider_song_id || '')
        return (
          sid &&
          sid !== String(currentVid || '') &&
          !failedVideoIdsRef.current.has(sid) &&
          !recentPlayedIdsRef.current.includes(sid)
        )
      })

      let pool = validSongs
      if (pool.length === 0) {
        // Si todo el pool inicial coincidía con recientes, buscar catálogo más amplio y excluir estrictamente el video actual
        try {
          const extraRes = await searchSongs('exitos populares musica bar canciones', { limit: 30 })
          pool = (extraRes?.data || []).filter((s) => {
            const sid = String(s.provider_song_id || '')
            return sid && sid !== String(currentVid || '') && !failedVideoIdsRef.current.has(sid)
          })
        } catch {}
      }
      if (pool.length === 0) {
        pool = songs.filter((s) => {
          const sid = String(s.provider_song_id || '')
          return sid && sid !== String(currentVid || '') && !failedVideoIdsRef.current.has(sid)
        })
      }
      if (pool.length === 0) return null

      const randomSong = pool[Math.floor(Math.random() * pool.length)]
      if (style) {
        setAmbientGenre(style)
      }

      return {
        id: `ambient-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        isFallback: true,
        playCount: randomSong.play_count || null,
        songs: {
          provider_song_id: randomSong.provider_song_id,
          title: randomSong.title,
          artist: randomSong.artist,
          thumbnail_url: randomSong.thumbnail_url,
          duration: randomSong.duration,
        },
        tables: {
          table_name: randomSong.play_count
            ? `Más sonadas (${randomSong.play_count}x)`
            : 'Canciones más sonadas',
        },
      }
    } catch (error) {
      console.warn('Error buscando canción aleatoria de las más sonadas:', error)
      return null
    }
  }

  // Invalidar precarga en standby si cambió la primera canción de la fila (nuevo pedido, reorden o eliminación)
  const invalidatePreloadIfStale = (pendingList) => {
    if (standbyStateRef.current === 'starting' || standbyStateRef.current === 'fading') return
    const preloaded = preloadedNextTrackRef.current
    if (!preloaded) return

    const validPending = (pendingList || []).filter(
      (i) => i.id !== currentTrackRef.current?.id && !completedQueueIdsRef.current.has(i.id)
    )
    const nextExpected = validPending[0] || null

    const isStale = nextExpected
      ? preloaded.isFallback || preloaded.id !== nextExpected.id
      : !preloaded.isFallback

    if (isStale) {
      const standbyPlayer = getStandbyPlayer()
      if (standbyPlayer) {
        try {
          standbyPlayer.pauseVideo?.()
          standbyPlayer.mute?.()
          standbyPlayer.setVolume?.(0)
        } catch {}
      }
      preloadedNextTrackRef.current = null
      standbyStateRef.current = 'idle'
    }
  }

  // Precargar y pre-bufferear en silencio la siguiente canción en el deck de reserva (~18s antes de terminar)
  const preloadNextTrackOnStandby = async () => {
    if (
      isOfflineModeRef.current ||
      !navigator.onLine ||
      isTransitioningRef.current ||
      isFetchingPreloadRef.current ||
      standbyStateRef.current !== 'idle' ||
      isSingleIframeFullscreen()
    ) {
      return
    }

    const standbyDeck = getStandbyDeckKey()
    const standbyPlayer = playersRef.current[standbyDeck]
    if (!deckReadyRef.current[standbyDeck] || !standbyPlayer?.loadVideoById) return

    isFetchingPreloadRef.current = true
    try {
      const validPending = (queueRef.current || []).filter(
        (i) => i.id !== currentTrackRef.current?.id && !completedQueueIdsRef.current.has(i.id)
      )
      const candidate = validPending.length > 0 ? validPending[0] : await fetchAmbientCandidateTrack()

      // Revalidar estado tras la espera asíncrona
      if (
        !candidate?.songs?.provider_song_id ||
        isOfflineModeRef.current ||
        isTransitioningRef.current ||
        standbyStateRef.current !== 'idle'
      ) {
        return
      }

      const candidateVid = String(candidate.songs.provider_song_id)
      if (candidateVid === String(loadedVideoIdRef.current || '')) return

      preloadedNextTrackRef.current = candidate
      standbyStateRef.current = 'prebuffering'
      try {
        standbyPlayer.mute?.()
        standbyPlayer.setVolume?.(0)
        // NO llamar playVideo() justo después de loadVideoById(): loadVideoById ya inicia la carga/reproducción
        // y llamar playVideo() antes de cambiar el video podía despertar la canción anterior que quedó en ese deck
        standbyPlayer.loadVideoById(candidateVid)
      } catch (err) {
        console.warn('Error precargando siguiente video en deck standby:', err)
        preloadedNextTrackRef.current = null
        standbyStateRef.current = 'idle'
      }
    } finally {
      isFetchingPreloadRef.current = false
    }
  }

  // Ejecutar la curva suave de volumen (crossfade DJ) y completar el cambio de deck sin silencio
  const commitCrossfadeVolumeRamp = (ctx, outgoingAlreadyEnded = false) => {
    if (!ctx) return
    if (standbyStateRef.current === 'fading') return

    if (crossfadeTimeoutRef.current) {
      clearTimeout(crossfadeTimeoutRef.current)
      crossfadeTimeoutRef.current = null
    }
    if (crossfadeIntervalRef.current) {
      clearInterval(crossfadeIntervalRef.current)
      crossfadeIntervalRef.current = null
    }

    const outgoingPlayer = playersRef.current[ctx.outgoingDeck]
    const incomingPlayer = playersRef.current[ctx.incomingDeck]
    const incomingTrack = ctx.incomingTrack
    const outgoingTrack = ctx.outgoingTrack
    const incomingVid = String(incomingTrack?.songs?.provider_song_id || '')

    standbyStateRef.current = 'fading'
    setIsCrossfading(!outgoingAlreadyEnded)

    // Intercambiar deck activo inmediatamente (transición visual suave por CSS opacity)
    activeDeckRef.current = ctx.incomingDeck
    playerRef.current = incomingPlayer
    setActiveDeck(ctx.incomingDeck)

    loadedVideoIdRef.current = incomingVid
    lastEndedVideoIdRef.current = null
    lastKnownPlaybackTimeRef.current = 0
    bufferingSinceRef.current = null
    bufferingRecoveryAttemptedRef.current = false
    html5RetryCountRef.current = 0
    nearEndTicksRef.current = 0
    stablePlayTicksRef.current = 0
    preloadedNextTrackRef.current = null

    recordPlayedSongId(incomingVid)
    currentTrackRef.current = incomingTrack
    setCurrentTrack(incomingTrack)
    if (!incomingTrack.isFallback) {
      setQueue((prev) => prev.filter((item) => item.id !== incomingTrack.id))
    }
    setIsPlaying(true)

    // Actualizar base de datos en segundo plano (NUNCA bloquea el audio)
    if (outgoingTrack && !outgoingTrack.isFallback && outgoingTrack.id) {
      markQueueIdCompleted(outgoingTrack.id)
      updateQueueItem(outgoingTrack.id, { status: 'played' }).catch(() => {})
    }
    if (incomingTrack && !incomingTrack.isFallback && incomingTrack.id) {
      updateQueueItem(incomingTrack.id, { status: 'playing' }).catch(() => {
        setTimeout(() => {
          if (currentTrackRef.current?.id === incomingTrack.id) {
            updateQueueItem(incomingTrack.id, { status: 'playing' }).catch(() => {})
          }
        }, 2000)
      })
    }

    const finishSwap = () => {
      if (crossfadeIntervalRef.current) {
        clearInterval(crossfadeIntervalRef.current)
        crossfadeIntervalRef.current = null
      }
      try {
        outgoingPlayer?.stopVideo?.()
        outgoingPlayer?.pauseVideo?.()
        outgoingPlayer?.mute?.()
        outgoingPlayer?.setVolume?.(0)
      } catch {}
      try {
        if (isMutedRef.current) {
          incomingPlayer?.mute?.()
          incomingPlayer?.setVolume?.(0)
        } else {
          incomingPlayer?.unMute?.()
          incomingPlayer?.setVolume?.(volumeRef.current)
        }
      } catch {}
      standbyStateRef.current = 'idle'
      crossfadeContextRef.current = null
      setIsCrossfading(false)
      setTimeout(() => {
        isTransitioningRef.current = false
      }, 1200)
    }

    if (outgoingAlreadyEnded) {
      try {
        if (!isMutedRef.current) {
          incomingPlayer?.unMute?.()
          incomingPlayer?.setVolume?.(volumeRef.current)
        }
        incomingPlayer?.playVideo?.()
      } catch {}
      finishSwap()
      return
    }

    // Curva de mezcla DJ de potencia constante (4.5s): baja suavemente la saliente mientras sube la entrante
    const startedAt = Date.now()
    crossfadeIntervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startedAt
      const progress = Math.min(1, elapsed / CROSSFADE_DURATION_MS)
      const targetVol = isMutedRef.current ? 0 : volumeRef.current

      const outVol = Math.round(targetVol * Math.cos(progress * Math.PI * 0.5))
      const inVol = Math.round(targetVol * Math.sin(progress * Math.PI * 0.5))

      try {
        outgoingPlayer?.setVolume?.(outVol)
        if (!isMutedRef.current) {
          incomingPlayer?.unMute?.()
          incomingPlayer?.setVolume?.(inVol)
        }
      } catch {}

      if (progress >= 1) {
        finishSwap()
      }
    }, 100)
  }

  // Iniciar la entrada anticipada del siguiente video pre-cargado (~6s antes de terminar la canción actual)
  const startCrossfadeToPreloaded = () => {
    const nextTrack = preloadedNextTrackRef.current
    if (
      !nextTrack?.songs?.provider_song_id ||
      isTransitioningRef.current ||
      isOfflineModeRef.current ||
      isSingleIframeFullscreen() ||
      (standbyStateRef.current !== 'ready' && standbyStateRef.current !== 'prebuffering')
    ) {
      return false
    }

    const outgoingDeck = activeDeckRef.current
    const incomingDeck = getStandbyDeckKey(outgoingDeck)
    const incomingPlayer = playersRef.current[incomingDeck]
    if (!incomingPlayer) return false

    isTransitioningRef.current = true
    standbyStateRef.current = 'starting'

    const ctx = {
      outgoingDeck,
      incomingDeck,
      outgoingTrack: currentTrackRef.current,
      incomingTrack: nextTrack,
    }
    crossfadeContextRef.current = ctx

    try {
      const targetVid = String(nextTrack.songs.provider_song_id)
      const loadedOnIncoming = String(incomingPlayer.getVideoData?.()?.video_id || '')
      incomingPlayer.setVolume?.(0)
      if (isMutedRef.current) {
        incomingPlayer.mute?.()
      } else {
        incomingPlayer.unMute?.()
      }
      // Verificar que el deck entrante realmente tenga el video nuevo (y no uno anterior)
      if (loadedOnIncoming !== targetVid) {
        incomingPlayer.loadVideoById(targetVid)
      } else {
        incomingPlayer.seekTo?.(0, true)
        incomingPlayer.playVideo?.()
      }

      // Si el deck de reserva ya estaba en estado PLAYING (1) con el video correcto, comenzar la mezcla de inmediato
      if (loadedOnIncoming === targetVid && incomingPlayer.getPlayerState?.() === 1) {
        commitCrossfadeVolumeRamp(ctx, false)
        return true
      }
    } catch (err) {
      console.warn('Error iniciando crossfade:', err)
      cancelCrossfadeAndResetStandby(false)
      isTransitioningRef.current = false
      return false
    }

    // Seguridad: si en 3s el deck entrante no logró arrancar (ej. autoplay restringido en 2do iframe móvil),
    // cancelar antes de que termine la canción actual para que avance limpio en el deck ya desbloqueado
    crossfadeTimeoutRef.current = setTimeout(() => {
      if (standbyStateRef.current === 'starting' && crossfadeContextRef.current === ctx) {
        cancelCrossfadeAndResetStandby(false)
        isTransitioningRef.current = false
      }
    }, 3000)

    return true
  }

  // Asegurar que cuando el reproductor esté listo se cargue el video actual (solo modo online)
  useEffect(() => {
    if (isOfflineModeRef.current || currentTrack?.isOfflineTrack) return
    const videoId = currentTrack?.songs?.provider_song_id
    if (playerReady && videoId && loadedVideoIdRef.current !== String(videoId)) {
      loadVideoInPlayer(videoId)
    }
  }, [playerReady, currentTrack?.songs?.provider_song_id, currentTrack?.isOfflineTrack])

  // Reproducir una canción aleatoria de las MÁS SONADAS del bar cuando la lista está vacía
  const playSmartAmbientTrack = async () => {
    const ambientTrack = await fetchAmbientCandidateTrack()
    if (ambientTrack) {
      recordPlayedSongId(ambientTrack.songs.provider_song_id)
      currentTrackRef.current = ambientTrack
      setCurrentTrack(ambientTrack)
      setIsPlaying(true)
      loadVideoInPlayer(ambientTrack.songs.provider_song_id)
    }
  }

  // 2. Iniciar la siguiente canción de la lista (actualiza refs ANTES del await para evitar doble carga por Realtime)
  const playNextTrack = async (nextItem) => {
    if (!nextItem) {
      await playSmartAmbientTrack()
      return
    }

    const videoId = nextItem.songs?.provider_song_id
    recordPlayedSongId(videoId)

    // Actualizar referencias de inmediato ANTES del await para que un evento Realtime no reinicie el video
    currentTrackRef.current = nextItem
    setCurrentTrack(nextItem)
    setQueue((prev) => prev.filter((item) => item.id !== nextItem.id))
    setIsPlaying(true)

    if (videoId) {
      loadVideoInPlayer(videoId)
    }

    try {
      await updateQueueItem(nextItem.id, { status: 'playing' })
    } catch (error) {
      console.error('Error marcando canción como playing:', error)
      // Reintentar una vez tras 2s para evitar desincronización con la BD si hubo micro-corte de red
      setTimeout(() => {
        if (currentTrackRef.current?.id === nextItem.id) {
          updateQueueItem(nextItem.id, { status: 'playing' }).catch(() => {})
        }
      }, 2000)
    }
  }

  // 3. Avanzar automáticamente al terminar la canción (o al saltar) — optimizado para cero demoras
  const advanceToNextOrRandom = async (isManualSkip = false) => {
    // Si la canción saliente terminó mientras la entrante ya estaba arrancando el crossfade,
    // verificar que NO estemos en fullscreen de un solo iframe y que el deck entrante esté reproduciendo/buffereando
    if (!isManualSkip && standbyStateRef.current === 'starting' && crossfadeContextRef.current) {
      const incomingPlayer = playersRef.current[crossfadeContextRef.current.incomingDeck]
      const incomingState = incomingPlayer?.getPlayerState?.()
      if (!isSingleIframeFullscreen() && (incomingState === 1 || incomingState === 3)) {
        commitCrossfadeVolumeRamp(crossfadeContextRef.current, true)
        return
      }
      // Si el 2do iframe quedó bloqueado o estamos en fullscreen individual, cancelar y cargar directo en el deck activo
      cancelCrossfadeAndResetStandby(false)
      isTransitioningRef.current = false
    }
    if (isManualSkip && (standbyStateRef.current === 'starting' || standbyStateRef.current === 'fading')) {
      cancelCrossfadeAndResetStandby(false)
      isTransitioningRef.current = false
    }

    if (isTransitioningRef.current) return

    // Si terminó una canción estando sin internet y hay MP3 locales, pasar limpiamente a Respaldo Offline
    if (!isManualSkip && !navigator.onLine && offlineTracksRef.current.length > 0 && !isOfflineModeRef.current) {
      await enterOfflineMode('📡 Sin internet: continuando con Respaldo Offline...')
      return
    }

    const activeTrack = currentTrackRef.current
    const activeVideoId = activeTrack?.songs?.provider_song_id

    // Prevenir saltos en bucle para el mismo video
    if (!isManualSkip && activeVideoId && lastEndedVideoIdRef.current === activeVideoId) {
      return
    }

    // Camino ultrarrápido: si ya teníamos el siguiente video 100% pre-buffereado ('ready') en el deck de reserva, pasar al instante (<150ms)
    const validLocalQueue = (queueRef.current || []).filter(
      (i) => i.id !== activeTrack?.id && !completedQueueIdsRef.current.has(i.id)
    )
    const preloaded = preloadedNextTrackRef.current
    const preloadedMatches =
      !isSingleIframeFullscreen() &&
      preloaded &&
      standbyStateRef.current === 'ready' &&
      (validLocalQueue.length > 0
        ? !preloaded.isFallback && preloaded.id === validLocalQueue[0].id
        : preloaded.isFallback)

    if (preloadedMatches) {
      isTransitioningRef.current = true
      if (isManualSkip && activeTrack && !activeTrack.isFallback) {
        toast.success('Pasando a la siguiente canción')
      }
      const outgoingDeck = activeDeckRef.current
      const incomingDeck = getStandbyDeckKey(outgoingDeck)
      const incomingPlayer = playersRef.current[incomingDeck]
      try {
        incomingPlayer?.seekTo?.(0, true)
      } catch {}
      commitCrossfadeVolumeRamp(
        {
          outgoingDeck,
          incomingDeck,
          outgoingTrack: activeTrack,
          incomingTrack: preloaded,
        },
        true
      )
      return
    }

    isTransitioningRef.current = true
    if (activeVideoId) {
      lastEndedVideoIdRef.current = activeVideoId
    }

    let advanced = false
    try {
      if (activeVideoId) {
        recordPlayedSongId(activeVideoId)
      }

      // Marcar la canción saliente como 'played' EN SEGUNDO PLANO (sin esperar el HTTP para arrancar la siguiente)
      if (activeTrack && !activeTrack.isFallback && activeTrack.id) {
        markQueueIdCompleted(activeTrack.id)
        updateQueueItem(activeTrack.id, { status: 'played' }).catch((err) => {
          console.warn('No se pudo marcar como reproducida:', err)
        })
        if (isManualSkip) toast.success('Pasando a la siguiente canción')
      }

      // Si ya tenemos fila local en tiempo real, reproducir de inmediato sin esperar otro GET al servidor
      if (validLocalQueue.length > 0) {
        await playNextTrack(validLocalQueue[0])
      } else {
        // Solo consultar el servidor si la fila local está vacía
        let freshQueue = []
        try {
          const res = await getQueue(businessSlug, { role: 'player' })
          freshQueue = (res?.queue || []).filter(
            (i) => i.id !== activeTrack?.id && !completedQueueIdsRef.current.has(i.id)
          )
          setQueue(freshQueue)
        } catch (err) {
          console.warn('No se pudo consultar la cola:', err)
        }

        if (freshQueue.length > 0) {
          await playNextTrack(freshQueue[0])
        } else {
          await playSmartAmbientTrack()
        }
      }

      // Verificar que realmente cambió la canción
      advanced = currentTrackRef.current?.id !== activeTrack?.id
    } catch (error) {
      console.error('Error al avanzar de canción:', error)
      if (isManualSkip) toast.error('Error al cambiar de canción')
    } finally {
      if (!advanced) {
        // Falló: permitir reintento pronto en lugar de quedarse atascado
        lastEndedVideoIdRef.current = null
        setTimeout(() => {
          isTransitioningRef.current = false
        }, 3000)
      } else {
        setTimeout(() => {
          isTransitioningRef.current = false
        }, 2000)
      }
    }
  }

  // Actualizar siempre la referencia para los callbacks
  useEffect(() => {
    handleTrackEndedRef.current = () => {
      if (isOfflineModeRef.current) return
      advanceToNextOrRandom(false)
    }
  })

  const handleSkip = () => {
    if (isOfflineModeRef.current) {
      if (pendingOnlineRecoveryRef.current && navigator.onLine) {
        exitOfflineModeToLive()
      } else {
        playNextOfflineTrack()
        toast.success('Pasando a la siguiente canción offline')
      }
      return
    }
    advanceToNextOrRandom(true)
  }

  // Eliminar canción directamente desde la fila del Reproductor Central
  const handleRemoveFromQueue = async (itemId, songTitle) => {
    try {
      await removeFromQueue(itemId)
      const nextList = queueRef.current.filter((item) => item.id !== itemId)
      setQueue(nextList)
      queueRef.current = nextList
      invalidatePreloadIfStale(nextList)
      toast.success(songTitle ? `"${songTitle}" eliminada de la fila` : 'Canción eliminada de la fila')
    } catch (error) {
      toast.error(error.message || 'No se pudo eliminar la canción')
    }
  }

  // Reordenar canciones arrastrando y soltando (Drag & Drop)
  const handleDropQueueItem = async (targetIndex) => {
    if (draggedIndex === null || draggedIndex === targetIndex) {
      setDraggedIndex(null)
      setDragOverIndex(null)
      return
    }

    const previousQueue = [...queue]
    const updatedQueue = [...queue]
    const [movedItem] = updatedQueue.splice(draggedIndex, 1)
    updatedQueue.splice(targetIndex, 0, movedItem)

    // Actualización optimista inmediata
    setQueue(updatedQueue)
    queueRef.current = updatedQueue
    invalidatePreloadIfStale(updatedQueue)
    setDraggedIndex(null)
    setDragOverIndex(null)

    try {
      await reorderQueue(updatedQueue.map((item) => item.id))
      toast.success('Orden de la fila actualizado', { id: 'queue-reorder', duration: 2000 })
    } catch (error) {
      // Revertir si falló en el servidor
      setQueue(previousQueue)
      queueRef.current = previousQueue
      toast.error(error.message || 'No se pudo guardar el nuevo orden')
    }
  }

  // 1. Sincronizar cola desde la base de datos SIN interrumpir la canción que ya está sonando
  const fetchQueue = async () => {
    if (isTransitioningRef.current) return

    try {
      const res = await getQueue(businessSlug, { role: 'player' })
      if (res?.success) {
        if (res.business?.id) setBusinessId((prev) => prev || res.business.id)
        if (res.business?.name) setBusinessName(res.business.name)
        if (res.business?.branding) {
          setBusinessBranding((prev) => ({ ...prev, ...res.business.branding }))
          applyBusinessTheme(res.business.branding)
        }
        const pendingList = res.queue || []
        setQueue(pendingList)
        queueRef.current = pendingList
        invalidatePreloadIfStale(pendingList)

        // Si el Respaldo Offline está activo, no interrumpir el audio local con YouTube
        if (isOfflineModeRef.current) return

        const activeTrack = currentTrackRef.current

        // Caso 1: Hay una canción marcada explícitamente como 'playing' en la BD por DJ o Mesa
        if (res.currentTrack) {
          // Si esta canción ya la terminamos/saltamos localmente pero falló el PATCH en BD,
          // NO interrumpir la canción actual: reintentar marcarla como 'played' en segundo plano.
          if (completedQueueIdsRef.current.has(res.currentTrack.id)) {
            updateQueueItem(res.currentTrack.id, { status: 'played' }).catch(() => {})
            return
          }
          if (activeTrack?.id !== res.currentTrack.id) {
            currentTrackRef.current = res.currentTrack
            setCurrentTrack(res.currentTrack)
            loadVideoInPlayer(res.currentTrack.songs?.provider_song_id)
          }
          return
        }

        // Caso 2: El reproductor está completamente vacío (recién abierto, nada sonando)
        if (!activeTrack) {
          isTransitioningRef.current = true
          try {
            if (pendingList.length > 0) {
              await playNextTrack(pendingList[0])
            } else {
              await playSmartAmbientTrack()
            }
          } finally {
            setTimeout(() => {
              isTransitioningRef.current = false
            }, 2500)
          }
        }

        // Si ya hay una canción sonando (sea de ambiente o de cola), NO SE TOCA: se deja terminar tranquila
      }
    } catch (error) {
      console.warn('Error fetching queue:', error)
    }
  }

  // 4. Búsqueda para el personal del bar
  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([])
      setIsSearching(false)
      return
    }

    setIsSearching(true)
    const timeout = setTimeout(async () => {
      try {
        const res = await searchSongs(searchQuery.trim(), { limit: 30 })
        if (res?.data) {
          const filtered = res.data.filter((s) => s.duration > 30 && s.duration < 600)
          setSearchResults(filtered)
        }
      } catch (err) {
        console.warn('Search error:', err)
      } finally {
        setIsSearching(false)
      }
    }, 220)

    return () => clearTimeout(timeout)
  }, [searchQuery])

  // Poner una canción a sonar inmediatamente (Acción DJ / Bar) — con bloqueo anti-doble clic
  const handlePlayNow = async (song) => {
    if (busySongActionId) return
    setBusySongActionId(`play-${song.provider_song_id}`)
    isTransitioningRef.current = true
    try {
      if (isOfflineModeRef.current) {
        pendingOnlineRecoveryRef.current = false
        isOfflineModeRef.current = false
        setIsOfflineMode(false)
        stopOfflineMedia()
      }
      const activeTrack = currentTrackRef.current
      // 1. Guardar la canción actual si había una de la cola
      if (activeTrack && !activeTrack.isFallback && activeTrack.id) {
        markQueueIdCompleted(activeTrack.id)
        await updateQueueItem(activeTrack.id, { status: 'played' }).catch(() => {})
      }

      // 2. Crear y forzar como sonando
      const queueRes = await addToQueue({
        businessSlug,
        song,
      })

      if (queueRes?.data) {
        const directTrack = {
          ...queueRes.data,
          tables: { table_name: 'La Barra / DJ' },
        }
        recordPlayedSongId(song.provider_song_id)
        currentTrackRef.current = directTrack
        setCurrentTrack(directTrack)
        setIsPlaying(true)
        loadVideoInPlayer(song.provider_song_id)

        await updateQueueItem(queueRes.data.id, { status: 'playing' })
      }

      toast.success(`Sonando ahora: ${song.title}`)
      setIsSearchOpen(false)
      setSearchQuery('')
    } catch (error) {
      toast.error(error.message || 'Error al poner la canción')
      if (error?.data?.code === 'SONG_BLOCKED') {
        const blockedId = String(song.provider_song_id)
        setSearchResults((prev) => prev.filter((s) => String(s.provider_song_id) !== blockedId))
      }
    } finally {
      setBusySongActionId(null)
      setTimeout(() => {
        isTransitioningRef.current = false
      }, 2000)
    }
  }

  // Agregar canción a la cola desde la barra — con bloqueo anti-doble clic
  const handleAddToQueue = async (song) => {
    if (busySongActionId) return
    setBusySongActionId(`queue-${song.provider_song_id}`)
    try {
      await addToQueue({
        businessSlug,
        song,
      })
      toast.success(`Agregada a los turnos: ${song.title}`)
      fetchQueue()
      setIsSearchOpen(false)
      setSearchQuery('')
    } catch (error) {
      toast.error(error.message || 'Error al agregar a la cola')
      if (error?.data?.code === 'SONG_BLOCKED') {
        const blockedId = String(song.provider_song_id)
        setSearchResults((prev) => prev.filter((s) => String(s.provider_song_id) !== blockedId))
      }
    } finally {
      setBusySongActionId(null)
    }
  }

  // 5. Suscripción Realtime filtrada por negocio + Polling de respaldo (8s)
  useEffect(() => {
    fetchQueue()

    const interval = setInterval(() => {
      fetchQueue()
    }, 8000)

    return () => {
      clearInterval(interval)
    }
  }, [businessSlug])

  useEffect(() => {
    if (!businessId) return
    const channel = supabase
      .channel(`player-db-changes-${businessId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'playlist_queue', filter: `business_id=eq.${businessId}` },
        () => {
          fetchQueue()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [businessId])

  const executedCommandIdsRef = useRef(new Set())

  const executeRemoteCommand = (payload) => {
    const action = payload?.action
    if (!action) return
    if (payload?.id) {
      if (executedCommandIdsRef.current.has(payload.id)) return
      executedCommandIdsRef.current.add(payload.id)
      if (executedCommandIdsRef.current.size > 50) {
        const first = executedCommandIdsRef.current.values().next().value
        executedCommandIdsRef.current.delete(first)
      }
    }

    if (action === 'toggle_play') {
      remoteControlActionsRef.current.togglePlay?.()
      toast('Control Remoto: Play / Pausa', { id: 'remote-cmd', duration: 2000 })
    } else if (action === 'skip') {
      remoteControlActionsRef.current.handleSkip?.()
      toast('Control Remoto: Siguiente canción', { id: 'remote-cmd', duration: 2000 })
    } else if (action === 'toggle_mute') {
      remoteControlActionsRef.current.toggleMute?.()
      toast('Control Remoto: Silenciar / Sonido', { id: 'remote-cmd', duration: 2000 })
    } else if (action === 'set_volume' && typeof payload?.volume === 'number') {
      remoteControlActionsRef.current.applyVolume?.(payload.volume)
      toast(`Control Remoto: Volumen ${Math.round(payload.volume)}%`, {
        id: 'remote-vol',
        duration: 1500,
      })
    } else if (action === 'sync_queue') {
      remoteControlActionsRef.current.fetchQueue?.()
    }
  }

  // 5b. Heartbeat de presencia del Reproductor Central (cada 2.5s):
  // Reporta qué canción está sonando y recibe de vuelta cualquier comando remoto pendiente (volumen, pausa, skip)
  useEffect(() => {
    const ping = (playingState) => {
      sendPlayerHeartbeat(businessSlug, playingState, currentTrackRef.current, playerInstanceIdRef.current)
        .then((res) => {
          if (typeof res?.duplicatePlayerDetected === 'boolean') {
            setDuplicatePlayerWarning(res.duplicatePlayerDetected || sameDeviceDuplicateRef.current)
          }
          if (Array.isArray(res?.commands) && res.commands.length > 0) {
            res.commands.forEach((cmd) => executeRemoteCommand(cmd))
          }
        })
        .catch(() => {})
    }

    ping(isPlaying)
    const hbInterval = setInterval(() => {
      ping(isPlaying)
    }, 2500)

    return () => {
      clearInterval(hbInterval)
    }
  }, [businessSlug, isPlaying, currentTrack?.id, currentTrack?.songs?.provider_song_id])

  // Notificar desconexión solo al cerrar/salir de la página o desmontar el reproductor
  useEffect(() => {
    const handleBeforeUnload = () => {
      sendPlayerHeartbeat(businessSlug, false, currentTrackRef.current).catch(() => {})
    }
    window.addEventListener('pagehide', handleBeforeUnload)
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => {
      window.removeEventListener('pagehide', handleBeforeUnload)
      window.removeEventListener('beforeunload', handleBeforeUnload)
      handleBeforeUnload()
    }
  }, [businessSlug])

  const applyVolume = (nextVol) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(nextVol))))
    volumeRef.current = clamped
    setVolume(clamped)
    if (offlineAudioRef.current) {
      offlineAudioRef.current.volume = clamped / 100
      offlineAudioRef.current.muted = clamped === 0
    }
    if (clamped === 0) {
      isMutedRef.current = true
      setIsMuted(true)
    } else {
      isMutedRef.current = false
      setIsMuted(false)
    }
    // En Modo Offline mantener los decks de YouTube silenciados
    if (isOfflineModeRef.current) return

    const activePlayer = getActivePlayer()
    if (activePlayer && typeof activePlayer.setVolume === 'function') {
      if (clamped === 0) {
        activePlayer.setVolume(0)
        activePlayer.mute?.()
      } else if (standbyStateRef.current !== 'fading') {
        // Si no estamos en medio del ramp del crossfade, aplicar volumen de inmediato al deck activo
        activePlayer.unMute?.()
        activePlayer.setVolume(clamped)
      }
    }
  }

  // 5c. Escuchar comandos en vivo desde el Control Remoto Móvil (/remote/:businessSlug) vía Broadcast instantáneo
  const remoteControlActionsRef = useRef({})
  useEffect(() => {
    remoteControlActionsRef.current = {
      togglePlay,
      handleSkip,
      toggleMute,
      applyVolume,
      fetchQueue,
    }
  })

  useEffect(() => {
    const remoteChannel = supabase
      .channel(`remote-control-${businessSlug}`)
      .on('broadcast', { event: 'remote_command' }, ({ payload }) => {
        executeRemoteCommand(payload)
      })
      .subscribe()

    return () => {
      supabase.removeChannel(remoteChannel)
    }
  }, [businessSlug])

  // Buscar y reproducir automáticamente una versión alternativa (audio / letra / en vivo)
  // si el video original tiene restricciones de derechos de autor (LatinAutor/UMPG/Error 150/101)
  const tryPlayAlternative = async (blockedTrack) => {
    const song = blockedTrack?.songs
    if (!song) return false

    const rawTitle = song.title || ''
    const rawArtist = song.artist || ''
    const currentId = String(song.provider_song_id || '')

    const cleanTitle = rawTitle
      .replace(/\(video oficial\)/gi, '')
      .replace(/\(official video\)/gi, '')
      .replace(/oficial video hd/gi, '')
      .replace(/video oficial/gi, '')
      .replace(/\[original\]/gi, '')
      .replace(/\(audio\)/gi, '')
      .replace(/\(letra\)/gi, '')
      .replace(/\bhd\b/gi, '')
      .trim()

    // Priorizar versiones Audio / Topic / En vivo (casi 0% de bloqueo vs ~40% en videos fan de Letra)
    const queries = [
      `${cleanTitle} ${rawArtist} audio`,
      `${cleanTitle} audio`,
      `${cleanTitle} en vivo`,
      `${cleanTitle} ${rawArtist} topic`,
      `${cleanTitle} letra`,
    ]

    for (const q of queries) {
      try {
        const searchRes = await searchSongs(q, { limit: 12 })
        const candidates = (searchRes?.data || []).filter((cand) => {
          const cid = String(cand.provider_song_id || '')
          return (
            cid &&
            cid !== currentId &&
            !failedVideoIdsRef.current.has(cid) &&
            !recentPlayedIdsRef.current.includes(cid) &&
            cand.duration > 30 &&
            cand.duration < 600
          )
        })

        // Priorizar Topic / Audio / En Vivo y relegar fan "Letra" que suelen tener Error 150
        candidates.sort((a, b) => {
          const score = (s) => {
            const text = `${s?.title || ''} ${s?.artist || ''}`.toLowerCase()
            if (/\btopic\b/.test((s?.artist || '').toLowerCase()) || /\bcover audio\b/.test(text)) return 3
            if (/\baudio\b|\ben vivo\b|\blive\b/.test(text)) return 2
            if (/\bletra\b|\blyrics?\b/.test(text)) return -1
            return 0
          }
          return score(b) - score(a)
        })

        if (candidates.length > 0) {
          const altSong = candidates[0]
          failedVideoIdsRef.current.add(currentId)
          recordPlayedSongId(currentId)

          toast.success(
            `Cargando versión alternativa de "${cleanTitle}" para ${blockedTrack.tables?.table_name || 'el Bar'}...`,
            { id: 'yt-alt-song', duration: 4000 }
          )

          const updatedTrack = {
            ...blockedTrack,
            songs: {
              ...blockedTrack.songs,
              provider_song_id: altSong.provider_song_id,
              title: altSong.title,
              thumbnail_url: altSong.thumbnail_url || blockedTrack.songs?.thumbnail_url,
            },
          }
          currentTrackRef.current = updatedTrack
          setCurrentTrack(updatedTrack)
          isTransitioningRef.current = false
          loadVideoInPlayer(altSong.provider_song_id)
          return true
        }
      } catch (err) {
        console.warn('Error buscando versión alternativa:', err)
      }
    }

    return false
  }

  // Mantener siempre actualizado el manejador de errores de YouTube para evitar closures obsoletos
  useEffect(() => {
    onErrorHandlerRef.current = async (event) => {
      if (isOfflineModeRef.current) return
      const errorCode = event.data
      console.warn('Video de YouTube no disponible o bloqueado para embed:', errorCode)

      const badTrack = currentTrackRef.current
      const badId = badTrack?.songs?.provider_song_id

      // Si no hay internet y hay canciones offline cargadas, activar Respaldo Offline inmediatamente
      if (!navigator.onLine && offlineTracksRef.current.length > 0 && !isOfflineModeRef.current) {
        enterOfflineMode('📡 Sin internet: activando Respaldo Offline automático...')
        return
      }

      // Código 5: Error temporal del reproductor HTML5 (decodificador / corte breve de stream).
      // NO es bloqueo de derechos: reintentar reanudar el mismo video en el segundo exacto donde iba.
      if (errorCode === 5 && badId && html5RetryCountRef.current < 2) {
        html5RetryCountRef.current += 1
        const resumeSec = Math.max(0, Math.floor(lastKnownPlaybackTimeRef.current || 0))
        toast('Error temporal de reproducción. Reanudando video...', {
          id: 'yt-html5-retry',
          duration: 2500,
        })
        setTimeout(() => {
          if (
            !isOfflineModeRef.current &&
            String(currentTrackRef.current?.songs?.provider_song_id || '') === String(badId)
          ) {
            loadVideoInPlayer(badId, resumeSec)
          }
        }, 1200)
        return
      }

      if (badId && errorCode !== 5) {
        failedVideoIdsRef.current.add(String(badId))
        recordPlayedSongId(badId)
        // Reportar a la lista negra permanente del servidor para que no vuelva a salir en búsquedas
        if (errorCode === 150 || errorCode === 101 || errorCode === 100) {
          reportBlockedSong(badId, errorCode).catch(() => {})
        }
      }

      // Códigos 101/150: Propietario del video bloqueó reproducción externa (LatinAutor/UMPG/etc.)
      // Códigos 100/2: Video no encontrado o inválido
      // Reintentar hasta 4 versiones alternativas antes de rendirse para garantizar que el pedido del cliente SÍ suene
      if ((errorCode === 150 || errorCode === 101 || errorCode === 100 || errorCode === 2) && retryCountRef.current < 4) {
        retryCountRef.current += 1
        toast.error(
          'El video oficial tiene restricción de derechos externos. Buscando versión alternativa...',
          { id: 'yt-error-skip', duration: 3500 }
        )
        const foundAlt = await tryPlayAlternative(badTrack)
        if (foundAlt) return
      }

      // Si no hay alternativa disponible o vuelve a fallar, avanzar limpiamente sin bloqueo
      retryCountRef.current = 0
      html5RetryCountRef.current = 0
      toast.error(
        errorCode === 5
          ? 'No se pudo recuperar el video tras varios intentos. Saltando a la siguiente...'
          : 'No se pudo reproducir este video por derechos de autor. Saltando a la siguiente...',
        { id: 'yt-error-skip', duration: 3000 }
      )

      // Desbloquear transiciones para garantizar el salto inmediato
      isTransitioningRef.current = false
      lastEndedVideoIdRef.current = null

      setTimeout(() => {
        advanceToNextOrRandom(true)
      }, 400)
    }
  })

  // Manejadores unificados para Deck A y Deck B (siempre con closures frescos)
  useEffect(() => {
    onDeckStateChangeRef.current = (deckKey, event) => {
      // Si el Respaldo Offline está activo, ningún deck de YouTube puede despertar o sonar encima
      if (isOfflineModeRef.current) {
        const deckPlayer = playersRef.current[deckKey]
        try {
          deckPlayer?.mute?.()
          deckPlayer?.setVolume?.(0)
          deckPlayer?.pauseVideo?.()
          deckPlayer?.stopVideo?.()
        } catch {}
        return
      }
      const state = event.data

      // Eventos del deck de reserva (standby): controla precarga silenciosa e inicio del crossfade
      if (deckKey !== activeDeckRef.current) {
        const standbyPlayer = playersRef.current[deckKey]
        const expectedPreloadVid = String(preloadedNextTrackRef.current?.songs?.provider_song_id || '')
        const actualStandbyVid = String(standbyPlayer?.getVideoData?.()?.video_id || '')
        const standbyMatchesExpected =
          !expectedPreloadVid || !actualStandbyVid || actualStandbyVid === expectedPreloadVid

        if (standbyStateRef.current === 'prebuffering' && state === 1) {
          // Ignorar eventos rezagados de un video viejo que todavía se estaba descargando de este deck
          if (!standbyMatchesExpected) return
          // Ya está 100% buffereado en RAM: pausar en el segundo 0 en silencio absoluto listo para entrar al instante
          try {
            standbyPlayer?.mute?.()
            standbyPlayer?.setVolume?.(0)
            standbyPlayer?.seekTo?.(0, true)
            standbyPlayer?.pauseVideo?.()
          } catch {}
          standbyStateRef.current = 'ready'
        } else if (standbyStateRef.current === 'ready' && state === 1) {
          // Si seekTo(0) reanudó brevemente el deck en espera, volver a pausarlo en silencio
          try {
            standbyPlayer?.mute?.()
            standbyPlayer?.setVolume?.(0)
            standbyPlayer?.pauseVideo?.()
          } catch {}
        } else if (
          standbyStateRef.current === 'starting' &&
          state === 1 &&
          crossfadeContextRef.current?.incomingDeck === deckKey
        ) {
          const expectedIncomingVid = String(crossfadeContextRef.current?.incomingTrack?.songs?.provider_song_id || '')
          if (expectedIncomingVid && actualStandbyVid && actualStandbyVid !== expectedIncomingVid) {
            return
          }
          // El siguiente video arrancó: comenzar el crossfade suave de volumen ahora mismo
          commitCrossfadeVolumeRamp(crossfadeContextRef.current, false)
        }
        return
      }

      // Eventos del deck ACTIVO principal
      if (state === 0) {
        // 0 = YT.PlayerState.ENDED -> La canción terminó por completo
        retryCountRef.current = 0
        handleTrackEndedRef.current?.()
      } else if (state === 1) {
        retryCountRef.current = 0
        setIsPlaying(true)
        const activePlayer = playersRef.current[deckKey]
        if (
          activePlayer &&
          typeof activePlayer.setVolume === 'function' &&
          standbyStateRef.current !== 'fading'
        ) {
          if (isMutedRef.current) {
            activePlayer.mute?.()
          } else {
            activePlayer.unMute?.()
            activePlayer.setVolume(volumeRef.current)
          }
        }
      } else if (state === 2) {
        // Si la tablet/navegador pausó el video automáticamente al cambiar de pestaña/app sin que el dueño pausara,
        // intentar reanudar de inmediato (y no marcarlo como pausa manual)
        if (
          document.hidden &&
          !manualPausedRef.current &&
          !isOfflineModeRef.current &&
          standbyStateRef.current !== 'fading'
        ) {
          const activePlayer = playersRef.current[deckKey]
          setTimeout(() => {
            if (!manualPausedRef.current && !isOfflineModeRef.current) {
              try {
                if (activePlayer?.getPlayerState?.() === 2) {
                  activePlayer.playVideo?.()
                }
              } catch {}
            }
          }, 250)
          return
        }
        if (standbyStateRef.current !== 'fading') {
          setIsPlaying(false)
        }
      }
    }

    onDeckErrorRef.current = (deckKey, event) => {
      // Si falló el video que estábamos precargando en el deck de reserva, limpiarlo silenciosamente sin tocar el que suena
      if (deckKey !== activeDeckRef.current) {
        const errorCode = event.data
        const preloaded = preloadedNextTrackRef.current
        const preVid = preloaded?.songs?.provider_song_id

        if (preVid && errorCode !== 5) {
          failedVideoIdsRef.current.add(String(preVid))
          if (errorCode === 150 || errorCode === 101 || errorCode === 100) {
            reportBlockedSong(preVid, errorCode).catch(() => {})
          }
        }

        const wasStarting = standbyStateRef.current === 'starting'
        cancelCrossfadeAndResetStandby(false)
        if (wasStarting) {
          isTransitioningRef.current = false
        }
        return
      }

      // Error en el deck ACTIVO: delegar al manejador principal con reintentos / alternativa
      onErrorHandlerRef.current?.(event)
    }
  })

  // 6. Cargar API de YouTube (Doble Deck A/B para precarga y crossfade DJ sin silencios)
  useEffect(() => {
    if (!window.YT) {
      const tag = document.createElement('script')
      tag.src = 'https://www.youtube.com/iframe_api'
      const firstScriptTag = document.getElementsByTagName('script')[0]
      firstScriptTag.parentNode.insertBefore(tag, firstScriptTag)

      window.onYouTubeIframeAPIReady = initPlayers
    } else if (window.YT && window.YT.Player) {
      initPlayers()
    }

    function createDeckPlayer(deckKey, elementId, initialVideoId) {
      return new window.YT.Player(elementId, {
        height: '100%',
        width: '100%',
        videoId: initialVideoId,
        playerVars: {
          autoplay: deckKey === 'A' ? 1 : 0,
          controls: 1,
          fs: 0, // Evita pantalla completa de un solo iframe (se usa el botón unificado que soporta Mezcla DJ A/B y MP4)
          rel: 0,
          modestbranding: 1,
          origin: window.location.origin,
          enablejsapi: 1,
          playsinline: 1,
        },
        events: {
          onReady: () => {
            deckReadyRef.current[deckKey] = true
            if (deckKey === 'A') {
              playerRef.current = playersRef.current.A
              setPlayerReady(true)
              const activeVideoId = currentTrackRef.current?.songs?.provider_song_id
              if (activeVideoId) {
                loadVideoInPlayer(activeVideoId)
              }
            } else {
              try {
                playersRef.current.B?.mute?.()
                playersRef.current.B?.setVolume?.(0)
              } catch {}
            }
          },
          onStateChange: (event) => {
            onDeckStateChangeRef.current?.(deckKey, event)
          },
          onError: (event) => {
            onDeckErrorRef.current?.(deckKey, event)
          },
        },
      })
    }

    function initPlayers() {
      if (playersRef.current.A) return
      const initialVideoId = currentTrackRef.current?.songs?.provider_song_id || ''
      playersRef.current.A = createDeckPlayer('A', 'yt-player-deck-a', initialVideoId)
      playersRef.current.B = createDeckPlayer('B', 'yt-player-deck-b', '')
      playerRef.current = playersRef.current.A
    }

    return () => {
      try {
        playersRef.current.A?.destroy?.()
      } catch {}
      try {
        playersRef.current.B?.destroy?.()
      } catch {}
      playersRef.current = { A: null, B: null }
      deckReadyRef.current = { A: false, B: false }
      playerRef.current = null
    }
  }, [])

  // 7. Watchdog de progreso, precarga anticipada, crossfade DJ sin silencios y recuperación de buffering
  useEffect(() => {
    const watchdogInterval = setInterval(() => {
      if (isOfflineModeRef.current) return
      const activePlayer = getActivePlayer()
      if (!activePlayer || isTransitioningRef.current) return

      try {
        if (typeof activePlayer.getPlayerState === 'function') {
          const state = activePlayer.getPlayerState()

          // Estado 1 = PLAYING
          if (state === 1) {
            bufferingSinceRef.current = null
            unstartedSinceRef.current = null
            setNeedsAudioUnlock(false)

            if (
              typeof activePlayer.getCurrentTime === 'function' &&
              typeof activePlayer.getDuration === 'function'
            ) {
              const currentTime = activePlayer.getCurrentTime()
              const duration = activePlayer.getDuration()
              const playerVideoId = activePlayer.getVideoData?.()?.video_id
              const isMatchingVideo =
                !playerVideoId ||
                !loadedVideoIdRef.current ||
                String(playerVideoId) === String(loadedVideoIdRef.current)

              if (isMatchingVideo) {
                if (Number.isFinite(currentTime) && currentTime > 0) {
                  lastKnownPlaybackTimeRef.current = currentTime
                  stablePlayTicksRef.current += 1
                  // Solo resetear contadores de reintento cuando lleva al menos 8s reproduciendo estable
                  if (stablePlayTicksRef.current >= 8) {
                    bufferingRecoveryAttemptedRef.current = false
                    html5RetryCountRef.current = 0
                  }
                }

                // Validar duración real esperada para evitar cortes falsos por glitches del iframe o anuncios
                const expectedDuration = Number(currentTrackRef.current?.songs?.duration) || 0
                const durationLooksValid =
                  duration > 30 && (expectedDuration <= 30 || duration >= expectedDuration * 0.75)

                if (durationLooksValid && currentTime >= 10) {
                  const remaining = duration - currentTime

                  // 1. Cuando faltan <= 18s: precargar en silencio la siguiente canción en el deck de reserva
                  if (
                    remaining <= CROSSFADE_PRELOAD_BEFORE_SEC &&
                    remaining > 2 &&
                    standbyStateRef.current === 'idle' &&
                    !isFetchingPreloadRef.current
                  ) {
                    preloadNextTrackOnStandby()
                  }

                  // 2. Cuando faltan <= 6s y Mezcla DJ está activa: bajar suavemente volumen y arrancar el siguiente video
                  if (
                    crossfadeEnabledRef.current &&
                    remaining <= CROSSFADE_TRIGGER_BEFORE_SEC &&
                    remaining > 1.2 &&
                    (standbyStateRef.current === 'ready' || standbyStateRef.current === 'prebuffering')
                  ) {
                    if (startCrossfadeToPreloaded()) {
                      nearEndTicksRef.current = 0
                      return
                    }
                  }

                  // 3. Respaldo final: requerir 2 ticks consecutivos al final real para evitar saltos por lecturas momentáneas
                  if (currentTime >= duration - 1.0) {
                    nearEndTicksRef.current += 1
                    if (nearEndTicksRef.current >= 2) {
                      nearEndTicksRef.current = 0
                      handleTrackEndedRef.current?.()
                    }
                  } else {
                    nearEndTicksRef.current = 0
                  }
                } else {
                  nearEndTicksRef.current = 0
                }
              } else {
                nearEndTicksRef.current = 0
              }
            }
          } else if (state === 3) {
            // Estado 3 = BUFFERING
            nearEndTicksRef.current = 0
            stablePlayTicksRef.current = 0
            unstartedSinceRef.current = null
            if (!bufferingSinceRef.current) {
              bufferingSinceRef.current = Date.now()
            } else {
              const bufferedMs = Date.now() - bufferingSinceRef.current

              // Si se cayó el internet y ya se agotó el búfer del video (>4s), pasar a Respaldo Offline
              if (!navigator.onLine && offlineTracksRef.current.length > 0 && bufferedMs > 4000) {
                bufferingSinceRef.current = null
                enterOfflineMode('📡 Sin internet: activando Respaldo Offline automático...')
                return
              }

              // A los 15s de buffering: intentar reconectar el MISMO video en el segundo exacto antes de saltar
              if (!bufferingRecoveryAttemptedRef.current && bufferedMs > 15000 && loadedVideoIdRef.current) {
                bufferingRecoveryAttemptedRef.current = true
                bufferingSinceRef.current = Date.now()
                const resumeSec = Math.max(0, Math.floor(lastKnownPlaybackTimeRef.current || 0))
                toast('Red lenta: reconectando video donde quedó...', {
                  id: 'yt-buffer-retry',
                  duration: 3000,
                })
                loadVideoInPlayer(loadedVideoIdRef.current, resumeSec)
                return
              }

              // Solo si tras el reintento sigue congelado otros 30s (45s totales), pasar a la siguiente
              if (bufferingRecoveryAttemptedRef.current && bufferedMs > 30000) {
                bufferingSinceRef.current = null
                bufferingRecoveryAttemptedRef.current = false
                if (!navigator.onLine && offlineTracksRef.current.length > 0) {
                  enterOfflineMode('📡 Conexión perdida: activando Respaldo Offline...')
                  return
                }
                toast.error('Conexión lenta detectada. Pasando a la siguiente canción...', {
                  id: 'yt-buffer-skip',
                  duration: 3000,
                })
                isTransitioningRef.current = false
                lastEndedVideoIdRef.current = null
                handleTrackEndedRef.current?.()
              }
            }
          } else if ((state === -1 || state === 5) && currentTrackRef.current && !manualPausedRef.current) {
            // Estado -1 (UNSTARTED) o 5 (CUED) por > 3.5s -> Chrome bloqueó autoplay sin interacción
            nearEndTicksRef.current = 0
            bufferingSinceRef.current = null
            if (!unstartedSinceRef.current) {
              unstartedSinceRef.current = Date.now()
            } else if (Date.now() - unstartedSinceRef.current > 3500) {
              setNeedsAudioUnlock(true)
            }
          } else {
            nearEndTicksRef.current = 0
            bufferingSinceRef.current = null
          }
        }
      } catch (err) {
        // Ignorar posibles advertencias de comunicación Iframe antes de iniciar
      }
    }, 1000)

    return () => clearInterval(watchdogInterval)
  }, [])

  const handleUnlockAudio = () => {
    manualPausedRef.current = false
    setNeedsAudioUnlock(false)
    unstartedSinceRef.current = null
    if (isOfflineModeRef.current && offlineAudioRef.current) {
      offlineAudioRef.current.muted = false
      isMutedRef.current = false
      setIsMuted(false)
      offlineAudioRef.current.play?.().catch(() => {})
      setIsPlaying(true)
      toast.success('Sonido del bar activado')
      return
    }
    const activePlayer = getActivePlayer()
    if (!activePlayer) return
    try {
      activePlayer.unMute?.()
      activePlayer.setVolume?.(volumeRef.current)
      isMutedRef.current = false
      setIsMuted(false)
      activePlayer.playVideo?.()

      // Desbloquear también el Deck de reserva dentro del mismo gesto táctil (esencial para Mezcla DJ en tablets)
      const standbyPlayer = getStandbyPlayer()
      if (standbyPlayer && standbyStateRef.current === 'idle') {
        try {
          standbyPlayer.mute?.()
          standbyPlayer.setVolume?.(0)
          standbyPlayer.playVideo?.()
          setTimeout(() => {
            if (standbyStateRef.current === 'idle' || standbyStateRef.current === 'ready') {
              standbyPlayer.pauseVideo?.()
            }
          }, 150)
        } catch {}
      }

      setIsPlaying(true)
      toast.success('Sonido del bar activado')
    } catch {}
  }

  const togglePlay = () => {
    if (isOfflineModeRef.current && offlineAudioRef.current) {
      if (isPlaying) {
        manualPausedRef.current = true
        offlineAudioRef.current.pause()
        setIsPlaying(false)
      } else {
        manualPausedRef.current = false
        setNeedsAudioUnlock(false)
        offlineAudioRef.current.play?.().catch(() => {})
        setIsPlaying(true)
      }
      return
    }
    const activePlayer = getActivePlayer()
    if (!activePlayer) return
    if (isPlaying) {
      manualPausedRef.current = true
      const keepReadyPreload = standbyStateRef.current === 'ready'
      cancelCrossfadeAndResetStandby(keepReadyPreload)
      isTransitioningRef.current = false
      try {
        playersRef.current.A?.pauseVideo?.()
        playersRef.current.B?.pauseVideo?.()
      } catch {}
      setIsPlaying(false)
    } else {
      manualPausedRef.current = false
      setNeedsAudioUnlock(false)
      if (!isMutedRef.current) {
        activePlayer.unMute?.()
        activePlayer.setVolume?.(volumeRef.current)
      }
      activePlayer.playVideo()
      setIsPlaying(true)
    }
  }

  const toggleMute = () => {
    if (isOfflineModeRef.current && offlineAudioRef.current) {
      const nextMuted = !isMuted
      offlineAudioRef.current.muted = nextMuted
      isMutedRef.current = nextMuted
      setIsMuted(nextMuted)
      return
    }
    const activePlayer = getActivePlayer()
    if (!activePlayer) return
    if (isMuted) {
      isMutedRef.current = false
      activePlayer.unMute?.()
      if (standbyStateRef.current !== 'fading') {
        activePlayer.setVolume?.(volumeRef.current)
      }
      setIsMuted(false)
    } else {
      isMutedRef.current = true
      playersRef.current.A?.mute?.()
      playersRef.current.B?.mute?.()
      setIsMuted(true)
    }
  }

  return (
    <div
      className={
        isMinimized
          ? 'fixed bottom-4 right-4 z-50 w-72 sm:w-80 rounded-2xl bg-dark-100/95 backdrop-blur-xl border border-beer-500/40 shadow-2xl shadow-black/70 overflow-hidden text-white font-sans'
          : 'min-h-screen bg-dark-950 text-white flex flex-col justify-between p-4 lg:p-8 font-sans selection:bg-beer-500'
      }
    >
      {!isMinimized && <BillingReminderModal businessSlug={businessSlug} businessName={businessName} />}
      <div
        className={
          isMinimized
            ? 'flex items-center justify-between gap-2 px-3 py-2 bg-dark-50/90 border-b border-white/10'
            : 'hidden'
        }
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isPlaying ? 'bg-green-400 animate-pulse' : 'bg-amber-400'
            }`}
          />
          <span className="text-xs font-bold text-white truncate">
            {currentTrack?.songs?.title || 'Reproductor Activo'}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <Link
            to={`/player/${businessSlug}`}
            className="p-1.5 rounded-lg bg-beer-500/20 hover:bg-beer-500/30 text-beer-300 transition-colors"
            title="Volver a pantalla completa del Reproductor"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </Link>
          {onCloseMinimized && (
            <button
              type="button"
              onClick={onCloseMinimized}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 text-gray-400 hover:text-red-300 transition-colors"
              title="Detener y cerrar reproductor"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Barra Superior */}
      <header className={isMinimized ? 'hidden' : 'flex items-center justify-between border-b border-white/10 pb-4'}>
        <div className="flex items-center gap-4">
          <Logo
            size="md"
            businessName={businessName}
            subtitle={businessBranding.subtitle}
            logoUrl={businessBranding.logoUrl}
          />
          <div className="hidden sm:block pl-4 border-l border-white/10">
            <h1 className="text-lg font-bold text-white font-display">{businessName}</h1>
            <p className={`text-xs font-semibold flex items-center gap-1.5 ${
              isOfflineMode ? 'text-amber-400' : !isOnline ? 'text-red-400' : 'text-beer-400'
            }`}>
              <span className={`w-2 h-2 rounded-full animate-pulse ${
                isOfflineMode ? 'bg-amber-400' : !isOnline ? 'bg-red-500' : 'bg-green-500'
              }`}></span>
              {isOfflineMode
                ? 'Modo Respaldo Offline (Audio Local)'
                : !isOnline
                ? 'Sin conexión a internet'
                : 'Reproductor Central del Bar Activo'}
              {wakeLockActive && (
                <span
                  className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-green-500/15 border border-green-500/30 text-[10px] text-green-300"
                  title="La pantalla de la tablet permanecerá encendida automáticamente mientras suena la música"
                >
                  <Sun className="w-3 h-3" />
                  Pantalla activa
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 flex-wrap justify-end">
          {/* Botón para volver al Dashboard Administrativo */}
          <Link
            to="/admin/dashboard"
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 hover:text-white text-xs font-semibold transition-all border border-white/10"
            title="Ir al Dashboard de Administración"
          >
            <LayoutDashboard className="w-4 h-4 text-beer-400" />
            <span className="hidden sm:inline">Panel Admin</span>
          </Link>

          {/* Botón de Respaldo Offline (MP3 locales) */}
          <button
            onClick={() => setIsOfflineModalOpen(true)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition-all border ${
              isOfflineMode
                ? 'bg-amber-500/20 border-amber-500/50 text-amber-300 hover:bg-amber-500/30'
                : 'bg-white/5 hover:bg-white/10 border-white/10 text-gray-300 hover:text-white'
            }`}
            title="Cargar o gestionar canciones locales sin internet"
          >
            {isOfflineMode || !isOnline ? (
              <WifiOff className="w-4 h-4 text-amber-400" />
            ) : (
              <HardDrive className="w-4 h-4 text-beer-400" />
            )}
            <span className="hidden md:inline">Respaldo Offline</span>
            <span className="px-1.5 py-0.5 rounded-md bg-white/10 text-[10px] font-bold">
              {offlineTracks.length}
            </span>
          </button>

          {/* Botón para abrir el Buscador del Bar / DJ */}
          <button
            onClick={() => setIsSearchOpen(true)}
            className="flex items-center gap-2 px-4 sm:px-5 py-2.5 rounded-2xl bg-beer-gradient text-dark-200 font-bold text-xs sm:text-sm hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-beer/25"
          >
            <Search className="w-4 h-4" />
            <span>Buscar Música (Bar / DJ)</span>
          </button>

          <div className="glass px-3.5 py-1.5 rounded-2xl flex items-center gap-2 text-xs text-gray-300">
            <Users className="w-4 h-4 text-beer-400" />
            <span>{queue.length} en espera</span>
          </div>

          <button 
            onClick={fetchQueue}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 transition-colors text-gray-400 hover:text-white"
            title="Refrescar"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Aviso si hay otro Reproductor abierto para el mismo bar (evita cortes entre pestañas/equipos) */}
      <div className={!isMinimized && duplicatePlayerWarning ? 'mt-4' : 'hidden'}>
        {duplicatePlayerWarning && (
          <div className="px-4 py-3 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-200 flex items-center justify-between gap-3 text-xs sm:text-sm">
            <div className="flex items-center gap-2.5 min-w-0">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
              <span>
                <strong>Detectamos otro Reproductor abierto para este bar</strong> (en otra pestaña o dispositivo).
                Deja abierto solo uno para evitar que las canciones se corten; en celulares usa el{' '}
                <Link to={`/remote/${businessSlug}`} className="underline font-bold text-amber-300 hover:text-white">
                  Control Remoto
                </Link>.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDuplicatePlayerWarning(false)}
              className="p-1.5 rounded-lg hover:bg-white/10 text-amber-300 shrink-0"
              title="Ocultar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Contenido Principal: Dos Columnas (mantiene la misma jerarquía DOM en modo Mini-Player para no recargar YouTube) */}
      <main
        className={
          isMinimized
            ? 'flex flex-col'
            : 'grid grid-cols-1 lg:grid-cols-12 gap-6 my-6 flex-1 items-start'
        }
      >
        {/* Columna Izquierda: Video YouTube + Controles */}
        <div
          className={
            isMinimized ? 'flex flex-col' : 'lg:col-span-7 xl:col-span-8 flex flex-col gap-4'
          }
        >
          <div
            ref={videoStageRef}
            className={
              isStageFullscreen
                ? 'relative w-full h-full bg-black overflow-hidden group'
                : isMinimized
                ? 'relative aspect-video w-full overflow-hidden bg-black'
                : 'relative aspect-video w-full rounded-3xl overflow-hidden bg-black border border-beer-500/30 shadow-2xl shadow-beer/10 group'
            }
          >
            {/* Doble Deck YouTube (A y B) para precarga silenciosa y transición DJ sin silencios */}
            <div
              className={`absolute inset-0 w-full h-full transition-opacity duration-1000 ${
                activeDeck === 'A' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              }`}
            >
              <div id="yt-player-deck-a" className="w-full h-full"></div>
            </div>
            <div
              className={`absolute inset-0 w-full h-full transition-opacity duration-1000 ${
                activeDeck === 'B' ? 'opacity-100 z-10' : 'opacity-0 z-0 pointer-events-none'
              }`}
            >
              <div id="yt-player-deck-b" className="w-full h-full"></div>
            </div>

            {/* Botón de Pantalla Completa Unificada (soporta Deck A/B + Crossfade DJ + Videos MP4 sin congelarse) */}
            {!isMinimized && currentTrack && (
              <button
                type="button"
                onClick={toggleStageFullscreen}
                className={`absolute top-3 left-3 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/70 hover:bg-black/90 backdrop-blur-md border border-white/15 text-white text-xs font-semibold shadow-lg transition-all ${
                  isStageFullscreen
                    ? 'opacity-25 hover:opacity-100 focus:opacity-100'
                    : 'opacity-80 hover:opacity-100'
                }`}
                title={isStageFullscreen ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa (sin cortes entre videos)'}
              >
                {isStageFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5 text-beer-400" />
                    <span>Salir Pantalla Completa</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-beer-400" />
                    <span className="hidden sm:inline">Pantalla Completa</span>
                  </>
                )}
              </button>
            )}

            {/* Indicador discreto cuando está mezclando suavemente hacia la siguiente canción */}
            {isCrossfading && !isOfflineMode && (
              <div className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-full bg-black/70 backdrop-blur-md border border-beer-500/40 text-beer-300 text-xs font-bold flex items-center gap-1.5 shadow-lg animate-pulse pointer-events-none">
                <AudioWaveform className="w-3.5 h-3.5 text-beer-400" />
                <span>Mezclando siguiente...</span>
              </div>
            )}

            {/* Reproductor Local Unificado MP3/MP4 (siempre sin interferencia con YouTube) */}
            <video
              ref={offlineAudioRef}
              playsInline
              preload="auto"
              onEnded={() => {
                if (pendingOnlineRecoveryRef.current && navigator.onLine) {
                  exitOfflineModeToLive()
                } else {
                  playNextOfflineTrack()
                }
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              className={
                isOfflineMode && currentTrack?.isOfflineVideo
                  ? 'absolute inset-0 z-20 w-full h-full object-contain bg-black'
                  : 'hidden'
              }
            />

            {/* Overlay compacto para Video MP4 Offline (deja ver el video completo) */}
            {isOfflineMode && currentTrack?.isOfflineVideo && !isMinimized && (
              <div className="absolute inset-0 z-[25] pointer-events-none flex flex-col justify-between p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-black/70 backdrop-blur-md text-amber-300 border border-amber-500/40 shadow-lg">
                    <Film className="w-3.5 h-3.5" />
                    <span>Respaldo Offline • Video Local</span>
                  </span>
                  {isOnline && (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-black/70 backdrop-blur-md text-green-300 border border-green-500/40">
                      <Wifi className="w-3.5 h-3.5" />
                      <span>Internet disponible</span>
                    </span>
                  )}
                </div>

                <div className="flex items-end justify-between gap-3">
                  <div className="bg-black/70 backdrop-blur-md px-3.5 py-2 rounded-2xl border border-white/10 max-w-md min-w-0">
                    <p className="text-sm font-bold text-white truncate">
                      {currentTrack?.songs?.title || 'Video Offline'}
                    </p>
                    <p className="text-xs text-gray-300 truncate">
                      {currentTrack?.songs?.artist || 'Respaldo Local del Bar'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 pointer-events-auto">
                    {isOnline && (
                      <button
                        onClick={exitOfflineModeToLive}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-beer-gradient text-dark-200 font-bold text-xs hover:brightness-110 active:scale-95 transition-all shadow-lg"
                      >
                        <Wifi className="w-3.5 h-3.5" />
                        <span>Volver a Live</span>
                      </button>
                    )}
                    <button
                      onClick={handleSkip}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-black/75 hover:bg-black/90 text-white font-semibold text-xs border border-white/15 backdrop-blur-md transition-all"
                    >
                      <SkipForward className="w-3.5 h-3.5 text-beer-400" />
                      <span>Siguiente</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Overlay Visual cuando está activo el Respaldo Offline (Audio MP3) */}
            {isOfflineMode && !currentTrack?.isOfflineVideo && (
              <div className="absolute inset-0 z-20 bg-gradient-to-br from-dark-950 via-dark-200 to-black flex flex-col items-center justify-center p-6 text-center">
                <div className="w-20 h-20 rounded-full bg-amber-500/15 border border-amber-500/40 flex items-center justify-center mb-4 shadow-lg shadow-amber-500/10">
                  {isOnline ? (
                    <Wifi className="w-9 h-9 text-green-400 animate-pulse" />
                  ) : (
                    <WifiOff className="w-9 h-9 text-amber-400 animate-pulse" />
                  )}
                </div>

                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30 mb-3">
                  <HardDrive className="w-3.5 h-3.5" />
                  Modo Respaldo Offline Activo
                </span>

                <h2 className="text-xl sm:text-2xl font-bold text-white font-display max-w-lg truncate">
                  {currentTrack?.songs?.title || 'Reproduciendo música local...'}
                </h2>
                <p className="text-sm text-gray-400 mt-1">
                  {currentTrack?.songs?.artist || 'Audio guardado en este computador'}
                </p>

                <p className="text-xs text-gray-400 mt-4 max-w-md">
                  {isOnline
                    ? '🌐 ¡Internet restablecido! Al terminar esta canción volverá a la playlist en vivo, o puedes volver ahora.'
                    : '📡 Sin conexión a internet. Sonando éxitos locales del bar automáticamente.'}
                </p>

                <div className="flex flex-wrap items-center justify-center gap-3 mt-6">
                  {isOnline && (
                    <button
                      onClick={exitOfflineModeToLive}
                      className="flex items-center gap-2 px-5 py-2.5 rounded-2xl bg-beer-gradient text-dark-200 font-bold text-xs sm:text-sm hover:brightness-110 active:scale-95 transition-all shadow-lg shadow-beer/20"
                    >
                      <Wifi className="w-4 h-4" />
                      Volver a Playlist en Vivo
                    </button>
                  )}
                  <button
                    onClick={handleSkip}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-white/10 hover:bg-white/15 text-white font-semibold text-xs sm:text-sm border border-white/10 transition-all"
                  >
                    <SkipForward className="w-4 h-4 text-beer-400" />
                    Siguiente
                  </button>
                </div>
              </div>
            )}

            {needsAudioUnlock && currentTrack && (
              <div className="absolute inset-0 z-30 bg-black/75 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
                <button
                  type="button"
                  onClick={handleUnlockAudio}
                  className="px-6 py-4 rounded-2xl bg-beer-gradient text-dark-200 font-black text-base sm:text-lg flex items-center gap-3 shadow-2xl shadow-beer/40 hover:scale-105 active:scale-95 transition-all animate-pulse"
                >
                  <Volume2 className="w-6 h-6" />
                  <span>Tocar aquí para activar el sonido del bar</span>
                </button>
                <p className="text-xs text-gray-300 mt-3 max-w-sm">
                  El navegador requiere un clic inicial para habilitar la reproducción automática con audio.
                </p>
              </div>
            )}

            {!currentTrack && (
              <div className="absolute inset-0 bg-dark-100 flex flex-col items-center justify-center p-6 text-center">
                <Disc3 className="w-16 h-16 text-beer-500/40 animate-spin-slow mb-4" />
                <h3 className="text-xl font-bold text-white font-display">
                  Esperando solicitudes de las mesas
                </h3>
                <p className="text-sm text-gray-400 mt-2 max-w-md">
                  Los clientes pueden escanear el código QR de su mesa o puedes buscar canciones arriba.
                </p>
              </div>
            )}
          </div>

          {/* Controles compactos en modo Mini-Player flotante */}
          {isMinimized && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 bg-dark-50/90 border-t border-white/10">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-gray-400 truncate">
                  {currentTrack?.songs?.artist || businessName}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={togglePlay}
                  className="w-8 h-8 rounded-xl bg-beer-gradient text-dark-200 flex items-center justify-center active:scale-95 transition-all"
                  title={isPlaying ? 'Pausar' : 'Reanudar'}
                >
                  {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current ml-0.5" />}
                </button>
                <button
                  onClick={handleSkip}
                  className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center active:scale-95 transition-all"
                  title="Siguiente canción"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
                <button
                  onClick={toggleMute}
                  className="w-8 h-8 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 flex items-center justify-center transition-all"
                  title={isMuted ? 'Activar sonido' : 'Silenciar'}
                >
                  {isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          {/* Tarjeta de controles y tema sonando */}
          {!isMinimized && currentTrack && (
            <div className="card p-5 bg-dark-50/90 border-white/10 rounded-3xl flex flex-col sm:flex-row items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0 w-full sm:w-auto">
                <div className="w-14 h-14 rounded-2xl overflow-hidden flex-shrink-0 bg-black border border-white/10">
                  <img 
                    src={currentTrack.songs?.thumbnail_url} 
                    alt="Cover" 
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <span className={`text-[10px] px-2.5 py-0.5 rounded-full mb-1 font-bold inline-block ${
                    currentTrack.isFallback 
                      ? 'bg-blue-500/20 text-blue-400 border border-blue-500/30' 
                      : 'badge-beer'
                  }`}>
                    {currentTrack.isFallback 
                      ? `🎲 Aleatoria de las Más Sonadas en ${businessName}` 
                      : '🔥 Pedido de Cliente en Vivo'}
                  </span>
                  <h3 className="font-bold text-base sm:text-lg text-white line-clamp-1 leading-snug">
                    {currentTrack.songs?.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-gray-400 truncate mt-0.5">
                    {currentTrack.songs?.artist} •{' '}
                    <span className="text-beer-400 font-semibold">
                      {currentTrack.isFallback 
                        ? (currentTrack.playCount
                            ? `Top más sonadas (${currentTrack.playCount} reproducciones)`
                            : (ambientGenre || 'Las más sonadas del bar'))
                        : `Pedida por ${currentTrack.tables?.table_name || 'La Mesa'}`
                      }
                    </span>
                  </p>
                </div>
              </div>

              {/* Botones de control */}
              <div className="flex items-center gap-3 flex-shrink-0">
                <button
                  onClick={togglePlay}
                  className="w-12 h-12 rounded-2xl bg-beer-gradient text-dark-200 flex items-center justify-center hover:scale-105 active:scale-95 transition-all shadow-md shadow-beer/30"
                  title={isPlaying ? 'Pausar' : 'Reanudar'}
                >
                  {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
                </button>

                <button
                  onClick={handleSkip}
                  className="w-12 h-12 rounded-2xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center active:scale-95 transition-all"
                  title="Saltar a la siguiente canción"
                >
                  <SkipForward className="w-5 h-5" />
                </button>

                <button
                  onClick={toggleMute}
                  className="w-12 h-12 rounded-2xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white flex items-center justify-center transition-all"
                  title={isMuted ? 'Activar sonido' : 'Silenciar'}
                >
                  {isMuted ? <VolumeX className="w-5 h-5 text-red-400" /> : <Volume2 className="w-5 h-5" />}
                </button>

                <button
                  onClick={() => {
                    const next = !crossfadeEnabled
                    setCrossfadeEnabled(next)
                    toast.success(
                      next
                        ? 'Mezcla DJ activada: transición suave sin silencios'
                        : 'Mezcla DJ desactivada: reproducción canción por canción',
                      { id: 'crossfade-toggle', duration: 2200 }
                    )
                  }}
                  className={`h-12 px-3 rounded-2xl border flex items-center gap-1.5 text-xs font-bold transition-all ${
                    crossfadeEnabled
                      ? 'bg-beer-500/15 border-beer-500/40 text-beer-300 hover:bg-beer-500/25'
                      : 'bg-white/5 border-white/10 text-gray-400 hover:text-white hover:bg-white/10'
                  }`}
                  title="Baja suavemente el volumen al final de cada canción y mezcla la siguiente sin silencios"
                >
                  <AudioWaveform className="w-4 h-4" />
                  <span className="hidden sm:inline">Mezcla DJ</span>
                </button>

                <button
                  onClick={toggleStageFullscreen}
                  className={`w-12 h-12 rounded-2xl border flex items-center justify-center transition-all ${
                    isStageFullscreen
                      ? 'bg-beer-500/20 border-beer-500/40 text-beer-300'
                      : 'bg-white/5 hover:bg-white/10 border-white/10 text-gray-300 hover:text-white'
                  }`}
                  title={isStageFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa (TV / Monitor del bar)'}
                >
                  {isStageFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Columna Derecha: Próximos Turnos */}
        <div
          className={
            isMinimized
              ? 'hidden'
              : 'lg:col-span-5 xl:col-span-4 card p-5 bg-dark-50/80 border-white/10 rounded-3xl h-full flex flex-col'
          }
        >
          <div className="flex items-center justify-between pb-3 border-b border-white/10 mb-4">
            <h2 className="font-display font-bold text-base text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-beer-500" />
              <span>Próximos Turnos</span>
            </h2>
            <span className="badge-beer text-xs font-bold">
              {queue.length} en fila
            </span>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 max-h-[500px] pr-1">
            {queue.length > 0 ? (
              queue.map((item, index) => (
                <div
                  key={item.id}
                  draggable
                  onDragStart={() => setDraggedIndex(index)}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dragOverIndex !== index) setDragOverIndex(index)
                  }}
                  onDragLeave={() => {
                    if (dragOverIndex === index) setDragOverIndex(null)
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    handleDropQueueItem(index)
                  }}
                  onDragEnd={() => {
                    setDraggedIndex(null)
                    setDragOverIndex(null)
                  }}
                  className={`flex items-center p-3 gap-2.5 rounded-2xl border transition-all select-none cursor-grab active:cursor-grabbing ${
                    draggedIndex === index
                      ? 'opacity-45 border-beer-500/50 bg-dark-100'
                      : dragOverIndex === index
                        ? 'border-beer-400 bg-beer-500/15 scale-[1.01]'
                        : 'bg-dark-100/70 border-white/5 hover:border-beer-500/30'
                  }`}
                  title="Arrastra para cambiar el orden"
                >
                  <GripVertical className="w-4 h-4 text-gray-500 hover:text-beer-400 flex-shrink-0" />
                  <div className="w-7 h-7 rounded-full bg-beer-500/20 text-beer-400 flex items-center justify-center font-bold text-xs flex-shrink-0">
                    {index + 1}
                  </div>
                  <div className="w-11 h-11 rounded-xl overflow-hidden bg-black flex-shrink-0">
                    <img
                      src={item.songs?.thumbnail_url}
                      alt="Mini"
                      className="w-full h-full object-cover pointer-events-none"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <h4 className="font-semibold text-xs sm:text-sm text-white line-clamp-1">
                      {item.songs?.title}
                    </h4>
                    <p className="text-[11px] text-gray-400 truncate">
                      {item.songs?.artist}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-[10px] bg-white/10 text-gray-300 px-2 py-0.5 rounded-full font-medium">
                      {item.tables?.table_name || 'La Barra'}
                    </span>
                    <button
                      type="button"
                      draggable={false}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={() => handleRemoveFromQueue(item.id, item.songs?.title)}
                      className="p-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 transition-all active:scale-95"
                      title="Eliminar de la fila"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="text-center py-12 text-gray-500">
                <p className="text-sm font-semibold">No hay canciones pedidas por mesas</p>
                <p className="text-xs text-gray-600 mt-1">
                  Sonando música de ambiente inteligente automáticamente.
                </p>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* MODAL DEL BUSCADOR PARA EL PERSONAL DEL BAR / DJ */}
      {!isMinimized && isSearchOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-hidden">
          <div className="bg-dark-100 border border-beer-500/40 rounded-3xl w-full max-w-5xl max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl shadow-beer/20 animate-scale-up">
            {/* Cabecera del Modal */}
            <div className="p-4 border-b border-white/10 flex items-center justify-between gap-2 flex-shrink-0">
              <div className="flex items-center gap-2 text-beer-400 font-bold min-w-0">
                <Search className="w-5 h-5 flex-shrink-0" />
                <span className="text-base font-display truncate">Buscador Oficial del Bar ({businessName})</span>
              </div>
              <button
                onClick={() => setIsSearchOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/10 text-gray-400 hover:text-white flex-shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Input de Búsqueda Destacado */}
            <div className="p-4 border-b border-white/10 bg-dark-50 flex-shrink-0 relative z-30">
              <SearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                onClear={() => setSearchQuery('')}
                isLoading={isSearching}
                placeholder="Buscar cualquier canción, artista o género para el bar..."
              />
            </div>

            {/* Resultados de Búsqueda en Grid 16:9 */}
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y p-3 sm:p-4">
              {isSearching ? (
                <div className="flex flex-col items-center justify-center py-16 text-center space-y-2.5">
                  <Loader2 className="w-9 h-9 text-beer-400 animate-spin" />
                  <p className="text-sm font-bold text-white">Buscando canciones...</p>
                  <p className="text-xs text-gray-400">"{searchQuery}"</p>
                </div>
              ) : searchResults.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {searchResults.map((song) => {
                    const badges = getSongBadges(song.title)
                    return (
                      <div
                        key={song.provider_song_id}
                        className="flex flex-col justify-between p-3 gap-3 bg-dark-50 border border-white/10 hover:border-beer-500/40 rounded-2xl transition-all w-full max-w-full overflow-hidden"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="relative w-32 h-20 sm:w-36 sm:h-20 rounded-xl overflow-hidden bg-black border border-white/10 flex-shrink-0">
                            <img
                              src={song.thumbnail_url}
                              alt={song.title}
                              className="w-full h-full object-cover"
                            />
                            {song.duration > 0 && (
                              <span className="absolute bottom-1 right-1 bg-black/85 px-1.5 py-0.5 rounded text-[10px] font-bold font-mono text-white leading-none">
                                {formatDuration(song.duration)}
                              </span>
                            )}
                          </div>
                          <div className="flex-1 min-w-0 overflow-hidden">
                            <h4 className="font-bold text-sm text-white line-clamp-2 break-words leading-snug">
                              {song.title}
                            </h4>
                            <p className="text-xs text-gray-400 truncate mt-1">
                              {song.artist}
                            </p>
                            {badges.length > 0 && (
                              <div className="flex items-center gap-1 flex-wrap mt-1.5">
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
                            onClick={() => handlePlayNow(song)}
                            disabled={Boolean(busySongActionId)}
                            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-beer-gradient text-dark-200 text-xs font-bold hover:brightness-110 active:scale-95 transition-all shadow-sm shadow-beer/30 disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Interrumpir y sonar de inmediato"
                          >
                            <Zap className="w-3.5 h-3.5 fill-current" />
                            <span>{busySongActionId === `play-${song.provider_song_id}` ? 'Cargando...' : 'Sonar Ya'}</span>
                          </button>

                          <button
                            onClick={() => handleAddToQueue(song)}
                            disabled={Boolean(busySongActionId)}
                            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                            title="Agregar al final de la fila"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>{busySongActionId === `queue-${song.provider_song_id}` ? '...' : 'A la Fila'}</span>
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ) : searchQuery ? (
                <p className="text-center py-10 text-gray-400 text-sm">
                  {isSearching ? 'Buscando canciones...' : 'No se encontraron resultados.'}
                </p>
              ) : (
                <p className="text-center py-10 text-gray-500 text-sm">
                  Escribe el nombre de una canción o artista para buscar en YouTube.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Respaldo Offline (MP3 / Audio Local) */}
      {!isMinimized && isOfflineModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-dark-100 border border-white/10 rounded-3xl w-full max-w-2xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Cabecera del Modal */}
            <div className="p-5 border-b border-white/10 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                  <HardDrive className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-white font-display">
                    Respaldo Offline (Sin Internet)
                  </h2>
                  <p className="text-xs text-gray-400">
                    Sube archivos MP3 o videos MP4 locales para respaldo automático sin internet.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsOfflineModalOpen(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors"
                title="Cerrar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Pestañas del Modal */}
            <div className="px-5 pt-3 border-b border-white/10 flex items-center gap-2 bg-dark-50/20">
              <button
                onClick={() => setOfflineModalTab('local')}
                className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors ${
                  offlineModalTab === 'local'
                    ? 'border-beer-400 text-beer-400'
                    : 'border-transparent text-gray-400 hover:text-white'
                }`}
              >
                <HardDrive className="w-4 h-4" />
                <span>MP3 / MP4 en este PC ({offlineTracks.length})</span>
              </button>
              <button
                onClick={() => {
                  setOfflineModalTab('top20')
                  if (topBarSongs.length === 0) {
                    loadTopBarSongs()
                  }
                }}
                className={`flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold border-b-2 transition-colors ${
                  offlineModalTab === 'top20'
                    ? 'border-beer-400 text-beer-400'
                    : 'border-transparent text-gray-400 hover:text-white'
                }`}
              >
                <TrendingUp className="w-4 h-4" />
                <span>Top 20 más sonadas del bar</span>
              </button>
            </div>

            {offlineModalTab === 'local' ? (
              <>
                {/* Zona de Carga y Acciones Rápidas */}
                <div className="p-5 border-b border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-dark-50/40">
                  <label className="flex-1 flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-beer-gradient text-dark-200 font-bold text-sm cursor-pointer hover:brightness-110 active:scale-[0.99] transition-all shadow-md shadow-beer/20">
                    {isUploadingOffline ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Guardando archivos...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" />
                        <span>Subir MP3 / MP4 desde este PC</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="audio/*,video/mp4,video/webm,video/quicktime,.mp3,.m4a,.wav,.ogg,.mp4,.webm,.mov"
                      multiple
                      onChange={handleUploadOfflineFiles}
                      disabled={isUploadingOffline}
                      className="hidden"
                    />
                  </label>

                  <button
                    onClick={() => {
                      if (isOfflineMode) {
                        exitOfflineModeToLive()
                      } else {
                        enterOfflineMode('Modo Respaldo Offline activado manualmente')
                        setIsOfflineModalOpen(false)
                      }
                    }}
                    disabled={!isOfflineMode && offlineTracks.length === 0}
                    className={`flex items-center justify-center gap-2 px-4 py-3 rounded-2xl font-semibold text-xs sm:text-sm border transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                      isOfflineMode
                        ? 'bg-green-500/20 border-green-500/40 text-green-300 hover:bg-green-500/30'
                        : 'bg-white/5 hover:bg-white/10 border-white/10 text-white'
                    }`}
                  >
                    {isOfflineMode ? (
                      <>
                        <Wifi className="w-4 h-4" />
                        <span>Volver a Playlist en Vivo</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4 text-amber-400" />
                        <span>Probar Modo Offline</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Lista de Canciones y Videos Guardados */}
                <div className="flex-1 overflow-y-auto p-5 space-y-2">
                  {offlineTracks.length === 0 ? (
                    <div className="text-center py-10 px-4">
                      <Film className="w-10 h-10 text-gray-600 mx-auto mb-3" />
                      <p className="text-sm font-semibold text-gray-300">
                        Aún no hay archivos en el respaldo offline
                      </p>
                      <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
                        Haz clic en &ldquo;Subir MP3 / MP4 desde este PC&rdquo; y selecciona canciones o videos musicales (MP4), o revisa el Top 20 más sonado del bar.
                      </p>
                    </div>
                  ) : (
                    offlineTracks.map((track, idx) => {
                      const isVid = isOfflineVideoTrack(track)
                      return (
                        <div
                          key={track.id}
                          className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-white/5 border border-white/5 hover:border-white/10 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className="w-6 text-center text-xs font-bold text-gray-500">
                              {idx + 1}
                            </span>
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isVid ? 'bg-red-500/15' : 'bg-amber-500/15'
                            }`}>
                              {isVid ? (
                                <Film className="w-4 h-4 text-red-400" />
                              ) : (
                                <Music className="w-4 h-4 text-amber-400" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="text-sm font-semibold text-white truncate">{track.title}</p>
                                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                                  isVid
                                    ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                }`}>
                                  {isVid ? 'MP4' : 'Audio'}
                                </span>
                              </div>
                              <p className="text-xs text-gray-400 truncate">
                                {track.artist}
                                {track.size ? ` • ${(track.size / (1024 * 1024)).toFixed(1)} MB` : ''}
                              </p>
                            </div>
                          </div>
                          <button
                            onClick={() => handleDeleteOfflineTrack(track.id)}
                            className="p-2 rounded-xl text-gray-400 hover:text-red-400 hover:bg-red-500/10 transition-colors shrink-0"
                            title="Eliminar archivo"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )
                    })
                  )}
                </div>

                {/* Pie del Modal */}
                <div className="p-4 border-t border-white/10 flex items-center justify-between text-xs text-gray-400 bg-dark-50/40">
                  <span>{offlineTracks.length} {offlineTracks.length === 1 ? 'canción guardada' : 'canciones guardadas'} localmente</span>
                  {offlineTracks.length > 0 && (
                    <button
                      onClick={handleClearAllOfflineTracks}
                      className="text-red-400 hover:text-red-300 font-semibold transition-colors"
                    >
                      Vaciar todo
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                {/* Barra de acciones Top 20 */}
                <div className="p-4 border-b border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-dark-50/40">
                  <p className="text-xs text-gray-300 leading-relaxed">
                    Abre las 20 juntas en YouTube y dale <strong className="text-white">Guardar playlist</strong> para descargarlas con <strong className="text-white">YouTube Premium</strong>, o súbelas en MP3.
                  </p>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {topBarSongs.some((s) => s.provider_song_id) && (
                      <a
                        href={`https://www.youtube.com/watch_videos?video_ids=${topBarSongs
                          .map((s) => s.provider_song_id)
                          .filter(Boolean)
                          .join(',')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs transition-all shadow-md shadow-red-600/20"
                        title="Abre las 20 canciones juntas como playlist en YouTube"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir Playlist en YouTube</span>
                      </a>
                    )}
                    <button
                      onClick={handleCopyTop20List}
                      disabled={topBarSongs.length === 0}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-beer-gradient text-dark-200 font-bold text-xs hover:brightness-110 disabled:opacity-40 transition-all"
                    >
                      {copiedTopList ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedTopList ? 'Copiado' : 'Copiar lista'}</span>
                    </button>
                    <button
                      onClick={loadTopBarSongs}
                      disabled={isLoadingTopSongs}
                      className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-gray-300 hover:text-white border border-white/10 transition-colors"
                      title="Actualizar Top 20"
                    >
                      <RefreshCw className={`w-4 h-4 ${isLoadingTopSongs ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Lista Top 20 más sonadas */}
                <div className="flex-1 overflow-y-auto p-5 space-y-2">
                  {isLoadingTopSongs ? (
                    <div className="flex items-center justify-center py-12 text-gray-400 gap-2 text-sm">
                      <Loader2 className="w-5 h-5 animate-spin text-beer-400" />
                      <span>Calculando las más sonadas del bar...</span>
                    </div>
                  ) : topBarSongs.length === 0 ? (
                    <div className="text-center py-10 px-4">
                      <TrendingUp className="w-10 h-10 text-gray-600 mx-auto mb-3" />
                      <p className="text-sm font-semibold text-gray-300">
                        Aún no hay historial suficiente en este bar
                      </p>
                      <p className="text-xs text-gray-500 mt-1">
                        A medida que los clientes pidan canciones, aquí aparecerá el Top 20 más sonado.
                      </p>
                    </div>
                  ) : (
                    topBarSongs.map((song, idx) => (
                      <div
                        key={song.provider_song_id || song.id || idx}
                        className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-white/5 border border-white/5 hover:border-white/10 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className={`w-6 text-center text-xs font-bold shrink-0 ${
                            idx < 3 ? 'text-beer-400' : 'text-gray-500'
                          }`}>
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-white truncate">{song.title}</p>
                            <p className="text-xs text-gray-400 truncate">
                              {song.artist || 'YouTube'}
                              {song.play_count ? ` • ${song.play_count} ${song.play_count === 1 ? 'vez' : 'veces'}` : ''}
                            </p>
                          </div>
                        </div>
                        {song.provider_song_id && (
                          <a
                            href={`https://music.youtube.com/watch?v=${song.provider_song_id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-beer-400 hover:text-beer-300 font-semibold border border-white/10 shrink-0 transition-colors"
                            title="Abrir en YouTube Music"
                          >
                            <span>Abrir</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>

                <div className="p-4 border-t border-white/10 flex items-center justify-between text-xs text-gray-400 bg-dark-50/40">
                  <span>Top {topBarSongs.length} canciones más pedidas en {businessName}</span>
                  <span>Fuente: historial del bar</span>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Footer */}
      <footer
        className={
          isMinimized
            ? 'hidden'
            : 'text-center text-xs text-gray-500 pt-2 border-t border-white/5 flex flex-col sm:flex-row items-center justify-between gap-2'
        }
      >
        <span>{businessName} • Computador Central de Sonido</span>
        <span className="text-gray-400">
          Powered by <strong className="text-beer-400">CJ Systems</strong> — Ing. Ciro José
        </span>
      </footer>
    </div>
  )
}
