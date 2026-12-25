import { useMemo } from 'react'
import { useLanguage } from '@unisim/sdk'
import { translator } from '../i18n'

export function useT() {
  const { language } = useLanguage()
  return useMemo(() => ({ t: translator(language), language }), [language])
}
