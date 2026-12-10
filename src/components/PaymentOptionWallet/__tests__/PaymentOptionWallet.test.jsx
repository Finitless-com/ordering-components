import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor } from '@testing-library/react'
import { renderController, lastControllerProps } from '../../../__tests__/helpers/renderController'

const pay = vi.hoisted(() => {
  const { createPaymentTestContext } = require('../../../__tests__/helpers/paymentTestHelpers')
  return createPaymentTestContext(vi)
})

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [{
    auth: true,
    loading: false,
    user: { id: 8, name: 'Test User' },
    token: 'session-tok',
    device_code: null
  }]
}))

vi.mock('../../../contexts/OrderContext', () => ({
  useOrder: () => [pay.mockOrderState, {
    setStateValues: pay.mockSetStateValues
  }]
}))

vi.mock('../../../contexts/ApiContext', () => ({
  useApi: () => [pay.mockOrdering]
}))

vi.mock('../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => ({ getId: () => 'socket-15' })
}))

const cfg = vi.hoisted(() => ({ configs: {} }))
vi.mock('../../../contexts/ConfigContext', () => ({
  useConfig: () => [{ configs: cfg.configs }]
}))

import { PaymentOptionWallet } from '../index'

describe('PaymentOptionWallet', () => {
  const cart = { business_id: 5, uuid: 'cart-uuid-5' }

  const pointsMode = (value) => ({ wallet_credit_point_redemption_mode: { value } })
  const withPointsWallet = () => {
    const base = global.fetch
    global.fetch = vi.fn(async (url, options = {}) => {
      if (url.includes('/users/8/wallets') && (options.method ?? 'GET') === 'GET') {
        return { json: async () => ({ error: false, result: [{ id: 3, type: 'cash' }, { id: 4, type: 'credit_point' }] }) }
      }
      return base(url, options)
    })
  }

  beforeEach(() => {
    pay.reset()
    cfg.configs = {}
  })

  it.each(['cart', 'both', undefined])('lists and applies the points wallet in %s mode', async (mode) => {
    cfg.configs = mode ? pointsMode(mode) : {}
    withPointsWallet()
    renderController(PaymentOptionWallet, { cart, loyaltyPlansState: { loading: false, result: [] } })
    await waitFor(() => expect(lastControllerProps.walletsState.loading).toBe(false))
    expect(lastControllerProps.canPayWithPoints).toBe(true)
    expect(lastControllerProps.walletsState.result.map(wallet => wallet.type)).toEqual(['cash', 'credit_point'])
    await lastControllerProps.selectWallet({ id: 4, type: 'credit_point' })
    expect(global.fetch).toHaveBeenCalledWith('https://api.test/carts/cart-uuid-5/wallets', expect.objectContaining({ method: 'POST' }))
  })

  it('hides the points wallet and never applies it in rewards mode, keeping cash', async () => {
    cfg.configs = pointsMode('rewards')
    withPointsWallet()
    renderController(PaymentOptionWallet, { cart, loyaltyPlansState: { loading: false, result: [] } })
    await waitFor(() => expect(lastControllerProps.walletsState.loading).toBe(false))
    expect(lastControllerProps.canPayWithPoints).toBe(false)
    expect(lastControllerProps.walletsState.result.map(wallet => wallet.type)).toEqual(['cash'])
    await lastControllerProps.selectWallet({ id: 4, type: 'credit_point' })
    expect(global.fetch.mock.calls.some(([url, options]) => url.includes('/carts/') && options?.method === 'POST')).toBe(false)
    await lastControllerProps.selectWallet({ id: 3, type: 'cash' })
    expect(global.fetch).toHaveBeenCalledWith('https://api.test/carts/cart-uuid-5/wallets', expect.objectContaining({ method: 'POST' }))
  })

  it('loads wallets with cash redemption rate', async () => {
    renderController(PaymentOptionWallet, {
      cart,
      loyaltyPlansState: { loading: false, result: [] }
    })
    await waitFor(() => {
      expect(lastControllerProps.walletsState.loading).toBe(false)
    })
    expect(lastControllerProps.walletsState.result[0].redemption_rate).toBe(100)
  })

  it('applies and removes wallet on cart', async () => {
    renderController(PaymentOptionWallet, {
      cart,
      loyaltyPlansState: { loading: false, result: [] }
    })
    await waitFor(() => expect(lastControllerProps.walletsState.result).toHaveLength(1))
    await lastControllerProps.selectWallet({ id: 3 })
    await waitFor(() => {
      expect(lastControllerProps.loading).toBe(false)
    })
    expect(pay.mockSetStateValues).toHaveBeenCalled()
    await lastControllerProps.deletetWalletSelected({ id: 3 })
    expect(global.fetch).toHaveBeenCalledWith(
      'https://api.test/carts/cart-uuid-5/wallets/3',
      expect.objectContaining({ method: 'DELETE' })
    )
  })
})
