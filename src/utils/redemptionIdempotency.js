import { v4 as uuidv4 } from 'uuid'

/**
 * Idempotency of `POST platform_products/{id}/redeem`.
 *
 * The API answers the FIRST redemption again (HTTP 200, `replayed: true`) when it gets the same
 * `idempotency_key`, whatever the rest of the body says. So one key belongs to one intent
 * (product + recipient + transferable): it is saved BEFORE the request, reused while the outcome
 * of that request is unknown, and dropped once the API gave a verdict.
 */

/** A saved key is ignored (and replaced) after this time. */
export const REDEMPTION_KEY_TTL_MS = 24 * 60 * 60 * 1000

/** Prefix of the storage entries (the user id goes after it: a device can be shared by accounts) */
const STORAGE_PREFIX = 'redemption_key'

/** Error codes of the envelope (`error_codes[0]`) that are NOT a verdict: the same key must be retried */
const RETRYABLE_ERROR_CODES = ['redemption.code_unavailable']

export const normalizeRecipientEmail = (email) => String(email ?? '').trim().toLowerCase()

/**
 * What makes two redemption attempts the same intent
 * @param {{ productId: number|string, recipientEmail?: string, transferable?: boolean }} intent
 */
export const getRedemptionFingerprint = ({ productId, recipientEmail, transferable } = {}) => (
  [Number(productId), normalizeRecipientEmail(recipientEmail), transferable ? 1 : 0].join('|')
)

export const getRedemptionStorageKey = (userId, fingerprint) => `${STORAGE_PREFIX}:${userId ?? 'anonymous'}:${fingerprint}`

/**
 * True when the key of a failed attempt must be kept and sent again: the outcome is unknown
 * (network error, timeout, nothing readable), the server failed (5xx), the request was refused
 * before being processed (408, 429) or the API asked to retry.
 * Any other answer is a verdict, so the key is dropped.
 * @param {{ status?: number|null, errorCode?: string|null, networkError?: boolean }} failure
 */
export const shouldKeepRedemptionKey = ({ status, errorCode, networkError } = {}) => {
  if (networkError) return true
  if (Number(status) >= 500) return true
  // Timed out or rate limited before the API looked at it: not a verdict either
  if ([408, 429].includes(Number(status))) return true
  return RETRYABLE_ERROR_CODES.includes(errorCode)
}

/** Key still usable: has a key and was created less than 24 h ago */
export const isRedemptionKeyFresh = (entry, now = Date.now()) => {
  if (!entry || typeof entry.key !== 'string' || !entry.key) return false
  const createdAt = Number(entry.createdAt)
  if (!Number.isFinite(createdAt)) return false
  return now - createdAt < REDEMPTION_KEY_TTL_MS && now >= createdAt - 60 * 1000
}

/** Storage with the shape of WebStrategy / NativeStrategy that lives and dies with the page */
export const createMemoryStrategy = () => {
  const store = new Map()
  return {
    getItem: async (key, isJson) => (store.has(key) ? store.get(key) : null),
    setItem: async (key, value, isJson) => { store.set(key, value) },
    removeItem: async (key) => { store.delete(key) }
  }
}

/**
 * Keys of the redemptions, persisted with a storage strategy (`getItem(key, isJson)`,
 * `setItem(key, value, isJson)`, `removeItem(key)`). If the storage fails the key still works for
 * the life of the page.
 * @param {object} strategy
 * @param {{ now?: () => number, generateKey?: () => string }} [options]
 */
export const createRedemptionKeyStore = (strategy, options = {}) => {
  const { now = () => Date.now(), generateKey = uuidv4 } = options
  const memory = new Map()

  const read = async (storageKey) => {
    try {
      const entry = await strategy.getItem(storageKey, true)
      if (entry) return entry
    } catch (err) {
      // fall back to the memory copy
    }
    return memory.get(storageKey) ?? null
  }

  return {
    /**
     * The key of this intent: the saved one while it is fresh, otherwise a new one.
     * It is persisted before this resolves, so the caller can send it right away.
     */
    async getKey (userId, intent) {
      const storageKey = getRedemptionStorageKey(userId, getRedemptionFingerprint(intent))
      const saved = await read(storageKey)
      if (isRedemptionKeyFresh(saved, now())) return saved.key

      const entry = { key: generateKey(), createdAt: now() }
      memory.set(storageKey, entry)
      try {
        await strategy.setItem(storageKey, entry, true)
      } catch (err) {
        // memory copy only
      }
      return entry.key
    },

    /** Forget the key of this intent (success or a verdict of the API) */
    async removeKey (userId, intent) {
      const storageKey = getRedemptionStorageKey(userId, getRedemptionFingerprint(intent))
      memory.delete(storageKey)
      try {
        await strategy.removeItem(storageKey)
      } catch (err) {
        // nothing else to do
      }
    }
  }
}
