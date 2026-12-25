// The main process sends speeds as English words and numbers; these put them in
// the reader's language. Used by the cards and by the report.
import type { Translate } from '../i18n'
import type { UsbDevice } from '../types'

export function speedRate(t: Translate, device: UsbDevice): string {
  if (!device.speedRate) return '—'
  const more = / or more$/.exec(device.speedRate)
  return more ? t('orMore', { rate: device.speedRate.slice(0, more.index) }) : device.speedRate
}

/** The line under the speed: what it is called and what it rests on. */
export function speedNote(t: Translate, device: UsbDevice): string {
  const name =
    device.speedLabel === 'Unknown'
      ? t('unknown')
      : device.speedLabel.startsWith('up to ')
        ? t('upTo', { speed: device.speedLabel.slice(6) })
        : device.speedLabel
  if (!device.speedEstimated) return `${name} (${t('realSpeed')})`
  return `${name} (${t(device.speedBasis === 'capabilities' ? 'maxDevice' : 'maxVersion')})`
}
