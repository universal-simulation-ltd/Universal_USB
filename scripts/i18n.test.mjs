// Every language has every string, with the same {placeholders}, and every role
// the main process can name.
//
// Run: node --experimental-strip-types --test scripts/i18n.test.mjs

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DICTS, ROLES, en, translator } from '../src/i18n.ts'

const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort()

test('each language has every key and placeholder', () => {
  assert.deepEqual(Object.keys(DICTS).sort(), ['de', 'en', 'es', 'fr', 'it', 'pt-BR', 'pt-PT', 'tr'])
  for (const [lang, dict] of Object.entries(DICTS)) {
    assert.deepEqual(Object.keys(dict), Object.keys(en), lang)
    for (const key of Object.keys(en)) assert.deepEqual(holes(dict[key]), holes(en[key]), `${lang} ${key}`)
  }
})

test('each language names every role main.cjs can send', () => {
  const main = readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8')
  const block = main.slice(main.indexOf('const CLASS_NAMES'), main.indexOf('function classLabel'))
  const roles = [...block.matchAll(/: '([^']+)'/g)].map((m) => m[1])
  assert.ok(roles.length > 10)
  for (const [lang, names] of Object.entries(ROLES)) assert.deepEqual(Object.keys(names), roles, lang)
})

test('en-gb reads English and pt reads Portuguese', () => {
  assert.equal(translator('en-gb')('close'), 'Close')
  assert.equal(translator('pt')('close'), 'Fechar')
})
