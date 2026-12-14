import React from 'react'
import { Plus, Check, Music, Play } from 'lucide-react'

export function formatViews(views) {
  if (!views || isNaN(views) || views <= 0) return ''
  if (views >= 1_000_000) return `${(views / 1_000_000).toFixed(1).replace(/\.0$/, '')}M vistas`
  if (views >= 1_000) return `${Math.round(views / 1_000)}K vistas`
  return `${views} vistas`
}

/**
 * Formatea duración en segundos a MM:SS
 */
export function formatDuration(seconds) {
  if (!seconds || isNaN(seconds)) return '0:00'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs < 10 ? '0' : ''}${secs}`
}

/**
 * Extrae hasta 2 etiquetas cortas según palabras clave del título
 */
export function getSongBadges(title = '') {
  const badges = []
  if (/video\s*oficial|official\s*(music\s*)?video|\bmv\b/i.test(title)) {
    badges.push('Oficial')
  }
  if (/en\s*vivo|\blive\b|concierto/i.test(title)) {
    badges.push('En Vivo')
  }
  if (/letra|\blyrics?\b/i.test(title)) {
    badges.push('Letra')
  }
  if (/\bremix\b/i.test(title)) {
    badges.push('Remix')
  }
  if (/official\s*audio|\(audio\)/i.test(title)) {
    badges.push('Audio')
  }
  return badges.slice(0, 2)
}

/**
 * SongCard - Tarjeta responsiva con miniatura 16:9 tipo YouTube, badges y vista previa opcional
 */
export default function SongCard({ song, onAdd, onPreview, isAdding = false, isAdded = false }) {
  const { title, artist, thumbnail_url, duration, views } = song
  const badges = getSongBadges(title)
  const viewsText = formatViews(views)

  const thumbnailContent = (
    <>
      {thumbnail_url ? (
        <img
          src={thumbnail_url}
          alt={title}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
          loading="lazy"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-gray-600 bg-dark-100">
          <Music className="w-6 h-6 text-beer-500/50" />
        </div>
      )}

      {onPreview && (
        <span className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/35 transition-colors">
          <span className="w-8 h-8 rounded-full bg-black/55 group-hover:bg-beer-500/90 text-white group-hover:text-dark-200 flex items-center justify-center backdrop-blur-[2px] transition-all shadow">
            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
          </span>
        </span>
      )}

      {duration > 0 && (
        <span className="absolute bottom-1 right-1 bg-black/85 px-1.5 py-0.5 rounded text-[10px] font-bold font-mono text-white leading-none">
          {formatDuration(duration)}
        </span>
      )}
    </>
  )

  return (
    <div className="flex items-stretch p-2.5 sm:p-3 gap-3 bg-dark-50/95 border border-white/10 hover:border-beer-500/45 rounded-2xl group transition-all duration-150 active:bg-dark-100 w-full max-w-full overflow-hidden">
      {/* Miniatura 16:9 */}
      {onPreview ? (
        <button
          type="button"
          onClick={() => onPreview(song)}
          title="Ver vista previa del video"
          className="relative w-28 h-16 sm:w-36 sm:h-20 flex-shrink-0 rounded-xl overflow-hidden bg-dark-100 border border-white/10 shadow-sm self-center focus:outline-none focus:ring-2 focus:ring-beer-400"
        >
          {thumbnailContent}
        </button>
      ) : (
        <div className="relative w-28 h-16 sm:w-36 sm:h-20 flex-shrink-0 rounded-xl overflow-hidden bg-dark-100 border border-white/10 shadow-sm self-center">
          {thumbnailContent}
        </div>
      )}

      {/* Columna derecha: título completo (2 líneas), artista, badges y botón */}
      <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
        <div className="min-w-0">
          <h4 className="font-bold text-xs sm:text-sm text-white line-clamp-2 break-words leading-snug group-hover:text-beer-400 transition-colors">
            {title}
          </h4>
          <p className="text-[11px] sm:text-xs text-gray-400 truncate mt-0.5 font-medium">
            {artist}
            {viewsText ? <span className="text-gray-500"> • {viewsText}</span> : null}
          </p>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 flex-wrap min-w-0">
            {badges.map((badge) => (
              <span
                key={badge}
                className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-beer-500/15 text-beer-400 border border-beer-500/25 leading-none"
              >
                {badge}
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onAdd(song)}
            disabled={isAdding || isAdded}
            className={`w-[72px] sm:w-[88px] flex-shrink-0 flex items-center justify-center h-8 sm:h-9 px-2.5 rounded-xl text-xs font-bold transition-all duration-150 active:scale-95 touch-manipulation ${
              isAdded
                ? 'bg-green-500/20 text-green-400 border border-green-500/30'
                : isAdding
                ? 'bg-beer-500/20 text-beer-400 border border-beer-500/30 animate-pulse'
                : 'bg-beer-gradient text-dark-200 hover:brightness-110 active:brightness-95 shadow-sm shadow-beer/20'
            }`}
            title={isAdded ? 'Agregada a la playlist' : 'Pedir esta canción'}
          >
            {isAdded ? (
              <span className="flex items-center gap-1 font-semibold">
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                <span className="text-[11px] sm:text-xs">Lista</span>
              </span>
            ) : isAdding ? (
              <span className="text-[11px]">...</span>
            ) : (
              <span className="flex items-center gap-1">
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Pedir</span>
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}
