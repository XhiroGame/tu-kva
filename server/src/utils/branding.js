import supabaseAdmin from '../config/supabase.js'

const BRAND_PROVIDER = 'cj_branding'

export const PLAN_LIMITS = {
  basico: { id: 'basico', label: 'Plan Básico', maxTables: 10, priceMonthly: 50000 },
  estandar: { id: 'estandar', label: 'Plan Estándar', maxTables: 25, priceMonthly: 75000 },
  pro: { id: 'pro', label: 'Plan Pro', maxTables: 999, priceMonthly: 100000 },
}

export function resolvePlanConfig(planTier, customMaxTables) {
  const key = String(planTier || 'basico').toLowerCase()
  const base = PLAN_LIMITS[key] || PLAN_LIMITS.basico
  const maxTables =
    Number.isFinite(Number(customMaxTables)) && Number(customMaxTables) >= 1
      ? parseInt(customMaxTables, 10)
      : base.maxTables
  return {
    planTier: base.id,
    planLabel: base.label,
    maxTables,
  }
}

const DEFAULT_BRANDING = {
  subtitle: 'Cervecería & Música',
  logoUrl: '',
  primaryColor: '#f59e0b',
  secondaryColor: '#f97316',
  maxSongsPerWindow: 2,
  windowMinutes: 10,
  rateLimitMode: 'table_and_device', // 'table_and_device' | 'device_only'
  planTier: 'basico',
  planLabel: 'Plan Básico',
  maxTables: 10,
  monthlyFee: null,
  billingStartDate: null,
  nextBillingDate: null,
}

// Caché en memoria para respuestas instantáneas
const brandingCache = new Map()

/**
 * Obtiene la configuración visual (logo, subtítulo, colores) y límites antimonopolio de un negocio por su ID
 */
export async function getBusinessBranding(businessId) {
  if (!businessId) return { ...DEFAULT_BRANDING }

  const cached = brandingCache.get(String(businessId))
  if (cached && Date.now() - cached.loadedAt < 60 * 1000) {
    return cached.data
  }

  try {
    const { data: row } = await supabaseAdmin
      .from('songs')
      .select('title, artist, thumbnail_url, stream_url')
      .eq('provider', BRAND_PROVIDER)
      .eq('provider_song_id', String(businessId))
      .maybeSingle()

    if (!row) {
      return { ...DEFAULT_BRANDING }
    }

    let parsedColors = {}
    try {
      parsedColors = row.stream_url ? JSON.parse(row.stream_url) : {}
    } catch {
      parsedColors = {}
    }

    const planCfg = resolvePlanConfig(parsedColors.planTier, parsedColors.maxTables)

    const branding = {
      subtitle: row.artist || DEFAULT_BRANDING.subtitle,
      logoUrl: row.thumbnail_url || '',
      primaryColor: parsedColors.primaryColor || DEFAULT_BRANDING.primaryColor,
      secondaryColor: parsedColors.secondaryColor || DEFAULT_BRANDING.secondaryColor,
      maxSongsPerWindow:
        Number.isFinite(Number(parsedColors.maxSongsPerWindow)) && Number(parsedColors.maxSongsPerWindow) >= 1
          ? Math.min(Math.max(parseInt(parsedColors.maxSongsPerWindow, 10), 1), 20)
          : DEFAULT_BRANDING.maxSongsPerWindow,
      windowMinutes:
        Number.isFinite(Number(parsedColors.windowMinutes)) && Number(parsedColors.windowMinutes) >= 1
          ? Math.min(Math.max(parseInt(parsedColors.windowMinutes, 10), 1), 180)
          : DEFAULT_BRANDING.windowMinutes,
      rateLimitMode:
        parsedColors.rateLimitMode === 'device_only' ? 'device_only' : 'table_and_device',
      planTier: planCfg.planTier,
      planLabel: planCfg.planLabel,
      maxTables: planCfg.maxTables,
      monthlyFee:
        Number.isFinite(Number(parsedColors.monthlyFee)) && Number(parsedColors.monthlyFee) >= 0
          ? Number(parsedColors.monthlyFee)
          : null,
      billingStartDate:
        typeof parsedColors.billingStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsedColors.billingStartDate)
          ? parsedColors.billingStartDate
          : null,
      nextBillingDate:
        typeof parsedColors.nextBillingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsedColors.nextBillingDate)
          ? parsedColors.nextBillingDate
          : null,
    }

    brandingCache.set(String(businessId), { data: branding, loadedAt: Date.now() })
    return branding
  } catch (err) {
    console.warn('[Get Business Branding]', err.message)
    return { ...DEFAULT_BRANDING }
  }
}

/**
 * Guarda la personalización visual (nombre, subtítulo, logo, colores y límite de canciones) de un negocio en Supabase
 */
export async function saveBusinessBranding(
  businessId,
  {
    name,
    subtitle,
    logoUrl,
    primaryColor,
    secondaryColor,
    maxSongsPerWindow,
    windowMinutes,
    rateLimitMode,
    planTier,
    maxTables,
    monthlyFee,
    billingStartDate,
    nextBillingDate,
  }
) {
  if (!businessId) throw new Error('businessId requerido')

  const existing = await getBusinessBranding(businessId)

  // 1. Si se envió un nuevo nombre comercial para el negocio, actualizar la tabla businesses
  if (name && typeof name === 'string' && name.trim()) {
    await supabaseAdmin
      .from('businesses')
      .update({ name: name.trim() })
      .eq('id', businessId)
  }

  const parsedMaxSongs =
    maxSongsPerWindow !== undefined && maxSongsPerWindow !== null && maxSongsPerWindow !== ''
      ? Math.min(Math.max(parseInt(maxSongsPerWindow, 10) || DEFAULT_BRANDING.maxSongsPerWindow, 1), 20)
      : existing.maxSongsPerWindow || DEFAULT_BRANDING.maxSongsPerWindow

  const parsedWindowMinutes =
    windowMinutes !== undefined && windowMinutes !== null && windowMinutes !== ''
      ? Math.min(Math.max(parseInt(windowMinutes, 10) || DEFAULT_BRANDING.windowMinutes, 1), 180)
      : existing.windowMinutes || DEFAULT_BRANDING.windowMinutes

  const parsedRateLimitMode =
    rateLimitMode === 'device_only' || rateLimitMode === 'table_and_device'
      ? rateLimitMode
      : existing.rateLimitMode || DEFAULT_BRANDING.rateLimitMode

  const targetTier = planTier !== undefined && planTier !== null && planTier !== ''
    ? planTier
    : existing.planTier || DEFAULT_BRANDING.planTier

  const planCfg = resolvePlanConfig(targetTier, maxTables)

  const cleanBranding = {
    subtitle: typeof subtitle === 'string' ? subtitle.trim() : existing.subtitle || DEFAULT_BRANDING.subtitle,
    logoUrl: typeof logoUrl === 'string' ? logoUrl.trim() : existing.logoUrl || '',
    primaryColor: /^#[0-9a-fA-F]{6}$/.test(primaryColor || '')
      ? primaryColor
      : existing.primaryColor || DEFAULT_BRANDING.primaryColor,
    secondaryColor: /^#[0-9a-fA-F]{6}$/.test(secondaryColor || '')
      ? secondaryColor
      : existing.secondaryColor || DEFAULT_BRANDING.secondaryColor,
    maxSongsPerWindow: parsedMaxSongs,
    windowMinutes: parsedWindowMinutes,
    rateLimitMode: parsedRateLimitMode,
    planTier: planCfg.planTier,
    planLabel: planCfg.planLabel,
    maxTables: planCfg.maxTables,
    monthlyFee:
      monthlyFee !== undefined && monthlyFee !== null && monthlyFee !== ''
        ? Math.max(0, parseInt(monthlyFee, 10) || 0)
        : existing.monthlyFee ?? null,
    billingStartDate:
      billingStartDate !== undefined
        ? (typeof billingStartDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(billingStartDate) ? billingStartDate : null)
        : existing.billingStartDate ?? null,
    nextBillingDate:
      nextBillingDate !== undefined
        ? (typeof nextBillingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nextBillingDate) ? nextBillingDate : null)
        : existing.nextBillingDate ?? null,
  }

  // 2. Persistir en la tabla songs bajo el proveedor reservado 'cj_branding' (no requiere migración SQL manual)
  const { error } = await supabaseAdmin
    .from('songs')
    .upsert(
      {
        provider: BRAND_PROVIDER,
        provider_song_id: String(businessId),
        title: (name || 'BRANDING_CONFIG').trim(),
        artist: cleanBranding.subtitle || 'Cervecería & Música',
        thumbnail_url: cleanBranding.logoUrl || null,
        duration: 0,
        stream_url: JSON.stringify({
          primaryColor: cleanBranding.primaryColor,
          secondaryColor: cleanBranding.secondaryColor,
          maxSongsPerWindow: cleanBranding.maxSongsPerWindow,
          windowMinutes: cleanBranding.windowMinutes,
          rateLimitMode: cleanBranding.rateLimitMode,
          planTier: cleanBranding.planTier,
          maxTables: cleanBranding.maxTables,
          monthlyFee: cleanBranding.monthlyFee,
          billingStartDate: cleanBranding.billingStartDate,
          nextBillingDate: cleanBranding.nextBillingDate,
        }),
      },
      { onConflict: 'provider,provider_song_id' }
    )

  if (error) throw error

  brandingCache.set(String(businessId), { data: cleanBranding, loadedAt: Date.now() })
  return cleanBranding
}
