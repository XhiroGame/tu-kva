import React, { useEffect, useState } from 'react'
import { CreditCard, Copy, Check, MessageCircle, Clock, AlertTriangle, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { getBusinessBranding } from '@/lib/api'

const NEQUI_NUMBER = '311 871 5006'
const NEQUI_NUMBER_RAW = '3118715006'
const NEQUI_KEY = '@3118715006'
const NEQUI_OWNER = 'Ciro Perrony'
const SNOOZE_MS = 4 * 60 * 60 * 1000 // 4 horas al pulsar "Recordar más tarde"

function getColombiaTodayIso() {
  try {
    return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export function getBillingStatus(nextBillingDate) {
  if (!nextBillingDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextBillingDate)) return null
  const todayIso = getColombiaTodayIso()
  const [ty, tm, td] = todayIso.split('-').map(Number)
  const [dy, dm, dd] = nextBillingDate.split('-').map(Number)
  const todayUtc = Date.UTC(ty, tm - 1, td)
  const dueUtc = Date.UTC(dy, dm - 1, dd)
  const daysUntilDue = Math.round((dueUtc - todayUtc) / (24 * 60 * 60 * 1000))
  return {
    daysUntilDue,
    isOverdue: daysUntilDue < 0,
    isDueToday: daysUntilDue === 0,
    isDueSoon: daysUntilDue > 0 && daysUntilDue <= 3,
    shouldRemind: daysUntilDue <= 3,
    formattedDueDate: `${String(dd).padStart(2, '0')}/${String(dm).padStart(2, '0')}/${dy}`,
  }
}

export function formatCop(amount) {
  if (amount === null || amount === undefined || isNaN(Number(amount))) return '—'
  return `$${Number(amount).toLocaleString('es-CO')} COP`
}

export default function BillingReminderModal({ businessSlug, businessName = '' }) {
  const [billing, setBilling] = useState(null)
  const [isOpen, setIsOpen] = useState(false)
  const [copiedField, setCopiedField] = useState(null)

  useEffect(() => {
    if (!businessSlug) return
    let active = true

    const snoozeKey = `cj_billing_snooze_${businessSlug}`
    try {
      const snoozedUntil = Number(localStorage.getItem(snoozeKey) || '0')
      if (snoozedUntil > Date.now()) return
    } catch {}

    getBusinessBranding(businessSlug)
      .then((res) => {
        if (!active) return
        const b = res?.data
        if (!b?.nextBillingDate) return
        const status = getBillingStatus(b.nextBillingDate)
        if (status?.shouldRemind) {
          setBilling({ ...b, status })
          setIsOpen(true)
        }
      })
      .catch(() => {})

    return () => {
      active = false
    }
  }, [businessSlug])

  if (!isOpen || !billing) return null

  const { status, monthlyFee } = billing
  const displayName = businessName || businessSlug
  const overdueDays = Math.abs(status.daysUntilDue)

  const handleSnooze = () => {
    try {
      localStorage.setItem(`cj_billing_snooze_${businessSlug}`, String(Date.now() + SNOOZE_MS))
    } catch {}
    setIsOpen(false)
  }

  const handleCopy = async (text, field) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedField(field)
      toast.success(`Copiado: ${text}`)
      setTimeout(() => setCopiedField(null), 2000)
    } catch {
      toast.error('No se pudo copiar automáticamente')
    }
  }

  const whatsappText = encodeURIComponent(
    `Hola Ciro, envío el comprobante de pago de la mensualidad de *${displayName}* (${formatCop(monthlyFee)}).`
  )
  const whatsappUrl = `https://wa.me/57${NEQUI_NUMBER_RAW}?text=${whatsappText}`

  return (
    <div className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
      <div className="w-full max-w-md bg-dark-100 border border-white/15 rounded-3xl shadow-2xl overflow-hidden">
        {/* Cabecera */}
        <div
          className={`px-5 py-4 flex items-center justify-between border-b ${
            status.isOverdue
              ? 'bg-red-500/15 border-red-500/30'
              : 'bg-amber-500/15 border-amber-500/30'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                status.isOverdue ? 'bg-red-500/20 text-red-400' : 'bg-amber-500/20 text-amber-400'
              }`}
            >
              {status.isOverdue ? <AlertTriangle className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                Recordatorio de Mensualidad
              </h3>
              <p className="text-xs text-gray-300 truncate">{displayName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleSnooze}
            className="p-1.5 rounded-full text-gray-400 hover:text-white hover:bg-white/10 transition-colors"
            title="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Cuerpo */}
        <div className="p-5 space-y-4">
          <p className="text-sm text-gray-200 leading-relaxed">
            {status.isOverdue ? (
              <>
                Tu suscripción mensual venció el{' '}
                <span className="font-bold text-white">{status.formattedDueDate}</span>{' '}
                <span className="text-red-400 font-bold">
                  (hace {overdueDays} {overdueDays === 1 ? 'día' : 'días'})
                </span>
                .
              </>
            ) : status.isDueToday ? (
              <>
                Tu suscripción mensual <span className="text-amber-400 font-bold">vence hoy</span> (
                {status.formattedDueDate}).
              </>
            ) : (
              <>
                Tu suscripción mensual vence pronto, el{' '}
                <span className="font-bold text-white">{status.formattedDueDate}</span>{' '}
                <span className="text-amber-400 font-bold">
                  (en {status.daysUntilDue} {status.daysUntilDue === 1 ? 'día' : 'días'})
                </span>
                .
              </>
            )}
          </p>

          {/* Resumen de pago */}
          <div className="rounded-2xl bg-dark-50 border border-white/10 p-3.5 space-y-2 text-xs sm:text-sm">
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Valor mensualidad:</span>
              <span className="font-extrabold text-white text-base">{formatCop(monthlyFee)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Fecha de corte:</span>
              <span className="font-semibold text-gray-200">{status.formattedDueDate}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-gray-400">Estado:</span>
              <span
                className={`px-2 py-0.5 rounded-full text-xs font-bold ${
                  status.isOverdue
                    ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                    : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                }`}
              >
                {status.isOverdue ? 'Vencido' : status.isDueToday ? 'Vence hoy' : 'Por vencer'}
              </span>
            </div>
          </div>

          {/* Datos Nequi */}
          <div className="rounded-2xl bg-dark-50 border border-beer-500/25 p-3.5 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-beer-400">
              <CreditCard className="w-4 h-4" />
              <span>Paga fácil por Nequi</span>
            </div>

            <div className="flex items-center justify-between gap-2 bg-dark-100 px-3 py-2 rounded-xl border border-white/5">
              <div>
                <p className="text-[11px] text-gray-400">Número Nequi · {NEQUI_OWNER}</p>
                <p className="text-sm font-bold text-white tracking-wide">{NEQUI_NUMBER}</p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(NEQUI_NUMBER_RAW, 'nequi')}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors"
              >
                {copiedField === 'nequi' ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'nequi' ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 bg-dark-100 px-3 py-2 rounded-xl border border-white/5">
              <div>
                <p className="text-[11px] text-gray-400">Llave</p>
                <p className="text-sm font-bold text-white">{NEQUI_KEY}</p>
              </div>
              <button
                type="button"
                onClick={() => handleCopy(NEQUI_KEY, 'key')}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors"
              >
                {copiedField === 'key' ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedField === 'key' ? 'Copiado' : 'Copiar'}</span>
              </button>
            </div>
          </div>

          {/* Acciones */}
          <div className="flex flex-col gap-2 pt-1">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3 px-4 rounded-2xl bg-green-600 hover:bg-green-500 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors shadow-lg shadow-green-900/30"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Enviar comprobante por WhatsApp</span>
            </a>

            <button
              type="button"
              onClick={handleSnooze}
              className="w-full py-2.5 px-4 rounded-2xl bg-white/5 hover:bg-white/10 text-gray-300 hover:text-white font-semibold text-xs sm:text-sm transition-colors"
            >
              Ya pagué / Recordar más tarde
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
