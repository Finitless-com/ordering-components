import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor, act } from '@testing-library/react'
import { renderController, lastControllerProps } from '../../../../__tests__/helpers/renderController'
import { createMemoryStrategy } from '../../../../utils/redemptionIdempotency'

const ctx = vi.hoisted(() => ({ emit: null, configs: {} }))

vi.mock('../../../../contexts/EventContext', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, useEvent: () => [{ emit: ctx.emit, on: vi.fn(), off: vi.fn() }] }
})
vi.mock('../../../../contexts/SessionContext', () => ({
  useSession: () => [{ auth: true, token: 'tok', user: { id: 8 } }]
}))
vi.mock('../../../../contexts/ConfigContext', () => ({
  useConfig: () => [{ configs: ctx.configs }]
}))
vi.mock('../../../../contexts/ApiContext', () => ({
  useApi: () => [{ root: 'https://api.test', appId: 'app', appInternalName: 'web' }]
}))
vi.mock('../../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => ({ getId: () => 'sock' })
}))

import { RedeemPlatformProduct } from '../index'

const okEnvelope = (extra = {}) => ({
  status: 200,
  json: async () => ({ error: false, result: { uuid: 'r1', points: 100, balance_after: 20, ...extra } })
})
const refusal = (code, status = 400, message = 'Refused') => ({
  status,
  json: async () => ({ error: true, result: [message], error_codes: [code] })
})

const bodyOf = (call) => JSON.parse(call[1].body)
const product = { id: 7, type: 'coupon' }

describe('RedeemPlatformProduct', () => {
  let strategy

  const mount = (props = {}) => renderController(RedeemPlatformProduct, { strategy, ...props })
  const redeem = (values = { product }) => act(async () => lastControllerProps.handleRedeem(values))

  beforeEach(() => {
    ctx.emit = vi.fn()
    ctx.configs = { wallet_credit_point_redemption_mode: { value: 'rewards' } }
    strategy = createMemoryStrategy()
    global.fetch = vi.fn()
  })

  it('posts the redemption without user_id and with only what was chosen', async () => {
    fetch.mockResolvedValue(okEnvelope())
    mount()
    await redeem()
    const [url, options] = fetch.mock.calls[0]
    expect(url).toBe('https://api.test/platform_products/7/redeem')
    expect(options.method).toBe('POST')
    expect(options.headers.Authorization).toBe('Bearer tok')
    const body = bodyOf(fetch.mock.calls[0])
    expect(Object.keys(body)).toEqual(['idempotency_key'])
    expect(body.idempotency_key.length).toBeLessThanOrEqual(100)
  })

  it('sends the trimmed recipient and transferable', async () => {
    fetch.mockResolvedValue(okEnvelope())
    mount()
    await redeem({ product, recipientEmail: '  Ana@Mail.com ', transferable: true })
    expect(bodyOf(fetch.mock.calls[0])).toMatchObject({ recipient_email: 'Ana@Mail.com', transferable: true })
    expect(bodyOf(fetch.mock.calls[0])).not.toHaveProperty('user_id')
  })

  it('succeeds, emits platform_product_redeemed and removes the key', async () => {
    fetch.mockResolvedValue(okEnvelope())
    mount()
    await redeem()
    expect(lastControllerProps.redeemState).toMatchObject({ state: 'success', replayed: false, loading: false })
    expect(lastControllerProps.redeemState.redemption.uuid).toBe('r1')
    expect(ctx.emit).toHaveBeenCalledWith('platform_product_redeemed', expect.objectContaining({ uuid: 'r1' }))

    fetch.mockResolvedValue(okEnvelope())
    await redeem()
    expect(bodyOf(fetch.mock.calls[1]).idempotency_key).not.toBe(bodyOf(fetch.mock.calls[0]).idempotency_key)
  })

  it('treats replayed: true as a success', async () => {
    fetch.mockResolvedValue(okEnvelope({ replayed: true }))
    mount()
    await redeem()
    expect(lastControllerProps.redeemState).toMatchObject({ state: 'success', replayed: true, errorCode: null })
    expect(ctx.emit).toHaveBeenCalledWith('platform_product_redeemed', expect.any(Object))
  })

  it('saves the key before sending', async () => {
    const setItem = vi.spyOn(strategy, 'setItem')
    let savedBeforeSend = false
    fetch.mockImplementation(async () => {
      savedBeforeSend = setItem.mock.calls.length === 1
      return okEnvelope()
    })
    mount()
    await redeem()
    expect(savedBeforeSend).toBe(true)
  })

  it('reuses the key after a network error and then uses it again until a verdict', async () => {
    fetch.mockRejectedValueOnce(new TypeError('Network request failed'))
    mount()
    await redeem()
    expect(lastControllerProps.redeemState).toMatchObject({ state: 'error', errorCode: 'network_error', canRetry: true })
    expect(ctx.emit).not.toHaveBeenCalled()

    fetch.mockResolvedValueOnce(okEnvelope({ replayed: true }))
    await redeem()
    expect(bodyOf(fetch.mock.calls[1]).idempotency_key).toBe(bodyOf(fetch.mock.calls[0]).idempotency_key)
    expect(lastControllerProps.redeemState.state).toBe('success')
  })

  it('reuses the key after a timeout', async () => {
    fetch.mockImplementationOnce((url, options) => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    }))
    mount({ requestTimeout: 20 })
    await redeem()
    expect(lastControllerProps.redeemState).toMatchObject({ state: 'error', errorCode: 'network_error', canRetry: true })

    fetch.mockResolvedValueOnce(okEnvelope())
    await redeem()
    expect(bodyOf(fetch.mock.calls[1]).idempotency_key).toBe(bodyOf(fetch.mock.calls[0]).idempotency_key)
  })

  it('reuses the key after an HTTP 5xx, with or without a readable body', async () => {
    fetch.mockResolvedValueOnce({ status: 502, json: async () => { throw new SyntaxError('Unexpected token <') } })
    mount()
    await redeem()
    expect(lastControllerProps.redeemState).toMatchObject({ state: 'error', errorCode: 'server_error', canRetry: true })

    fetch.mockResolvedValueOnce(refusal('redemption.something', 500))
    await redeem()
    expect(lastControllerProps.redeemState.canRetry).toBe(true)

    fetch.mockResolvedValueOnce(okEnvelope())
    await redeem()
    const keys = fetch.mock.calls.map(call => bodyOf(call).idempotency_key)
    expect(new Set(keys).size).toBe(1)
  })

  it('reuses the key after redemption.code_unavailable', async () => {
    fetch.mockResolvedValueOnce(refusal('redemption.code_unavailable', 503, 'Try again'))
    mount()
    await redeem()
    expect(lastControllerProps.redeemState).toMatchObject({
      state: 'error',
      errorCode: 'redemption.code_unavailable',
      error: ['Try again'],
      canRetry: true
    })
    fetch.mockResolvedValueOnce(okEnvelope())
    await redeem()
    expect(bodyOf(fetch.mock.calls[1]).idempotency_key).toBe(bodyOf(fetch.mock.calls[0]).idempotency_key)
  })

  it.each([
    ['wallet.insufficient_balance', 400],
    ['wallet.locked', 400],
    ['wallet.not_found', 400],
    ['wallet.disabled', 400],
    ['wallet.credit_point_disabled', 400],
    ['wallet.feature_disabled', 400],
    ['platform_product.not_found', 404],
    ['platform_product.not_redeemable', 400],
    ['platform_product.advanced_offers_required', 400],
    ['redemption.recipient_not_found', 400]
  ])('exposes %s and drops the key', async (code, status) => {
    fetch.mockResolvedValueOnce(refusal(code, status, 'Server message'))
    mount()
    await redeem()
    expect(lastControllerProps.redeemState).toMatchObject({
      state: 'error',
      errorCode: code,
      error: ['Server message'],
      canRetry: false
    })
    expect(ctx.emit).not.toHaveBeenCalled()

    fetch.mockResolvedValueOnce(okEnvelope())
    await redeem()
    expect(bodyOf(fetch.mock.calls[1]).idempotency_key).not.toBe(bodyOf(fetch.mock.calls[0]).idempotency_key)
  })

  it('uses a new key when the product, recipient or transferable changes', async () => {
    fetch.mockRejectedValue(new TypeError('offline'))
    mount()
    await redeem({ product })
    await redeem({ product: { id: 8 } })
    await redeem({ product, recipientEmail: 'a@b.co' })
    await redeem({ product, transferable: true })
    await redeem({ product, recipientEmail: ' A@B.co ' })
    const keys = fetch.mock.calls.map(call => bodyOf(call).idempotency_key)
    expect(new Set(keys.slice(0, 4)).size).toBe(4)
    expect(keys[4]).toBe(keys[2])
  })

  it('ignores a saved key older than 24 hours', async () => {
    fetch.mockRejectedValueOnce(new TypeError('offline'))
    mount()
    await redeem()
    const firstKey = bodyOf(fetch.mock.calls[0]).idempotency_key

    const realNow = Date.now
    Date.now = () => realNow() + 24 * 60 * 60 * 1000 + 1000
    try {
      fetch.mockResolvedValueOnce(okEnvelope())
      await redeem()
    } finally {
      Date.now = realNow
    }
    expect(bodyOf(fetch.mock.calls[1]).idempotency_key).not.toBe(firstKey)
  })

  it('does not submit twice while a request is running', async () => {
    let resolveFetch
    fetch.mockImplementationOnce(() => new Promise(resolve => { resolveFetch = resolve }))
    mount()
    let first, second
    act(() => {
      first = lastControllerProps.handleRedeem({ product })
      second = lastControllerProps.handleRedeem({ product })
    })
    await waitFor(() => expect(lastControllerProps.redeemState.loading).toBe(true))
    expect(fetch).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveFetch(okEnvelope())
      await Promise.all([first, second])
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(ctx.emit).toHaveBeenCalledTimes(1)
    expect(lastControllerProps.redeemState.state).toBe('success')
  })

  it('resets to idle', async () => {
    fetch.mockResolvedValueOnce(refusal('wallet.locked'))
    mount()
    await redeem()
    act(() => lastControllerProps.handleReset())
    expect(lastControllerProps.redeemState.state).toBe('idle')
  })

  it('redeems in both mode', async () => {
    ctx.configs = { wallet_credit_point_redemption_mode: { value: 'both' } }
    fetch.mockResolvedValue(okEnvelope())
    mount()
    expect(lastControllerProps.rewardsEnabled).toBe(true)
    await redeem()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([['cart'], [undefined]])('refuses without calling the API in %s mode', async (mode) => {
    ctx.configs = mode ? { wallet_credit_point_redemption_mode: { value: mode } } : {}
    mount()
    expect(lastControllerProps.rewardsEnabled).toBe(false)
    let result
    await act(async () => { result = await lastControllerProps.handleRedeem({ product }) })
    expect(fetch).not.toHaveBeenCalled()
    expect(result).toMatchObject({ error: true, errorCode: 'wallet.rewards_redemption_disabled' })
    expect(lastControllerProps.redeemState).toMatchObject({ state: 'error', errorCode: 'wallet.rewards_redemption_disabled', canRetry: false })
  })
})
