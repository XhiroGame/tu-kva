import supabaseAdmin from '../config/supabase.js'
import { getBusinessBranding } from '../utils/branding.js'
import { canAccessBusiness } from '../utils/access.js'
import YouTubeProvider from '../services/music/YouTubeProvider.js'

const ytProvider = new YouTubeProvider()

// Memoria para rastrear solicitudes por dispositivo e IP (ventana de 10 minutos)
const deviceRequestsMap = new Map()

// Heartbeat en tiempo real del Reproductor Central por negocio (detecta si la pestaña del bar está abierta y sonando)
const playerHeartbeatMap = new Map()

// Cola de comandos remotos en memoria por negocio (garantiza entrega 100% aunque falle WebSocket Broadcast)
const pendingRemoteCommandsMap = new Map()

// Limpieza periódica cada 15 minutos para evitar acumulación en memoria
setInterval(() => {
  const cutoff = Date.now() - 10 * 60 * 1000
  for (const [key, timestamps] of deviceRequestsMap.entries()) {
    const valid = timestamps.filter((t) => t > cutoff)
    if (valid.length === 0) {
      deviceRequestsMap.delete(key)
    } else {
      deviceRequestsMap.set(key, valid)
    }
  }
}, 15 * 60 * 1000).unref?.()

/**
 * Resuelve un negocio por su slug exacto (manteniendo soporte automático para 'tu-kva')
 */
async function resolveBusinessBySlug(businessSlug) {
  const safeSlug = String(businessSlug || 'tu-kva').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'tu-kva'

  const { data: exactBiz } = await supabaseAdmin
    .from('businesses')
    .select('id, name, slug')
    .eq('slug', safeSlug)
    .maybeSingle()

  if (exactBiz) return exactBiz

  if (safeSlug === 'tu-kva') {
    const { data: defaultBiz } = await supabaseAdmin
      .from('businesses')
      .select('id, name, slug')
      .eq('id', 'a1b2c3d4-0000-0000-0000-000000000001')
      .maybeSingle()

    if (defaultBiz) return defaultBiz

    const { data: fallbackBiz } = await supabaseAdmin
      .from('businesses')
      .upsert(
        { id: 'a1b2c3d4-0000-0000-0000-000000000001', name: 'Tu K-VA', slug: 'tu-kva' },
        { onConflict: 'id' }
      )
      .select('id, name, slug')
      .single()
    return fallbackBiz
  }

  return null
}

/**
 * GET /api/queue/:businessSlug
 * Obtiene la lista actual de canciones en cola y la canción en reproducción
 */
export async function getQueue(req, res) {
  try {
    const { businessSlug } = req.params

    // 1. Obtener el business_id por el slug exacto
    const business = await resolveBusinessBySlug(businessSlug)
    if (!business) {
      return res.status(404).json({ success: false, message: 'Establecimiento no encontrado' })
    }

    // 2. Obtener la cola activa (playing y pending) ordenada por posición
    const { data: queue, error: qError } = await supabaseAdmin
      .from('playlist_queue')
      .select(`
        id,
        status,
        position,
        requested_at,
        played_at,
        table_id,
        tables ( id, table_name ),
        songs ( id, provider, provider_song_id, title, artist, thumbnail_url, duration, stream_url )
      `)
      .eq('business_id', business.id)
      .in('status', ['playing', 'pending'])
      .order('position', { ascending: true })

    if (qError) throw qError

    let currentTrack = queue.find((item) => item.status === 'playing') || null
    const pendingQueue = queue.filter((item) => item.status === 'pending')

    const hb = playerHeartbeatMap.get(business.id)
    const isPlayerConnected = Boolean(hb && Date.now() - hb.lastSeen < 20000)
    const isPlayerActive = Boolean(isPlayerConnected && hb.isPlaying)
    const isPlayerRequest = req.query.role === 'player'

    // Auto-expirar canción "playing" si el reproductor del bar se cerró y ya superó su duración (+ 2 min margen)
    // Si el reproductor sigue conectado (ej. dueño pausó brevemente para hablar), dar 15 min de margen antes de expirar
    if (currentTrack) {
      const startedAt = new Date(currentTrack.played_at || currentTrack.requested_at).getTime()
      const trackDurationSec = Number(currentTrack.songs?.duration) || 360
      const marginSec = isPlayerConnected ? 900 : 120
      const maxValidMs = (trackDurationSec + marginSec) * 1000

      if (!isNaN(startedAt) && Date.now() - startedAt > maxValidMs) {
        await supabaseAdmin
          .from('playlist_queue')
          .update({ status: 'played' })
          .eq('id', currentTrack.id)
        currentTrack = null
      }
    }

    // Para clientes en mesa:
    // - Si hay pedido de mesa en estado 'playing' y el reproductor está activo, mostrarlo.
    // - Si NO hay pedido en BD pero el reproductor está tocando una canción aleatoria/ambiente,
    //   mostrar la canción real reportada por el heartbeat del reproductor.
    let visibleCurrentTrack = null
    if (isPlayerRequest) {
      visibleCurrentTrack = currentTrack
    } else if (isPlayerActive) {
      visibleCurrentTrack = currentTrack || hb?.currentTrack || null
    }

    const branding = await getBusinessBranding(business.id)

    return res.json({
      success: true,
      business: {
        ...business,
        branding,
      },
      playerActive: isPlayerActive,
      currentTrack: visibleCurrentTrack,
      queue: pendingQueue,
    })
  } catch (error) {
    console.error('[Get Queue Error]', error)
    return res.status(500).json({ success: false, message: error.message })
  }
}

/**
 * POST /api/queue
 * Agrega una canción a la cola desde la mesa del cliente
 * Body: { businessSlug, qrToken, song }
 */
export async function addToQueue(req, res) {
  try {
    const { businessSlug, qrToken, song, deviceId } = req.body

    if (!song || !song.provider_song_id) {
      return res.status(400).json({ success: false, message: 'Datos de canción incompletos' })
    }

    // 1. Validar establecimiento por slug exacto
    const business = await resolveBusinessBySlug(businessSlug)
    if (!business) {
      return res.status(404).json({ success: false, message: 'Establecimiento no encontrado' })
    }

    // 2. Validar mesa por qr_token (obligatorio para clientes no autenticados)
    const isAdminOrDj = Boolean(req.user)
    let tableId = null

    if (qrToken) {
      const { data: table } = await supabaseAdmin
        .from('tables')
        .select('id, active')
        .eq('qr_token', qrToken)
        .eq('business_id', business.id)
        .maybeSingle()

      if (table && table.active) {
        tableId = table.id
      }
    }

    if (!isAdminOrDj && !tableId) {
      return res.status(403).json({
        success: false,
        message: 'Código QR de mesa inválido o inactivo. Escanea el código QR de tu mesa para pedir canciones.',
      })
    }

    // Si es un pedido de admin/DJ sin QR de mesa, validar que pertenezca a este negocio
    if (isAdminOrDj && !tableId) {
      const allowed = await canAccessBusiness(req.user, business.id)
      if (!allowed) {
        return res.status(403).json({
          success: false,
          message: 'No tienes permiso para agregar canciones a otro establecimiento.',
        })
      }
    }

    // 3. Regla de Duración Máxima (máx 10 minutos / 600 segundos)
    const MAX_DURATION_SECONDS = 600
    if (song.duration && song.duration > MAX_DURATION_SECONDS) {
      return res.status(400).json({
        success: false,
        message: 'La canción es demasiado larga (máximo 10 minutos para mantener la rotación)',
      })
    }

    // 4. Regla de Duplicados Activos: verificar si la canción ya está en cola o sonando
    const { data: existingInQueue } = await supabaseAdmin
      .from('playlist_queue')
      .select('id, status, songs!inner(provider_song_id)')
      .eq('business_id', business.id)
      .in('status', ['pending', 'playing'])
      .eq('songs.provider_song_id', String(song.provider_song_id))
      .limit(1)

    if (existingInQueue && existingInQueue.length > 0) {
      return res.status(400).json({
        success: false,
        message: '¡Esta canción ya está en la playlist o sonando en este momento!',
      })
    }

    // 5. Regla Antimonopolio configurable por negocio:
    // - 'table_and_device' (por defecto): limita por mesa QR y por teléfono/dispositivo
    // - 'device_only' (ideal para pocos QRs grandes compartidos): limita ÚNICAMENTE por teléfono/dispositivo
    const bizConfig = await getBusinessBranding(business.id)
    const maxSongsPerWindow = Math.max(1, parseInt(bizConfig?.maxSongsPerWindow, 10) || 2)
    const windowMinutes = Math.max(1, parseInt(bizConfig?.windowMinutes, 10) || 10)
    const rateLimitMode = bizConfig?.rateLimitMode === 'device_only' ? 'device_only' : 'table_and_device'
    const windowMs = windowMinutes * 60 * 1000
    const songsLabel = maxSongsPerWindow === 1 ? '1 canción' : `${maxSongsPerWindow} canciones`

    const isClientOrder = !isAdminOrDj
    const clientIp = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown-ip'
    const deviceKey = `${business.id}:${deviceId ? `dev:${deviceId}` : `ip:${clientIp}`}`
    const now = Date.now()

    if (isClientOrder) {
      // 5.a Por Código QR / Mesa en Base de Datos (solo si el negocio usa modo 'table_and_device')
      if (rateLimitMode === 'table_and_device' && tableId) {
        const windowAgoIso = new Date(now - windowMs).toISOString()
        const { data: recentRequests } = await supabaseAdmin
          .from('playlist_queue')
          .select('id, requested_at')
          .eq('business_id', business.id)
          .eq('table_id', tableId)
          .gte('requested_at', windowAgoIso)
          .order('requested_at', { ascending: true })

        if (recentRequests && recentRequests.length >= maxSongsPerWindow) {
          const oldestTime = new Date(recentRequests[0].requested_at).getTime()
          const minutesRemaining = Math.max(1, Math.ceil((oldestTime + windowMs - now) / 60000))
          return res.status(429).json({
            success: false,
            message: `Límite alcanzado: Máximo ${songsLabel} cada ${windowMinutes} minutos por mesa. Podrán pedir otra en aprox. ${minutesRemaining} min.`,
            minutesRemaining,
          })
        }
      }

      // 5.b Por Dispositivo Móvil / Teléfono en Memoria (aplica siempre)
      const currentTimestamps = (deviceRequestsMap.get(deviceKey) || []).filter((t) => t > now - windowMs)
      if (currentTimestamps.length >= maxSongsPerWindow) {
        const oldestTime = currentTimestamps[0]
        const minutesRemaining = Math.max(1, Math.ceil((oldestTime + windowMs - now) / 60000))
        return res.status(429).json({
          success: false,
          message: `Has alcanzado el límite de ${songsLabel} cada ${windowMinutes} minutos desde este teléfono. Podrás pedir otra en aprox. ${minutesRemaining} min.`,
          minutesRemaining,
        })
      }
    }

    // 6. Verificar lista negra global (BLOCKED_EMBED), pre-chequear embed de YouTube y auto-reemplazar si está bloqueada
    const providerName = song.provider || 'youtube'
    const providerSongId = String(song.provider_song_id)

    const upsertSongRecord = async (songObj) => {
      const pid = String(songObj.provider_song_id)
      const prov = songObj.provider || 'youtube'
      const { data: existing } = await supabaseAdmin
        .from('songs')
        .select('id, stream_url')
        .eq('provider', prov)
        .eq('provider_song_id', pid)
        .maybeSingle()

      if (existing) return existing

      const { data: inserted, error: insertErr } = await supabaseAdmin
        .from('songs')
        .upsert(
          {
            provider: prov,
            provider_song_id: pid,
            title: songObj.title,
            artist: songObj.artist,
            album: songObj.album || null,
            thumbnail_url: songObj.thumbnail_url,
            duration: songObj.duration || 0,
            stream_url: songObj.stream_url,
          },
          { onConflict: 'provider,provider_song_id', ignoreDuplicates: true }
        )
        .select('id, stream_url')
        .maybeSingle()

      if (insertErr) throw insertErr
      if (inserted) return inserted

      const { data: refetched, error: refetchErr } = await supabaseAdmin
        .from('songs')
        .select('id, stream_url')
        .eq('provider', prov)
        .eq('provider_song_id', pid)
        .single()
      if (refetchErr) throw refetchErr
      return refetched
    }

    const existingSong = await supabaseAdmin
      .from('songs')
      .select('id, stream_url')
      .eq('provider', providerName)
      .eq('provider_song_id', providerSongId)
      .maybeSingle()
      .then((r) => r.data)

    let effectiveSong = song
    let swappedFromBlocked = false
    let savedSong = existingSong

    let isBlocked = existingSong?.stream_url === 'BLOCKED_EMBED'
    if (!isBlocked && providerName === 'youtube' && /^[a-zA-Z0-9_-]{11}$/.test(providerSongId)) {
      const embedCheck = await ytProvider.isVideoEmbeddable(providerSongId)
      if (!embedCheck.ok) {
        isBlocked = true
        await markSongAsBlockedInDb(providerSongId, existingSong?.id)
      }
    }

    if (isBlocked) {
      const alt = await ytProvider.findPlayableAlternative(song)
      if (!alt) {
        return res.status(400).json({
          success: false,
          code: 'SONG_BLOCKED',
          message: 'Este video está restringido por derechos de autor en YouTube. Prueba buscando otra versión (audio o en vivo).',
        })
      }
      effectiveSong = alt
      swappedFromBlocked = true
      savedSong = await upsertSongRecord(alt)
    } else if (!savedSong) {
      savedSong = await upsertSongRecord(effectiveSong)
      if (savedSong?.stream_url === 'BLOCKED_EMBED') {
        const alt = await ytProvider.findPlayableAlternative(song)
        if (!alt) {
          return res.status(400).json({
            success: false,
            code: 'SONG_BLOCKED',
            message: 'Este video está restringido por derechos de autor en YouTube. Prueba buscando otra versión (audio o en vivo).',
          })
        }
        effectiveSong = alt
        swappedFromBlocked = true
        savedSong = await upsertSongRecord(alt)
      }
    }

    // 7. Calcular la siguiente posición en la cola
    const { data: maxPositionData } = await supabaseAdmin
      .from('playlist_queue')
      .select('position')
      .eq('business_id', business.id)
      .in('status', ['pending', 'playing'])
      .order('position', { ascending: false })
      .limit(1)

    const nextPosition = (maxPositionData?.[0]?.position ?? -1) + 1

    // 8. Insertar en playlist_queue
    const { data: queueItem, error: queueError } = await supabaseAdmin
      .from('playlist_queue')
      .insert({
        business_id: business.id,
        table_id: tableId,
        song_id: savedSong.id,
        status: 'pending',
        position: nextPosition,
        requested_at: new Date().toISOString(),
      })
      .select(`
        id,
        status,
        position,
        songs (*)
      `)
      .single()

    if (queueError) throw queueError

    // 9. Registrar pedido en el historial en memoria del dispositivo
    if (isClientOrder) {
      const valid = (deviceRequestsMap.get(deviceKey) || []).filter((t) => t > now - windowMs)
      valid.push(now)
      deviceRequestsMap.set(deviceKey, valid)
    }

    return res.json({
      success: true,
      swappedFromBlocked,
      message: swappedFromBlocked
        ? 'Video bloqueado reemplazado automáticamente por una versión reproducible'
        : 'Canción agregada a la playlist con éxito',
      data: queueItem,
    })
  } catch (error) {
    console.error('[Add To Queue Error]', error)
    return res.status(500).json({ success: false, message: error.message })
  }
}

/**
 * PATCH /api/queue/:itemId
 * Cambia el estado de una canción en la cola (playing, played, skipped)
 */
export async function updateQueueStatus(req, res) {
  try {
    const { itemId } = req.params
    const { status } = req.body // 'playing' | 'played' | 'skipped'

    const { data: targetItem } = await supabaseAdmin
      .from('playlist_queue')
      .select('business_id')
      .eq('id', itemId)
      .maybeSingle()

    if (!targetItem) {
      return res.status(404).json({ success: false, message: 'Elemento de cola no encontrado' })
    }

    if (!(await canAccessBusiness(req.user, targetItem.business_id))) {
      return res.status(403).json({ success: false, message: 'No tienes permiso para modificar la cola de este negocio' })
    }

    const updateData = { status }
    if (status === 'playing') {
      updateData.played_at = new Date().toISOString()

      // Garantizar que ninguna otra canción quede en estado 'playing' simultáneamente
      if (targetItem.business_id) {
        await supabaseAdmin
          .from('playlist_queue')
          .update({ status: 'played' })
          .eq('business_id', targetItem.business_id)
          .eq('status', 'playing')
          .neq('id', itemId)
      }
    }

    const { data, error } = await supabaseAdmin
      .from('playlist_queue')
      .update(updateData)
      .eq('id', itemId)
      .select(`
        id,
        status,
        position,
        requested_at,
        played_at,
        table_id,
        tables ( id, table_name ),
        songs ( id, provider, provider_song_id, title, artist, thumbnail_url, duration, stream_url )
      `)
      .single()

    if (error) throw error

    return res.json({ success: true, data })
  } catch (error) {
    console.error('[Update Queue Error]', error)
    return res.status(500).json({ success: false, message: error.message })
  }
}

/**
 * POST /api/queue/:businessSlug/heartbeat
 * Registra que el Reproductor Central del bar está abierto y reporta si está reproduciendo audio
 */
export async function playerHeartbeat(req, res) {
  try {
    const isPlaying = Boolean(req.body?.isPlaying)
    const rawTrack = req.body?.currentTrack || null
    const sanitizedTrack =
      rawTrack && rawTrack.songs && rawTrack.songs.title
        ? {
            id: rawTrack.id || 'ambient-live',
            isFallback: Boolean(rawTrack.isFallback),
            tables: {
              table_name:
                rawTrack.tables?.table_name ||
                (rawTrack.isFallback ? 'Música ambiental del bar' : 'El Bar'),
            },
            songs: {
              provider_song_id: rawTrack.songs.provider_song_id || '',
              title: String(rawTrack.songs.title),
              artist: String(rawTrack.songs.artist || 'Artista'),
              thumbnail_url: rawTrack.songs.thumbnail_url || null,
              duration: Number(rawTrack.songs.duration) || 0,
            },
          }
        : null

    const business = await resolveBusinessBySlug(req.params.businessSlug)
    const businessId = business?.id || 'a1b2c3d4-0000-0000-0000-000000000001'
    if (!(await canAccessBusiness(req.user, businessId))) {
      return res.status(403).json({ success: false, message: 'No tienes permiso para controlar este negocio' })
    }
    const playerId = typeof req.body?.playerId === 'string' ? req.body.playerId.slice(0, 64) : null
    const now = Date.now()
    const prevHb = playerHeartbeatMap.get(businessId)

    // Rastrear instancias activas del Reproductor en los últimos 12s para avisar si abrieron 2 a la vez
    const activePlayers = prevHb?.activePlayers instanceof Map ? prevHb.activePlayers : new Map()
    for (const [pid, ts] of activePlayers.entries()) {
      if (now - ts > 12000) activePlayers.delete(pid)
    }
    if (playerId) {
      activePlayers.set(playerId, now)
    }
    const duplicatePlayerDetected = activePlayers.size > 1

    playerHeartbeatMap.set(businessId, {
      lastSeen: now,
      isPlaying,
      currentTrack: isPlaying ? sanitizedTrack : null,
      volume: typeof req.body?.volume === 'number' ? req.body.volume : undefined,
      activePlayers,
    })

    // Entregar y vaciar cualquier comando remoto pendiente enviado desde el celular del dueño
    const pendingCommands = pendingRemoteCommandsMap.get(businessId) || []
    if (pendingCommands.length > 0) {
      pendingRemoteCommandsMap.set(businessId, [])
    }

    return res.json({
      success: true,
      playerActive: isPlaying,
      duplicatePlayerDetected,
      commands: pendingCommands,
    })
  } catch (error) {
    console.error('[Player Heartbeat Error]', error)
    return res.status(500).json({ success: false, message: 'Error registrando heartbeat' })
  }
}

/**
 * POST /api/queue/:businessSlug/remote-command
 * Recibe un comando del Control Remoto Móvil (set_volume, toggle_play, skip, toggle_mute)
 * y lo encola para que el Reproductor Central del PC lo ejecute de forma garantizada.
 */
export async function sendRemoteCommand(req, res) {
  try {
    const { action, volume } = req.body || {}
    if (!action) {
      return res.status(400).json({ success: false, message: 'Acción requerida' })
    }

    const business = await resolveBusinessBySlug(req.params.businessSlug)
    if (!business) {
      return res.status(404).json({ success: false, message: 'Establecimiento no encontrado' })
    }
    if (!(await canAccessBusiness(req.user, business.id))) {
      return res.status(403).json({ success: false, message: 'No tienes permiso para controlar este negocio' })
    }

    const cmd = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      volume: typeof volume === 'number' ? Math.max(0, Math.min(100, Math.round(volume))) : undefined,
      sentAt: Date.now(),
    }

    const existing = pendingRemoteCommandsMap.get(business.id) || []
    // Si es un ajuste de volumen, reemplazar el último set_volume pendiente para evitar acumulación
    const filtered =
      action === 'set_volume' ? existing.filter((c) => c.action !== 'set_volume') : existing
    filtered.push(cmd)
    pendingRemoteCommandsMap.set(business.id, filtered.slice(-10))

    return res.json({ success: true, command: cmd })
  } catch (error) {
    console.error('[Remote Command Error]', error)
    return res.status(500).json({ success: false, message: 'Error enviando comando remoto' })
  }
}

/**
 * PUT /api/queue/reorder
 * Reordena las posiciones de las canciones pendientes en la fila (drag & drop desde el reproductor)
 * Body: { orderedIds: string[] }
 */
export async function reorderQueue(req, res) {
  try {
    const { orderedIds } = req.body || {}
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Se requiere una lista de IDs ordenados' })
    }

    const { data: items } = await supabaseAdmin
      .from('playlist_queue')
      .select('id, business_id')
      .in('id', orderedIds)

    const businessIds = Array.from(new Set((items || []).map((i) => i.business_id).filter(Boolean)))
    for (const bid of businessIds) {
      if (!(await canAccessBusiness(req.user, bid))) {
        return res.status(403).json({ success: false, message: 'No tienes permiso para reordenar la fila de este negocio' })
      }
    }

    await Promise.all(
      orderedIds.map((id, index) =>
        supabaseAdmin
          .from('playlist_queue')
          .update({ position: index })
          .eq('id', id)
          .eq('status', 'pending')
      )
    )

    return res.json({ success: true, message: 'Orden actualizado correctamente' })
  } catch (error) {
    console.error('[Reorder Queue Error]', error)
    return res.status(500).json({ success: false, message: 'Error al reordenar la fila' })
  }
}

/**
 * DELETE /api/queue/:itemId
 * Elimina una canción de la cola (moderación administrativa)
 */
export async function removeFromQueue(req, res) {
  try {
    const { itemId } = req.params

    const { data: targetItem } = await supabaseAdmin
      .from('playlist_queue')
      .select('business_id')
      .eq('id', itemId)
      .maybeSingle()

    if (!targetItem) {
      return res.status(404).json({ success: false, message: 'Canción no encontrada en la cola' })
    }
    if (!(await canAccessBusiness(req.user, targetItem.business_id))) {
      return res.status(403).json({ success: false, message: 'No tienes permiso para eliminar canciones de este negocio' })
    }

    const { error } = await supabaseAdmin
      .from('playlist_queue')
      .delete()
      .eq('id', itemId)

    if (error) throw error

    return res.json({ success: true, message: 'Canción eliminada de la cola' })
  } catch (error) {
    console.error('[Remove Queue Error]', error)
    return res.status(500).json({ success: false, message: error.message })
  }
}

async function markSongAsBlockedInDb(providerSongId, existingId = null) {
  try {
    if (existingId) {
      await supabaseAdmin
        .from('songs')
        .update({ stream_url: 'BLOCKED_EMBED', duration: 0 })
        .eq('id', existingId)
    } else {
      await supabaseAdmin
        .from('songs')
        .update({ stream_url: 'BLOCKED_EMBED', duration: 0 })
        .eq('provider', 'youtube')
        .eq('provider_song_id', String(providerSongId))
    }
  } catch (err) {
    console.warn('[markSongAsBlockedInDb Error]', err.message)
  }
}

/**
 * POST /api/queue/:itemId/verify
 * Pre-analiza una canción pendiente en cola mientras suena la actual;
 * si está bloqueada por derechos de autor, busca una alternativa reproducible y la reemplaza en su mismo turno.
 */
export async function verifyQueueItem(req, res) {
  try {
    const { itemId } = req.params
    const { data: item } = await supabaseAdmin
      .from('playlist_queue')
      .select('id, business_id, status, songs (*)')
      .eq('id', itemId)
      .maybeSingle()

    if (!item || item.status !== 'pending' || !item.songs) {
      return res.json({ success: true, ok: true, swapped: false })
    }
    if (!(await canAccessBusiness(req.user, item.business_id))) {
      return res.status(403).json({ success: false, message: 'Sin permiso para verificar este negocio' })
    }

    const song = item.songs
    if (song.provider !== 'youtube' || !/^[a-zA-Z0-9_-]{11}$/.test(String(song.provider_song_id || ''))) {
      return res.json({ success: true, ok: true, swapped: false })
    }

    let isBlocked = song.stream_url === 'BLOCKED_EMBED'
    if (!isBlocked) {
      const check = await ytProvider.isVideoEmbeddable(song.provider_song_id)
      if (!check.ok) {
        isBlocked = true
        await markSongAsBlockedInDb(song.provider_song_id, song.id)
      }
    }

    if (!isBlocked) {
      return res.json({ success: true, ok: true, swapped: false })
    }

    const alt = await ytProvider.findPlayableAlternative(song)
    if (!alt) {
      await supabaseAdmin.from('playlist_queue').update({ status: 'skipped' }).eq('id', item.id)
      return res.json({ success: true, ok: false, swapped: false, skipped: true })
    }

    const { data: existingAlt } = await supabaseAdmin
      .from('songs')
      .select('*')
      .eq('provider', alt.provider || 'youtube')
      .eq('provider_song_id', String(alt.provider_song_id))
      .maybeSingle()

    let altRow = existingAlt
    if (!altRow) {
      const { data: insertedAlt } = await supabaseAdmin
        .from('songs')
        .upsert(
          {
            provider: alt.provider || 'youtube',
            provider_song_id: String(alt.provider_song_id),
            title: alt.title,
            artist: alt.artist,
            album: alt.album || null,
            thumbnail_url: alt.thumbnail_url,
            duration: alt.duration || 0,
            stream_url: alt.stream_url,
          },
          { onConflict: 'provider,provider_song_id', ignoreDuplicates: true }
        )
        .select('*')
        .maybeSingle()
      altRow = insertedAlt
    }

    if (!altRow) {
      const { data: refetched } = await supabaseAdmin
        .from('songs')
        .select('*')
        .eq('provider', alt.provider || 'youtube')
        .eq('provider_song_id', String(alt.provider_song_id))
        .single()
      altRow = refetched
    }

    await supabaseAdmin
      .from('playlist_queue')
      .update({ song_id: altRow.id })
      .eq('id', item.id)
      .eq('status', 'pending')

    console.log(`[PreVerify Swap] ${song.title} (${song.provider_song_id}) -> ${altRow.title} (${altRow.provider_song_id})`)
    return res.json({ success: true, ok: true, swapped: true, newSong: altRow })
  } catch (error) {
    console.error('[Verify Queue Item Error]', error)
    return res.json({ success: true, ok: true, swapped: false })
  }
}
