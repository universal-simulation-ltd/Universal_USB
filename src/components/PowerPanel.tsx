import type { PowerStatus } from '../types'
import { useT } from '../lib/useT'

// Charging & power, read from the OS battery stack — deliberately kept separate
// from the USB device list because a charger never enumerates on the USB bus.
export default function PowerPanel({ power }: { power: PowerStatus }) {
  const { acConnected, charging, chargeRateW, dischargeRateW, percent, voltageV, detailed } = power

  const { t } = useT()
  const headline = charging
    ? `🔌 ${t('charging')}`
    : acConnected
      ? `🔌 ${t('plugged')}`
      : `🔋 ${t('onBattery')}`

  // The single most interesting number: watts into the battery while charging,
  // or watts out of it while running on battery.
  const rate = charging ? chargeRateW : !acConnected ? dischargeRateW : null

  // A live reading from the battery stack: the suite's Viewfinder box
  // (BRANDING.md → Boxes, D), its leading corner lit.
  return (
    <div className="u-box u-box--frame rounded-lg bg-white p-5 dark:bg-slate-900">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{headline}</h2>
        {percent != null && (
          <span className="text-sm font-medium text-slate-500 dark:text-slate-400">{t('batteryPct', { percent })}</span>
        )}
      </div>

      {/* A tile only when there is a number for it. Outside Windows the OS
          gives neither rate nor voltage, so two of the three tiles were a bare
          "—" — the first thing a newcomer saw, above their own device. */}
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {rate != null && <Stat label={t(charging ? 'rateInto' : 'rateFrom')} value={`${rate} W`} />}
        {voltageV != null && <Stat label={t('voltage')} value={`${voltageV} V`} />}
        <Stat label={t('source')} value={t(acConnected ? 'ac' : 'battery')} />
      </div>

      <p className="mt-3 flex items-start gap-1.5 text-[0.72rem] leading-relaxed text-slate-500 dark:text-slate-400">
        <span className="mt-px">ℹ️</span>
        <span>{t(detailed ? 'powerDetailed' : 'powerCoarse')}</span>
      </p>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200 dark:bg-slate-800/60 dark:ring-slate-700">
      <div className="text-[0.7rem] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">{value}</div>
    </div>
  )
}
