import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { canSync, chooseRecord, isCloudRecord, toRecord } from '../src/records'

test('preserva o envelope do PWA e a exclusão lógica', () => {
  const local = toRecord('sessions', { id: 'abc', date: '2026-12-12' }, 10)
  const remote = toRecord('sessions', { id: 'abc', deleted: true }, 11)
  assert.equal(local.id, 'sessions:abc')
  assert.ok(isCloudRecord(remote))
  assert.equal(chooseRecord(local, remote).payload.deleted, true)
  assert.equal(chooseRecord(remote, local), remote)
})

test('configurações do aparelho, chat e catálogos intactos ficam locais', () => {
  assert.equal(canSync(toRecord('settings', { key: 'assistantHistory:uid' })), false)
  assert.equal(canSync(toRecord('settings', { key: 'mainNavTabs:uid' })), true)
  assert.equal(canSync(toRecord('settings', { key: 'lockPinHash' })), false)
  assert.equal(canSync(toRecord('foods', { id: 'rice', builtin: true, updatedAt: 1 })), false)
  assert.equal(isCloudRecord({ id: 'sessions:fake' }), false)
})
