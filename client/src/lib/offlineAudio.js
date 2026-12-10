/**
 * Almacenamiento local en IndexedDB para el Modo Respaldo Offline (Sin Internet)
 * Guarda canciones (MP3/M4A/WAV/OGG) y videos (MP4/WEBM/MOV) localmente en el navegador
 * del computador del bar por cada businessSlug, sin consumir espacio en el servidor ni en Supabase.
 */

const DB_NAME = 'cj_systems_offline_music'
const DB_VERSION = 1
const STORE_NAME = 'tracks'

const VIDEO_EXT_REGEX = /\.(mp4|webm|mov|m4v)$/i
const MEDIA_EXT_REGEX = /\.(mp3|m4a|wav|ogg|aac|flac|opus|mp4|webm|mov|m4v)$/i

export function isOfflineVideoTrack(record) {
  if (!record) return false
  return (
    record.mediaType === 'video' ||
    String(record.mimeType || '').startsWith('video/') ||
    VIDEO_EXT_REGEX.test(record.fileName || '')
  )
}

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible en este navegador'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = (event) => {
      const db = event.target.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' })
        store.createIndex('businessSlug', 'businessSlug', { unique: false })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function parseTrackFilename(filename) {
  const withoutExt = String(filename || 'Canción Offline')
    .replace(/\.[^/.]+$/, '')
    .replace(/_/g, ' ')
    .trim()

  const parts = withoutExt.split(/\s+-\s+/)
  if (parts.length >= 2) {
    return {
      artist: parts[0].trim(),
      title: parts.slice(1).join(' - ').trim(),
    }
  }
  return {
    artist: 'Respaldo Local del Bar',
    title: withoutExt,
  }
}

export async function getOfflineTracks(businessSlug) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly')
    const store = tx.objectStore(STORE_NAME)
    const index = store.index('businessSlug')
    const req = index.getAll(businessSlug)
    req.onsuccess = () => {
      const rows = (req.result || []).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0))
      resolve(rows)
    }
    req.onerror = () => reject(req.error)
  })
}

export async function addOfflineTracks(businessSlug, fileList) {
  const files = Array.from(fileList || []).filter(
    (f) => f.type.startsWith('audio/') || f.type.startsWith('video/') || MEDIA_EXT_REGEX.test(f.name)
  )
  if (files.length === 0) return []

  const db = await openDb()
  const added = []

  for (const file of files) {
    const { title, artist } = parseTrackFilename(file.name)
    const isVideo = file.type.startsWith('video/') || VIDEO_EXT_REGEX.test(file.name)
    const inferredMime = file.type || (isVideo ? 'video/mp4' : 'audio/mpeg')
    const record = {
      id: `${businessSlug}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      businessSlug,
      fileName: file.name,
      title,
      artist,
      mediaType: isVideo ? 'video' : 'audio',
      mimeType: inferredMime,
      size: file.size,
      data: file,
      addedAt: Date.now(),
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      const req = store.put(record)
      req.onsuccess = () => resolve()
      req.onerror = () => reject(req.error)
    })
    added.push(record)
  }

  return added
}

export async function removeOfflineTrack(trackId) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    const req = store.delete(trackId)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

export async function clearOfflineTracks(businessSlug) {
  const existing = await getOfflineTracks(businessSlug)
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    const store = tx.objectStore(STORE_NAME)
    for (const item of existing) {
      store.delete(item.id)
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export function createOfflineTrackUrl(record) {
  if (!record?.data) return null
  const blob =
    record.data instanceof Blob
      ? record.data
      : new Blob([record.data], { type: record.mimeType || 'audio/mpeg' })
  return URL.createObjectURL(blob)
}
