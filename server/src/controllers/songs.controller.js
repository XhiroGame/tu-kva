import YouTubeProvider from '../services/music/YouTubeProvider.js'
import supabaseAdmin from '../config/supabase.js'

const musicProvider = new YouTubeProvider()

// Caché ultra-rápido en memoria RAM del servidor (evita scraping repetido)
const searchMemoryCache = new Map()
const CACHE_TTL_MS = 1000 * 60 * 60 * 2 // 2 horas de duración
const MAX_CACHE_ENTRIES = 400

// Lista negra en memoria + persistida en Supabase (stream_url = 'BLOCKED_EMBED')
const blockedVideoIds = new Set()
let blockedLoadedAt = 0

async function ensureBlockedListLoaded() {
  // Refrescar lista negra global desde Supabase cada 2 minutos
  if (Date.now() - blockedLoadedAt < 2 * 60 * 1000 && blockedLoadedAt > 0) return
  try {
    const { data } = await supabaseAdmin
      .from('songs')
      .select('provider_song_id')
      .eq('stream_url', 'BLOCKED_EMBED')
      .limit(1000)

    if (Array.isArray(data)) {
      for (const row of data) {
        if (row.provider_song_id) blockedVideoIds.add(String(row.provider_song_id))
      }
    }
    blockedLoadedAt = Date.now()
  } catch (err) {
    console.warn('[Blocked List Sync]', err.message)
  }
}

function isSongBlocked(song) {
  if (!song) return true
  const id = String(song.provider_song_id || '')
  return !id || blockedVideoIds.has(id) || song.stream_url === 'BLOCKED_EMBED'
}

/**
 * POST /api/songs/report-blocked
 * Marca un video de YouTube como bloqueado por derechos (error 101/150/100)
 * para que nunca vuelva a aparecer en el buscador ni en el ambiente automático.
 */
export async function reportBlockedSong(req, res) {
  try {
    const { provider_song_id, errorCode } = req.body || {}
    const idStr = String(provider_song_id || '').trim()
    // Solo aceptar IDs reales de YouTube (11 caracteres alfanuméricos/-/_) para no contaminar la lista con IDs offline
    if (!idStr || !/^[a-zA-Z0-9_-]{11}$/.test(idStr)) {
      return res.status(400).json({ success: false, message: 'provider_song_id de YouTube inválido' })
    }

    blockedVideoIds.add(idStr)

    // Purgar de la caché en memoria inmediatamente
    for (const [key, entry] of searchMemoryCache.entries()) {
      const filtered = (entry.data || []).filter((s) => String(s.provider_song_id) !== idStr)
      searchMemoryCache.set(key, { ...entry, data: filtered })
    }

    // Persistir en Supabase sin sobrescribir title/artist si la canción ya existe en el historial
    const { data: existingSong } = await supabaseAdmin
      .from('songs')
      .select('id')
      .eq('provider', 'youtube')
      .eq('provider_song_id', idStr)
      .maybeSingle()

    if (existingSong?.id) {
      await supabaseAdmin
        .from('songs')
        .update({ stream_url: 'BLOCKED_EMBED', duration: 0 })
        .eq('id', existingSong.id)
    } else {
      await supabaseAdmin
        .from('songs')
        .insert({
          provider: 'youtube',
          provider_song_id: idStr,
          title: 'Video restringido por derechos',
          artist: 'Bloqueado',
          duration: 0,
          stream_url: 'BLOCKED_EMBED',
        })
    }

    console.log(`[Blocked Song] Video ${idStr} añadido a lista negra (código ${errorCode || 'N/A'})`)
    return res.json({ success: true, blockedId: idStr })
  } catch (error) {
    console.error('[Report Blocked Song Error]', error)
    return res.status(500).json({ success: false, message: 'Error registrando video bloqueado' })
  }
}

function getFromMemoryCache(key) {
  const cached = searchMemoryCache.get(key)
  if (!cached) return null
  if (Date.now() > cached.expiresAt) {
    searchMemoryCache.delete(key)
    return null
  }
  return cached.data
}

function setToMemoryCache(key, data) {
  if (searchMemoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchMemoryCache.keys().next().value
    searchMemoryCache.delete(oldestKey)
  }
  searchMemoryCache.set(key, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS,
  })
}

/**
 * GET /api/songs/search
 * Busca canciones por término (query) con caché en memoria ultra-rápido y caché en base de datos
 */
export async function searchSongs(req, res) {
  try {
    const query = (req.query.q || '').trim()
    const limit = Math.min(parseInt(req.query.limit, 10) || 30, 45)
    const offset = parseInt(req.query.offset, 10) || 0

    // Si la búsqueda está vacía, retornar catálogo inicial sugerido
    const normalizedKey = query.toLowerCase() || '__default_populares__'

    // 1. Revisar caché en memoria primero (Respuesta instantánea en < 5ms sin esperar BD)
    const memoryCached = getFromMemoryCache(normalizedKey)
    if (memoryCached && memoryCached.length > 0) {
      if (blockedLoadedAt === 0) await ensureBlockedListLoaded()
      else ensureBlockedListLoaded()
      // Filtrar estrictamente menos de 10 minutos (600s) y excluir lista negra
      const validCached = memoryCached.filter(
        (s) => !isSongBlocked(s) && s.duration && s.duration < 600 && s.duration > 30
      )
      if (validCached.length > 0) {
        return res.json({
          success: true,
          query,
          cached: true,
          count: validCached.length,
          data: validCached.slice(0, limit),
        })
      }
    }

    await ensureBlockedListLoaded()

    let results = []

    // Helper para limpiar caracteres especiales que rompen filtros PostgREST .or()
    const sanitizePostgrest = (str) =>
      String(str || '')
        .replace(/[,()'"%*\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    // Helper con timeout para evitar que yt-search cuelgue > 10s en Render
    const searchYouTubeWithTimeout = (q, opts, timeoutMs = 9000) =>
      Promise.race([
        musicProvider.search(q, opts),
        new Promise((resolve) => setTimeout(() => resolve([]), timeoutMs)),
      ]).catch((err) => {
        console.warn('[YouTube Search Fallback]', err.message)
        return []
      })

    // 2. Si no hay query, buscar éxitos populares de ambiente
    if (!query) {
      // Intentar primero desde canciones populares ya guardadas en Supabase
      const { data: popularDbSongs } = await supabaseAdmin
        .from('songs')
        .select('*')
        .eq('provider', 'youtube')
        .neq('stream_url', 'BLOCKED_EMBED')
        .lt('duration', 600)
        .gt('duration', 30)
        .order('created_at', { ascending: false })
        .limit(limit)

      if (popularDbSongs && popularDbSongs.length >= 5) {
        results = popularDbSongs
      } else {
        const ytPop = await searchYouTubeWithTimeout('exitos populares musica bar canciones', { limit })
        const merged = [...(popularDbSongs || []), ...ytPop]
        const seen = new Set()
        results = merged.filter((s) => {
          const id = String(s.provider_song_id || '')
          if (!id || seen.has(id)) return false
          seen.add(id)
          return true
        })
      }
    } else {
      const queryLower = query.toLowerCase()
      const wantsLyrics = /\bletra\b|\blyrics?\b/.test(queryLower)
      const wantsKaraoke = /\bkaraoke\b/.test(queryLower)

      // Ajuste suave sobre el orden REAL de relevancia de YouTube:
      // Nunca destruir el ranking de YouTube; solo dar ligera prioridad a Topic/Audio
      // y relegar levemente videos fan de Letra/Karaoke cuando no fueron pedidos.
      const getRelevanceRank = (song, ytIndex) => {
        const title = (song.title || '').toLowerCase()
        const artist = (song.artist || '').toLowerCase()
        const text = `${title} ${artist}`
        let adjustment = 0
        if (/\btopic\b/.test(artist) || /\bcover audio\b|\bvisualizer\b/.test(title)) adjustment = -1.5
        else if (/\baudio\b|\ben vivo\b|\blive\b|\bac[uú]stic/.test(text)) adjustment = -0.5
        else if (!wantsKaraoke && /\bkaraoke\b/.test(title)) adjustment = 12
        else if (!wantsLyrics && /\bletra\b|\blyrics?\b|lyric\s*video/.test(title)) adjustment = 4
        return ytIndex + adjustment
      }

      // 3. Consultar YouTube primero para replicar la relevancia exacta de YouTube
      // (searchMemoryCache ya protege búsquedas repetidas por 2 horas).
      const ytResults = await searchYouTubeWithTimeout(query, { limit: Math.max(limit, 30), offset }, 6500)
      const rankedYt = ytResults
        .map((song, idx) => ({ song, rank: getRelevanceRank(song, idx) }))
        .sort((a, b) => a.rank - b.rank)
        .map((entry) => entry.song)

      // 4. Respaldo en Supabase si YouTube devolvió pocos resultados o falló
      let dbMatches = []
      if (rankedYt.length < 8) {
        const tokens = sanitizePostgrest(query)
          .split(/\s+/)
          .filter((t) => t.length >= 2)
          .slice(0, 4)
        if (tokens.length > 0) {
          let dbQuery = supabaseAdmin
            .from('songs')
            .select('*')
            .neq('provider', 'cj_branding')
            .neq('stream_url', 'BLOCKED_EMBED')
            .lt('duration', 600)
            .gt('duration', 30)
          for (const tok of tokens) {
            dbQuery = dbQuery.or(`title.ilike.%${tok}%,artist.ilike.%${tok}%`)
          }
          const { data: matchedRows } = await dbQuery.limit(Math.max(limit, 25))
          dbMatches = matchedRows || []
        }
      }

      const seen = new Set()
      results = [...rankedYt, ...dbMatches].filter((s) => {
        const id = String(s.provider_song_id || '')
        if (!id || seen.has(id)) return false
        seen.add(id)
        return true
      })
    }

    // Filtrar estrictamente: solo canciones no bloqueadas con duración válida y MENORES a 10 minutos (600s)
    const strictFilteredResults = results.filter((song) => {
      if (isSongBlocked(song)) return false
      const d = song.duration || 0
      return d > 30 && d < 600
    })

    // 5. Guardar en caché en memoria para que las próximas consultas sean instantáneas
    if (strictFilteredResults.length > 0) {
      setToMemoryCache(normalizedKey, strictFilteredResults)

      // 6. Cachear de forma asíncrona en Supabase (tabla songs) SIN sobrescribir nunca videos ya bloqueados
      const songsToUpsert = strictFilteredResults
        .filter((song) => !isSongBlocked(song))
        .map((song) => ({
          provider: song.provider,
          provider_song_id: String(song.provider_song_id),
          title: song.title,
          artist: song.artist,
          album: song.album || null,
          thumbnail_url: song.thumbnail_url,
          duration: song.duration || 0,
          stream_url: song.stream_url,
        }))

      if (songsToUpsert.length > 0) {
        supabaseAdmin
          .from('songs')
          .upsert(songsToUpsert, { onConflict: 'provider,provider_song_id', ignoreDuplicates: true })
          .then(({ error }) => {
            if (error) console.warn('[Songs Cache Error]', error.message)
          })
      }
    }

    return res.json({
      success: true,
      query,
      count: strictFilteredResults.length,
      data: strictFilteredResults.slice(0, limit),
    })
  } catch (error) {
    console.error('[Search Songs Error]', error)
    return res.status(500).json({
      success: false,
      message: error.message || 'Error al buscar canciones',
    })
  }
}

/**
 * GET /api/songs/smart-fallback/:businessSlug
 * Obtiene las canciones más sonadas en el bar (o éxitos populares de respaldo)
 * para reproducir aleatoriamente cuando la cola queda vacía.
 */
export async function getSmartFallbackSongs(req, res) {
  try {
    await ensureBlockedListLoaded()

    const { businessSlug } = req.params
    const excludeParam = req.query.exclude || ''
    const excludeIds = new Set(
      excludeParam
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    )

    // 1. Obtener el business_id por su slug exacto (con soporte retrocompatible para tu-kva)
    const safeSlug = String(businessSlug || 'tu-kva').replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() || 'tu-kva'
    let { data: business } = await supabaseAdmin
      .from('businesses')
      .select('id, name, slug')
      .eq('slug', safeSlug)
      .maybeSingle()

    if (!business && safeSlug === 'tu-kva') {
      const { data: defaultBiz } = await supabaseAdmin
        .from('businesses')
        .select('id, name, slug')
        .eq('id', 'a1b2c3d4-0000-0000-0000-000000000001')
        .maybeSingle()
      business = defaultBiz || { id: 'a1b2c3d4-0000-0000-0000-000000000001', name: 'Tu K-VA', slug: 'tu-kva' }
    }

    if (!business) {
      business = { id: 'a1b2c3d4-0000-0000-0000-000000000001', name: 'Tu K-VA', slug: 'tu-kva' }
    }

    // 2. Consultar el historial de canciones reproducidas/pedidas en el bar para calcular las MÁS SONADAS
    const { data: queueHistory } = await supabaseAdmin
      .from('playlist_queue')
      .select(`
        song_id,
        status,
        songs (
          id,
          provider,
          provider_song_id,
          title,
          artist,
          album,
          thumbnail_url,
          duration,
          stream_url
        )
      `)
      .eq('business_id', business.id)
      .in('status', ['played', 'playing', 'pending'])
      .order('requested_at', { ascending: false })
      .limit(300)

    // Contabilizar cuántas veces ha sonado/sido pedida cada canción
    const songCountsMap = new Map()
    if (queueHistory && queueHistory.length > 0) {
      for (const item of queueHistory) {
        const s = item.songs
        if (!s || !s.provider_song_id || isSongBlocked(s)) continue
        // Ignorar sesiones de más de 10 minutos
        if (s.duration && s.duration > 600) continue

        const key = String(s.provider_song_id)
        if (!songCountsMap.has(key)) {
          songCountsMap.set(key, {
            ...s,
            play_count: 1,
          })
        } else {
          songCountsMap.get(key).play_count += 1
        }
      }
    }

    // Ordenar de mayor a menor número de reproducciones (Las más sonadas)
    let mostPlayedSongs = Array.from(songCountsMap.values()).sort(
      (a, b) => b.play_count - a.play_count
    )

    // Filtrar las canciones recientemente reproducidas para no repetir la misma seguida
    const filteredMostPlayed = mostPlayedSongs.filter(
      (s) => !excludeIds.has(String(s.provider_song_id))
    )

    const parsedLimit = parseInt(req.query.limit, 10)
    const resultLimit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 50)
      : 25

    const isStrictTopRequest = excludeIds.size === 0 && Number.isFinite(parsedLimit)

    // Helper Fisher-Yates para mezclar con variedad real
    const shuffleArray = (arr) => {
      const copy = [...arr]
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[copy[i], copy[j]] = [copy[j], copy[i]]
      }
      return copy
    }

    // Si es la petición explícita del Top (ej. Top 20 Offline sin exclusiones), mantener orden estricto por play_count
    if (isStrictTopRequest && filteredMostPlayed.length >= 3) {
      return res.json({
        success: true,
        source: 'most_played_bar',
        detectedStyle: 'Las más sonadas del bar',
        data: filteredMostPlayed.slice(0, resultLimit),
      })
    }

    // Para modo ambiente: 70% historial variado del propio bar (hasta 140 temas)
    // + 30% variedad de otros bares (p. ej. La Skina D' Pocho) para evitar repetición.
    if (filteredMostPlayed.length >= 3) {
      const topFavorites = shuffleArray(filteredMostPlayed.slice(0, 25)).slice(0, 8)
      const restHistory = shuffleArray(filteredMostPlayed.slice(25, 140))
      const seenPool = new Set()
      const ownPool = []
      for (const s of [...topFavorites, ...restHistory, ...shuffleArray(filteredMostPlayed)]) {
        const k = String(s.provider_song_id)
        if (seenPool.has(k)) continue
        seenPool.add(k)
        ownPool.push(s)
        if (ownPool.length >= resultLimit) break
      }

      // Buscar ~30% de variedad desde el historial de otros bares (priorizando La Skina D' Pocho)
      let crossPool = []
      try {
        const { data: crossRows } = await supabaseAdmin
          .from('playlist_queue')
          .select('songs ( id, provider, provider_song_id, title, artist, album, thumbnail_url, duration, stream_url )')
          .neq('business_id', business.id)
          .in('status', ['played', 'playing'])
          .order('requested_at', { ascending: false })
          .limit(180)

        const crossUnique = []
        const seenCross = new Set([...seenPool, ...excludeIds])
        for (const row of crossRows || []) {
          const s = row.songs
          if (!s || !s.provider_song_id || isSongBlocked(s)) continue
          if (s.duration && s.duration > 600) continue
          const k = String(s.provider_song_id)
          if (seenCross.has(k)) continue
          seenCross.add(k)
          crossUnique.push(s)
        }
        crossPool = shuffleArray(crossUnique).slice(0, Math.ceil(resultLimit * 0.35))
      } catch {}

      // Intercalar ~70% propio bar + ~30% variedad cross-bar
      const blended = []
      let oi = 0
      let ci = 0
      while (blended.length < resultLimit && (oi < ownPool.length || ci < crossPool.length)) {
        if (oi < ownPool.length) blended.push(ownPool[oi++])
        if (blended.length < resultLimit && oi < ownPool.length) blended.push(ownPool[oi++])
        if (blended.length < resultLimit && ci < crossPool.length) blended.push(crossPool[ci++])
      }

      return res.json({
        success: true,
        source: crossPool.length > 0 ? 'most_played_bar_blended' : 'most_played_bar',
        detectedStyle: 'Ambiente variado del bar',
        data: blended,
      })
    }

    // 3. Complementar o usar el catálogo global verificado guardado en Supabase (tabla songs)
    const { data: cachedSongs } = await supabaseAdmin
      .from('songs')
      .select('*')
      .eq('provider', 'youtube')
      .neq('stream_url', 'BLOCKED_EMBED')
      .lte('duration', 600)
      .gt('duration', 60)
      .order('created_at', { ascending: false })
      .limit(50)

    const seenFallback = new Set(filteredMostPlayed.map((s) => String(s.provider_song_id)))
    const validCachedSongs = (cachedSongs || []).filter(
      (s) =>
        s.provider_song_id &&
        !isSongBlocked(s) &&
        !excludeIds.has(String(s.provider_song_id)) &&
        !seenFallback.has(String(s.provider_song_id))
    )

    const combinedPool = [...filteredMostPlayed, ...validCachedSongs]
    if (combinedPool.length >= 3) {
      return res.json({
        success: true,
        source: filteredMostPlayed.length > 0 ? 'most_played_plus_catalog' : 'cached_popular',
        detectedStyle: 'Favoritas del catálogo del bar',
        data: combinedPool.slice(0, resultLimit),
      })
    }

    // 4. Fallback final: buscar éxitos populares en YouTube (canciones individuales, no mixes largos)
    let genreSeed = 'exitos mas sonados rock pop latino'
    if (mostPlayedSongs.length > 0 && mostPlayedSongs[0].artist) {
      genreSeed = `${mostPlayedSongs[0].artist} grandes exitos canciones`
    }

    const ytResults = await musicProvider.search(genreSeed, { limit: 20 })
    const unblockedYt = (ytResults || []).filter((s) => !isSongBlocked(s))
    const filteredYt = unblockedYt.filter(
      (s) =>
        !excludeIds.has(String(s.provider_song_id)) &&
        (!s.duration || (s.duration > 60 && s.duration <= 600))
    )

    const finalPool =
      filteredYt.length > 0
        ? filteredYt
        : mostPlayedSongs.length > 0
          ? mostPlayedSongs
          : unblockedYt

    return res.json({
      success: true,
      source: 'youtube_top_hits',
      detectedStyle: 'Éxitos más sonados',
      data: finalPool,
    })
  } catch (error) {
    console.error('[Smart Fallback Error]', error)
    return res.status(500).json({ success: false, message: error.message })
  }
}

const suggestionsCache = new Map()
const SUGGESTIONS_TTL_MS = 1000 * 60 * 30 // 30 minutos

/**
 * GET /api/songs/suggestions?q=texto
 * Autocompletado en tiempo real de YouTube (Google Suggest yt)
 */
export async function getSearchSuggestions(req, res) {
  try {
    const q = (req.query.q || '').trim()
    if (q.length < 2) {
      return res.json({ success: true, data: [] })
    }

    const key = q.toLowerCase()
    const cached = suggestionsCache.get(key)
    if (cached && Date.now() - cached.ts < SUGGESTIONS_TTL_MS) {
      return res.json({ success: true, data: cached.items })
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 1800)
    let items = []
    try {
      const url = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=es&gl=CO&q=${encodeURIComponent(q)}`
      const r = await fetch(url, { signal: controller.signal })
      if (r.ok) {
        const payload = await r.json()
        items = Array.isArray(payload?.[1])
          ? payload[1].filter((s) => typeof s === 'string').slice(0, 8)
          : []
      }
    } finally {
      clearTimeout(timer)
    }

    // Si Google Suggest devuelve vacío (p. ej. símbolos como "+57"), buscar en títulos reales de Supabase (sin teléfonos)
    if (items.length === 0) {
      const safeQ = q.replace(/[%_\\]/g, '').trim()
      if (safeQ.length >= 2) {
        const { data: dbTitles } = await supabaseAdmin
          .from('songs')
          .select('title')
          .ilike('title', `%${safeQ}%`)
          .neq('stream_url', 'BLOCKED_EMBED')
          .limit(15)
        const cleanDb = (dbTitles || [])
          .map((row) => row.title)
          .filter((t) => t && !/\+\d{2,3}[\s-]?\d{5,}/.test(t))
        const seen = new Set()
        for (const t of cleanDb) {
          if (!seen.has(t.toLowerCase())) {
            seen.add(t.toLowerCase())
            items.push(t)
          }
          if (items.length >= 8) break
        }
      }
    }

    if (items.length > 0) {
      if (suggestionsCache.size >= 500) {
        const oldestKey = suggestionsCache.keys().next().value
        suggestionsCache.delete(oldestKey)
      }
      suggestionsCache.set(key, { items, ts: Date.now() })
    }
    return res.json({ success: true, data: items })
  } catch {
    return res.json({ success: true, data: [] })
  }
}
