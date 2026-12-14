import React, { useEffect, useRef, useState } from 'react'
import { Search, X, Loader2, ArrowUpLeft } from 'lucide-react'
import { getSearchSuggestions } from '@/lib/api'

/**
 * SearchBar - Barra de búsqueda estilo YouTube con autocompletado en vivo,
 * sin doble X y con chips rápidos de género/filtro.
 */
export default function SearchBar({
  value,
  onChange,
  onClear,
  onSearch,
  isLoading = false,
  placeholder = 'Buscar canción, artista o género...',
  chips = [],
  onSelectChip,
  enableSuggestions = true,
}) {
  const inputRef = useRef(null)
  const containerRef = useRef(null)
  const [suggestions, setSuggestions] = useState([])
  const [isFocused, setIsFocused] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const skipNextSuggestRef = useRef(false)

  // Cerrar dropdown al hacer click/tap fuera del componente
  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsFocused(false)
        setActiveIndex(-1)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    document.addEventListener('touchstart', handleOutside, { passive: true })
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      document.removeEventListener('touchstart', handleOutside)
    }
  }, [])

  // Fetch de sugerencias de YouTube con debounce corto
  useEffect(() => {
    if (!enableSuggestions || !isFocused) return
    const q = (value || '').trim()
    if (q.length < 2) {
      setSuggestions([])
      setActiveIndex(-1)
      return
    }
    if (skipNextSuggestRef.current) {
      skipNextSuggestRef.current = false
      return
    }

    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await getSearchSuggestions(q, { signal: controller.signal })
        if (!controller.signal.aborted && Array.isArray(res?.data)) {
          setSuggestions(res.data)
          setActiveIndex(-1)
        }
      } catch {
        // Silenciar abortos / timeouts
      }
    }, 160)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [value, isFocused, enableSuggestions])

  const handleClear = () => {
    setSuggestions([])
    setActiveIndex(-1)
    if (onClear) onClear()
    inputRef.current?.focus()
  }

  const pickSuggestion = (text) => {
    skipNextSuggestRef.current = true
    setSuggestions([])
    setActiveIndex(-1)
    setIsFocused(false)
    onChange(text)
    inputRef.current?.blur()
    if (onSearch) onSearch(text)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown' && suggestions.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % suggestions.length)
      return
    }
    if (e.key === 'ArrowUp' && suggestions.length > 0) {
      e.preventDefault()
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1))
      return
    }
    if (e.key === 'Escape') {
      setIsFocused(false)
      setActiveIndex(-1)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const chosen = activeIndex >= 0 && suggestions[activeIndex] ? suggestions[activeIndex] : value
      skipNextSuggestRef.current = true
      setSuggestions([])
      setIsFocused(false)
      setActiveIndex(-1)
      if (chosen !== value) onChange(chosen)
      inputRef.current?.blur()
      if (onSearch) onSearch(chosen)
    }
  }

  const showDropdown = enableSuggestions && isFocused && suggestions.length > 0 && (value || '').trim().length >= 2

  return (
    <div ref={containerRef} className="w-full max-w-full space-y-2.5 relative">
      {/* Campo de búsqueda principal */}
      <div className="relative w-full">
        {/* Icono de búsqueda izquierdo */}
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-beer-400">
          <Search className="w-5 h-5 text-beer-400" />
        </div>

        {/* Input tipo text para evitar la doble 'X' nativa de WebKit */}
        <input
          ref={inputRef}
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={value}
          onFocus={() => setIsFocused(true)}
          onChange={(e) => {
            setIsFocused(true)
            onChange(e.target.value)
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full min-w-0 pl-11 pr-11 py-3 sm:py-3.5 bg-dark-100 border-2 border-beer-500/45 focus:border-beer-400 rounded-2xl text-white placeholder-gray-400 text-base focus:outline-none focus:ring-2 focus:ring-beer-500/25 transition-all shadow-lg shadow-beer/10"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck="false"
        />

        {/* Icono derecho: Indicador de carga giratorio (Spinner) o botón único de limpiar */}
        <div className="absolute inset-y-0 right-0 pr-2.5 flex items-center">
          {isLoading ? (
            <div className="p-1 flex items-center justify-center text-beer-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : value ? (
            <button
              type="button"
              onClick={handleClear}
              className="p-1.5 rounded-full text-gray-400 hover:text-white active:bg-white/10 transition-colors touch-manipulation"
              title="Borrar búsqueda"
              aria-label="Borrar texto"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>

        {/* Dropdown de sugerencias estilo YouTube (fondo 100% opaco) */}
        {showDropdown && (
          <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-[#141418] border border-white/15 rounded-2xl shadow-[0_16px_40px_rgba(0,0,0,0.9)] overflow-hidden divide-y divide-white/10">
            {suggestions.map((item, idx) => (
              <div
                key={item}
                className={`flex items-center justify-between gap-2 px-3.5 py-2.5 cursor-pointer transition-colors ${
                  idx === activeIndex ? 'bg-beer-500/20 text-white' : 'hover:bg-white/5 text-gray-200'
                }`}
                onMouseDown={(e) => {
                  e.preventDefault()
                  pickSuggestion(item)
                }}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <Search className="w-4 h-4 text-gray-400 shrink-0" />
                  <span className="text-sm truncate">{item}</span>
                </div>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    onChange(item)
                    inputRef.current?.focus()
                  }}
                  className="p-1 rounded-lg text-gray-400 hover:text-white hover:bg-white/10 shrink-0"
                  title="Completar texto"
                  aria-label="Completar texto"
                >
                  <ArrowUpLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Chips Rápidos de Géneros / Filtros (Scroll horizontal sin desbordes de página) */}
      {chips.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none w-full max-w-full touch-pan-x -mx-1 px-1">
          {chips.map((chip) => {
            const isSelected = value.toLowerCase() === chip.query.toLowerCase()
            return (
              <button
                key={chip.label}
                type="button"
                onClick={() => onSelectChip && onSelectChip(chip.query)}
                className={`whitespace-nowrap px-3 py-1.5 rounded-xl text-xs font-semibold transition-all duration-150 flex-shrink-0 touch-manipulation ${
                  isSelected
                    ? 'bg-beer-500 text-dark-200 shadow-sm shadow-beer/30 font-bold'
                    : 'bg-dark-100/90 text-gray-300 hover:text-white border border-white/5 active:border-beer-500/40 hover:bg-dark-50'
                }`}
              >
                {chip.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
