import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor } from '@testing-library/react'
import { renderController, lastControllerProps } from '../../../__tests__/helpers/renderController'

const cart = vi.hoisted(() => {
  const { createCartCheckoutTestContext } = require('../../../__tests__/helpers/cartCheckoutTestHelpers')
  return createCartCheckoutTestContext(vi)
})

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [{
    auth: true,
    user: { id: 8 },
    token: 'session-tok'
  }]
}))

vi.mock('../../../contexts/OrderContext', () => ({
  useOrder: () => [cart.mockOrderState, {}]
}))

vi.mock('../../../contexts/ApiContext', () => ({
  useApi: () => [cart.mockOrdering]
}))

vi.mock('../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => ({ getId: () => 'socket-14' })
}))

const cfg = vi.hoisted(() => ({ configs: {} }))
vi.mock('../../../contexts/ConfigContext', () => ({
  useConfig: () => [{ configs: cfg.configs }]
}))

import { MultiCartsPaymethodsAndWallets } from '../index'

describe('MultiCartsPaymethodsAndWallets', () => {
  const openCarts = [
    { uuid: 'cart-uuid-5', business_id: 5 },
    { uuid: 'cart-uuid-6', business_id: 6 }
  ]

  const withPointsWallet = () => {
    const base = global.fetch
    global.fetch = vi.fn(async (url, options = {}) => {
      if (url.includes('/users/8/wallets')) {
        return { json: async () => ({ error: false, result: [{ id: 3, type: 'cash' }, { id: 4, type: 'credit_point' }] }) }
      }
      if (url.includes('/cart_groups/group-uuid-1/prepare')) {
        return { json: async () => ({ error: false, result: { paymethods: [{ id: 1 }], wallets: [{ id: 3, type: 'cash' }, { id: 4, type: 'credit_point' }] } }) }
      }
      return base(url, options)
    })
  }
  const mount = () => renderController(MultiCartsPaymethodsAndWallets, {
    openCarts,
    cartUuid: 'group-uuid-1',
    loyaltyPlansState: { loading: false, result: [] }
  })

  beforeEach(() => {
    cart.reset()
    cfg.configs = {}
  })

  it.each(['cart', 'both', undefined])('keeps the points wallet in %s mode', async (mode) => {
    cfg.configs = mode ? { wallet_credit_point_redemption_mode: { value: mode } } : {}
    withPointsWallet()
    mount()
    await waitFor(() => {
      expect(lastControllerProps.walletsState.loading).toBe(false)
      expect(lastControllerProps.paymethodsAndWallets.loading).toBe(false)
    })
    expect(lastControllerProps.canPayWithPoints).toBe(true)
    expect(lastControllerProps.walletsState.result.map(wallet => wallet.type)).toEqual(['cash', 'credit_point'])
    expect(lastControllerProps.paymethodsAndWallets.wallets.map(wallet => wallet.type)).toEqual(['cash', 'credit_point'])
  })

  it('hides the points wallet from both lists in rewards mode, keeping cash', async () => {
    cfg.configs = { wallet_credit_point_redemption_mode: { value: 'rewards' } }
    withPointsWallet()
    mount()
    await waitFor(() => {
      expect(lastControllerProps.walletsState.loading).toBe(false)
      expect(lastControllerProps.paymethodsAndWallets.loading).toBe(false)
    })
    expect(lastControllerProps.canPayWithPoints).toBe(false)
    expect(lastControllerProps.walletsState.result.map(wallet => wallet.type)).toEqual(['cash'])
    expect(lastControllerProps.paymethodsAndWallets.wallets.map(wallet => wallet.type)).toEqual(['cash'])
  })

  it('loads paymethods and wallets for open carts', async () => {
    renderController(MultiCartsPaymethodsAndWallets, {
      openCarts,
      cartUuid: 'group-uuid-1',
      loyaltyPlansState: { loading: false, result: [] }
    })
    await waitFor(() => {
      expect(lastControllerProps.paymethodsAndWallets.loading).toBe(false)
    })
    expect(lastControllerProps.paymethodsAndWallets.paymethods).toHaveLength(1)
    expect(lastControllerProps.businessIds).toEqual([5, 6])
  })

  it('loads user wallets with cash redemption rate', async () => {
    renderController(MultiCartsPaymethodsAndWallets, {
      openCarts,
      cartUuid: 'group-uuid-1',
      loyaltyPlansState: { loading: false, result: [] }
    })
    await waitFor(() => {
      expect(lastControllerProps.walletsState.loading).toBe(false)
    })
    expect(lastControllerProps.walletsState.result[0].valid).toBe(true)
    expect(lastControllerProps.walletsState.result[0].redemption_rate).toBe(100)
  })
})
