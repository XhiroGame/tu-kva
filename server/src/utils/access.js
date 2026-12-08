import supabaseAdmin from '../config/supabase.js'

const DEFAULT_BUSINESS_ID = 'a1b2c3d4-0000-0000-0000-000000000001'

/**
 * Verifica si un usuario autenticado tiene privilegios de SuperAdmin (CJ Systems)
 */
export async function checkIsSuperAdmin(user) {
  if (!user) return false

  const envSuperEmails = (process.env.SUPERADMIN_EMAILS || process.env.SUPERADMIN_EMAIL || 'cjperrony@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)

  if (user.email && envSuperEmails.includes(user.email.toLowerCase())) {
    return true
  }

  if (user.user_metadata?.role === 'superadmin') return true

  const { data: userRow } = await supabaseAdmin
    .from('users')
    .select('role')
    .eq('id', user.id)
    .maybeSingle()

  return userRow?.role === 'superadmin'
}

/**
 * Verifica si el usuario autenticado puede administrar o controlar un negocio específico.
 * - SuperAdmin tiene acceso a todos los negocios (para soporte y gestión SaaS).
 * - Un admin de negocio solo tiene acceso a su propio business_id.
 */
export async function canAccessBusiness(user, targetBusinessId) {
  if (!user || !targetBusinessId) return false
  if (await checkIsSuperAdmin(user)) return true

  const { data: userRow } = await supabaseAdmin
    .from('users')
    .select('business_id, role')
    .eq('id', user.id)
    .maybeSingle()

  if (userRow?.role === 'superadmin') return true
  if (userRow?.business_id) {
    return String(userRow.business_id) === String(targetBusinessId)
  }

  // Fallback retrocompatible para cuentas antiguas sin fila en public.users
  const metaSlug = user.user_metadata?.business_slug || 'tu-kva'
  const { data: biz } = await supabaseAdmin
    .from('businesses')
    .select('id')
    .eq('slug', String(metaSlug).toLowerCase())
    .maybeSingle()

  const fallbackBizId = biz?.id || DEFAULT_BUSINESS_ID
  return String(fallbackBizId) === String(targetBusinessId)
}
