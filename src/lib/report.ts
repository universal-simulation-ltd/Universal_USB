// The device report: what the window shows, as plain text to copy or save (for a
// help request, or a record of what a port or cable did).
import { roleName, translator } from '../i18n'
import type { PowerStatus, UsbDevice } from '../types'
import { speedNote, speedRate } from './words'

export function buildReport(devices: UsbDevice[], power: PowerStatus | null, language: string, now: Date): string {
  const t = translator(language)
  // A device chooses its own name, so it gets one line and no control characters.
  // eslint-disable-next-line no-control-regex
  const line = (s: string) => s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()
  const out = [`${t('reportTitle')} · ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`, 'Universal USB Detector', '']
  if (devices.length === 0) out.push(t('reportNone'), '')
  for (const d of devices) {
    out.push(line(d.product || t('deviceNamed', { id: `${d.vendorId}:${d.productId}` })))
    const rows: [string, string][] = [
      [t(d.isHub ? 'hub' : 'device'), `${line(d.manufacturer || t('unknownVendor'))} (${d.vendorId}:${d.productId})`],
      [t('usbVersion'), d.usbVersion],
      [t('speed'), `${speedRate(t, d)}, ${speedNote(t, d)}`],
      [t('connection'), t(d.dataCapable ? 'dataPower' : 'powerOnly')],
      [t('requested'), d.requestedMa != null ? `${d.requestedMa} mA (${t('watts', { watts: d.requestedWatts ?? 0 })})` : '—'],
      [t('role'), d.roles.map((r) => roleName(language, r)).join(', ') || t('unknown')],
      [t('location'), t('busAddr', { bus: d.busNumber, addr: d.deviceAddress }) + (d.portPath ? `, ${t('port', { port: d.portPath })}` : '')],
      ...(d.serialNumber ? ([[t('serial'), line(d.serialNumber)]] as [string, string][]) : []),
    ]
    for (const [label, value] of rows) out.push(`  ${label}: ${value}`)
    out.push('')
  }
  if (power?.supported) {
    out.push(t('reportPower'))
    out.push(`  ${t(power.charging ? 'charging' : power.acConnected ? 'plugged' : 'onBattery')}`)
    if (power.percent != null) out.push(`  ${t('batteryPct', { percent: power.percent })}`)
    const rate = power.charging ? power.chargeRateW : !power.acConnected ? power.dischargeRateW : null
    if (rate != null) out.push(`  ${t(power.charging ? 'rateInto' : 'rateFrom')}: ${rate} W`)
    if (power.voltageV != null) out.push(`  ${t('voltage')}: ${power.voltageV} V`)
    out.push('')
  }
  return out.join('\n')
}
