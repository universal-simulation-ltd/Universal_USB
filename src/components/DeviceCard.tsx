import type { ReactNode } from 'react'
import { ValueChip } from '@unisim/sdk'
import type { UsbDevice } from '../types'
import { roleName } from '../i18n'
import { useT } from '../lib/useT'
import { speedNote, speedRate } from '../lib/words'

// Tone the generation chip so USB 3 devices "pop" green, USB 2 amber, older
// neutral — a quick at-a-glance signal of how modern the connection is.
function generationTone(generation: string): 'good' | 'warn' | undefined {
  if (generation.startsWith('USB 3') || generation.startsWith('USB 4')) return 'good'
  if (generation === 'USB 2') return 'warn'
  return undefined
}

function iconFor(device: UsbDevice): string {
  if (device.isHub) return '🔀'
  const role = device.roles[0] || ''
  if (role.includes('Storage')) return '💾'
  if (role.includes('HID')) return '⌨️'
  if (role.includes('Camera') || role.includes('Video')) return '📷'
  if (role.includes('Audio')) return '🎧'
  if (role.includes('Wireless')) return '📶'
  if (role.includes('Printer')) return '🖨️'
  return '🔌'
}

function Spec({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200 dark:bg-slate-800/60 dark:ring-slate-700">
      <div className="text-[0.7rem] font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100">{value}</div>
      {hint && <div className="mt-0.5 text-[0.7rem] text-slate-500 dark:text-slate-400">{hint}</div>}
    </div>
  )
}

export default function DeviceCard({
  device,
  action
}: {
  device: UsbDevice
  // `label` is a ReactNode, not a string, because the remove button's X is an
  // inline SVG: iOS's system font has NO glyph for U+2715 ✕ and WebKit does not
  // fall back past it, so it drew an empty ▯?▯ box — on the control that
  // removes the card. See Docs_UNI_SIM/landmines.md.
  action?: { label: ReactNode; title: string; onClick: () => void }
}) {
  const { t, language } = useT()
  const name = device.product || t('deviceNamed', { id: `${device.vendorId}:${device.productId}` })
  const maker = device.manufacturer || t('unknownVendor')

  // A device is a record carrying values and a standard, so it is the suite's
  // Key box (BRANDING.md → Boxes, C): its tab says what it is and which USB
  // version it reports. The tab stays neutral; the generation chip carries the
  // colour.
  return (
    <div className="card-in u-box u-box--key border-slate-200 bg-white p-5 pt-6 dark:border-slate-800 dark:bg-slate-900">
      <span className="u-box__key">{t(device.isHub ? 'hub' : 'device')} · {device.usbVersion}</span>
      {action && (
        <button
          type="button"
          onClick={action.onClick}
          title={action.title}
          // The label may be an icon with no text of its own, so the accessible
          // name comes from `title` explicitly rather than from the content.
          aria-label={action.title}
          className="absolute right-3 top-3 grid size-7 place-items-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          {action.label}
        </button>
      )}
      <div className="flex items-start gap-4">
        <div className="grid size-12 shrink-0 place-items-center rounded-xl bg-slate-100 text-2xl dark:bg-slate-800">
          {iconFor(device)}
        </div>
        <div className="min-w-0 flex-1 pr-6">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">{name}</h3>
            <ValueChip size="sm" tone={generationTone(device.generation)}>
              {device.generation}
            </ValueChip>
          </div>
          <p className="mt-0.5 truncate text-sm text-slate-500 dark:text-slate-400">{maker}</p>
          <p className="mt-0.5 font-mono text-xs text-slate-500 dark:text-slate-400">
            {device.vendorId}:{device.productId}
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Spec label={t('speed')} value={speedRate(t, device)} hint={speedNote(t, device)} />
        <Spec label={t('usbVersion')} value={device.usbVersion} hint={t('fromDescriptor')} />
        <Spec
          label={t('connection')}
          value={t(device.dataCapable ? 'dataPower' : 'powerOnly')}
          hint={t(device.dataCapable ? 'dataActive' : 'noData')}
        />
        <Spec
          label={t('requested')}
          value={device.requestedMa != null ? `${device.requestedMa} mA` : '-'}
          hint={device.requestedWatts != null ? t('watts', { watts: device.requestedWatts }) : undefined}
        />
        <Spec
          label={t('role')}
          value={device.roles[0] ? roleName(language, device.roles[0]) : t('unknown')}
          hint={device.roles.slice(1).map((r) => roleName(language, r)).join(', ') || undefined}
        />
        <Spec
          label={t('location')}
          value={t('busAddr', { bus: device.busNumber, addr: device.deviceAddress })}
          hint={device.portPath ? t('port', { port: device.portPath }) : undefined}
        />
      </div>

      {device.serialNumber && (
        <p className="mt-3 font-mono text-xs text-slate-500 dark:text-slate-400">
          {t('serial')}: <span className="text-slate-600 dark:text-slate-300">{device.serialNumber}</span>
        </p>
      )}

      <p className="mt-3 flex items-start gap-1.5 text-[0.72rem] leading-relaxed text-slate-500 dark:text-slate-400">
        <span className="mt-px">ℹ️</span>
        <span>{t('pdNote')}</span>
      </p>
    </div>
  )
}
