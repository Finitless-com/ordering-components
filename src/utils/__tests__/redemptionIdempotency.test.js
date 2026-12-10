import { describe, it, expect, vi } from 'vitest'
import {
  REDEMPTION_KEY_TTL_MS,
  createMemoryStrategy,
  createRedemptionKeyStore,
  getRedemptionFingerprint,
  getRedemptionStorageKey,
  isRedemptionKeyFresh,
  normalizeRecipientEmail,
  shouldKeepRedemptionKey
} from '../redemptionIdempotency'

describe('redemptionIdempotency', () => {
  describe('fingerprint', () => {
    it('trims and lower-cases the recipient email', () => {
      expect(normalizeRecipientEmail('  Ana@Mail.COM ')).toBe('ana@mail.com')
      expect(normalizeRecipientEmail(undefined)).toBe('')
    })

    it('is the same for the same intent and different for a changed input', () => {
      const base = getRedemptionFingerprint({ productId: 7, recipientEmail: 'a@b.co', transferable: false })
      expect(getRedemptionFingerprint({ productId: '7', recipientEmail: ' A@B.co ', transferable: undefined })).toBe(base)
      expect(getRedemptionFingerprint({ productId: 8, recipientEmail: 'a@b.co' })).not.toBe(base)
      expect(getRedemptionFingerprint({ productId: 7, recipientEmail: 'c@b.co' })).not.toBe(base)
      expect(getRedemptionFingerprint({ productId: 7, recipientEmail: 'a@b.co', transferable: true })).not.toBe(base)
    })

    it('scopes the storage entry by user', () => {
      expect(getRedemptionStorageKey(1, '7||0')).not.toBe(getRedemptionStorageKey(2, '7||0'))
    })
  })

  describe('shouldKeepRedemptionKey', () => {
    it('keeps the key when the outcome is unknown or the API asks to retry', () => {
      expect(shouldKeepRedemptionKey({ networkError: true })).toBe(true)
      expect(shouldKeepRedemptionKey({ status: 500 })).toBe(true)
      expect(shouldKeepRedemptionKey({ status: 503, errorCode: 'redemption.code_unavailable' })).toBe(true)
      expect(shouldKeepRedemptionKey({ status: 400, errorCode: 'redemption.code_unavailable' })).toBe(true)
    })

    it('keeps the key when the request was refused before being processed (timeout, rate limit)', () => {
      expect(shouldKeepRedemptionKey({ status: 408 })).toBe(true)
      expect(shouldKeepRedemptionKey({ status: 429 })).toBe(true)
    })

    it('drops the key on any other refusal', () => {
      expect(shouldKeepRedemptionKey({ status: 400, errorCode: 'wallet.insufficient_balance' })).toBe(false)
      expect(shouldKeepRedemptionKey({ status: 404, errorCode: 'platform_product.not_found' })).toBe(false)
      expect(shouldKeepRedemptionKey({ status: 400, errorCode: null })).toBe(false)
    })
  })

  describe('isRedemptionKeyFresh', () => {
    it('is fresh for less than 24 h', () => {
      expect(isRedemptionKeyFresh({ key: 'k', createdAt: 1000 }, 1000 + REDEMPTION_KEY_TTL_MS - 1)).toBe(true)
      expect(isRedemptionKeyFresh({ key: 'k', createdAt: 1000 }, 1000 + REDEMPTION_KEY_TTL_MS)).toBe(false)
    })

    it('rejects malformed entries', () => {
      expect(isRedemptionKeyFresh(null)).toBe(false)
      expect(isRedemptionKeyFresh({ key: '', createdAt: 1 }, 2)).toBe(false)
      expect(isRedemptionKeyFresh({ key: 'k', createdAt: 'x' }, 2)).toBe(false)
    })
  })

  describe('createRedemptionKeyStore', () => {
    const intent = { productId: 7, recipientEmail: 'a@b.co', transferable: false }

    it('reuses the saved key, even from a new store on the same storage', async () => {
      const strategy = createMemoryStrategy()
      let n = 0
      const generateKey = () => `key-${++n}`
      const first = await createRedemptionKeyStore(strategy, { generateKey }).getKey(1, intent)
      const again = await createRedemptionKeyStore(strategy, { generateKey }).getKey(1, { ...intent, recipientEmail: ' A@B.CO ' })
      expect(first).toBe('key-1')
      expect(again).toBe('key-1')
    })

    it('saves the key before returning it', async () => {
      const strategy = createMemoryStrategy()
      const setItem = vi.spyOn(strategy, 'setItem')
      const key = await createRedemptionKeyStore(strategy, { generateKey: () => 'k1' }).getKey(1, intent)
      expect(setItem).toHaveBeenCalledWith(getRedemptionStorageKey(1, getRedemptionFingerprint(intent)), expect.objectContaining({ key }), true)
    })

    it('creates a new key for a changed intent or another user', async () => {
      const store = createRedemptionKeyStore(createMemoryStrategy(), { generateKey: (() => { let n = 0; return () => `key-${++n}` })() })
      const a = await store.getKey(1, intent)
      expect(await store.getKey(1, { ...intent, transferable: true })).not.toBe(a)
      expect(await store.getKey(2, intent)).not.toBe(a)
    })

    it('removes the key so the next attempt gets a new one', async () => {
      const store = createRedemptionKeyStore(createMemoryStrategy(), { generateKey: (() => { let n = 0; return () => `key-${++n}` })() })
      const a = await store.getKey(1, intent)
      await store.removeKey(1, intent)
      expect(await store.getKey(1, intent)).not.toBe(a)
    })

    it('ignores a key older than 24 h', async () => {
      let now = 1000
      const store = createRedemptionKeyStore(createMemoryStrategy(), { now: () => now, generateKey: (() => { let n = 0; return () => `key-${++n}` })() })
      const a = await store.getKey(1, intent)
      now += REDEMPTION_KEY_TTL_MS - 1
      expect(await store.getKey(1, intent)).toBe(a)
      now += 2
      expect(await store.getKey(1, intent)).not.toBe(a)
    })

    it('keeps working for the page when the storage fails', async () => {
      const broken = {
        getItem: async () => { throw new Error('no storage') },
        setItem: async () => { throw new Error('no storage') },
        removeItem: async () => { throw new Error('no storage') }
      }
      let n = 0
      const store = createRedemptionKeyStore(broken, { generateKey: () => `key-${++n}` })
      const a = await store.getKey(1, intent)
      expect(await store.getKey(1, intent)).toBe(a)
      await store.removeKey(1, intent)
      expect(await store.getKey(1, intent)).not.toBe(a)
    })
  })
})
