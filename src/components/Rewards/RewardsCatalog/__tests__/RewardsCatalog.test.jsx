import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor, act } from '@testing-library/react'
import { renderController, lastControllerProps } from '../../../../__tests__/helpers/renderController'

const ctx = vi.hoisted(() => ({ configs: {}, handlers: {} }))

vi.mock('../../../../contexts/EventContext', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useEvent: () => [{
      on: (name, handler) => { ctx.handlers[name] = handler },
      off: (name) => { delete ctx.handlers[name] },
      emit: vi.fn()
    }]
  }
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

import { RewardsCatalog } from '../index'

const stores = [{ id: 1, name: 'Pizza', slug: 'pizza' }]
const products = [
  { id: 1, type: 'coupon', enabled: true, points_price: 100, name: 'Coupon', businesses: stores },
  { id: 2, type: 'coupon', enabled: true, points_price: 50, name: 'All stores coupon', businesses: null },
  { id: 3, type: 'gift_card', enabled: true, points_price: 200, name: 'Gift card' },
  { id: 4, type: 'gift_card', enabled: true, points_price: null, price: 10, name: 'Money only' },
  { id: 5, type: 'gift_card', enabled: true, points_price: 0, name: 'Free?' },
  { id: 6, type: 'coupon', enabled: false, points_price: 10, name: 'Disabled' },
  { id: 7, type: 'product', enabled: true, points_price: 10, name: 'Other type' },
  { id: 8, type: 'gift_card', enabled: '0', points_price: 10, name: 'Disabled string' }
]

describe('RewardsCatalog', () => {
  let wallets
  let productsAnswer

  beforeEach(() => {
    ctx.handlers = {}
    ctx.configs = { advanced_offers_module: { value: '1' }, wallet_credit_point_redemption_mode: { value: 'both' } }
    wallets = [{ id: 1, type: 'cash', balance: 5 }, { id: 2, type: 'credit_point', balance: 120 }]
    productsAnswer = { error: false, result: products }
    global.fetch = vi.fn(async (url) => {
      if (url.includes('/platform_products')) return { json: async () => productsAnswer }
      if (url.includes('/users/8/wallets')) return { json: async () => ({ error: false, result: wallets }) }
      return { json: async () => ({ error: false, result: [] }) }
    })
  })

  it('keeps enabled coupons and gift cards with points_price > 0', async () => {
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.products.map(product => product.id)).toEqual([1, 2, 3])
    expect(global.fetch.mock.calls.some(([url]) => url === 'https://api.test/platform_products?page=1&page_size=50')).toBe(true)
  })

  it('reads every page of the catalogue', async () => {
    global.fetch = vi.fn(async (url) => {
      if (url.includes('/platform_products?page=1&')) return { json: async () => ({ error: false, result: [products[0]], pagination: { current_page: 1, total_pages: 2 } }) }
      if (url.includes('/platform_products?page=2&')) return { json: async () => ({ error: false, result: [products[1]], pagination: { current_page: 2, total_pages: 2 } }) }
      if (url.includes('/users/8/wallets')) return { json: async () => ({ error: false, result: wallets }) }
      return { json: async () => ({ error: false, result: [] }) }
    })
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.products.map(product => product.id)).toEqual([1, 2])
    expect(global.fetch.mock.calls.filter(([url]) => url.includes('/platform_products')).length).toBe(2)
  })

  it('passes businesses through as the API sends them', async () => {
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    const [withStores, allStores] = lastControllerProps.products
    expect(withStores.businesses).toBe(products[0].businesses)
    expect(allStores.businesses).toBeNull()
  })

  it.each([
    ['is off', { advanced_offers_module: { value: '0' } }],
    ['is missing', {}]
  ])('drops coupons when advanced_offers_module %s', async (_, configs) => {
    ctx.configs = { ...configs, wallet_credit_point_redemption_mode: { value: 'both' } }
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.products.map(product => product.id)).toEqual([3])
  })

  it('exposes the credit_point balance', async () => {
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.walletLoading).toBe(false))
    expect(lastControllerProps.balance).toBe(120)
    expect(lastControllerProps.pointsWallet.id).toBe(2)
  })

  it('has a zero balance without a points wallet', async () => {
    wallets = [{ id: 1, type: 'cash', balance: 5 }]
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.walletLoading).toBe(false))
    expect(lastControllerProps.balance).toBe(0)
    expect(lastControllerProps.pointsWallet).toBeNull()
  })

  it('exposes the API error and an empty list', async () => {
    productsAnswer = { error: true, result: ['Nope'] }
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.error).toEqual(['Nope'])
    expect(lastControllerProps.products).toEqual([])
  })

  it('exposes a network error', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'))
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.error).toEqual(['offline'])
  })

  it('reload fetches products and wallets again', async () => {
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    const before = global.fetch.mock.calls.length
    productsAnswer = { error: false, result: [products[2]] }
    await act(async () => { await lastControllerProps.reload() })
    expect(global.fetch.mock.calls.length).toBe(before + 2)
    expect(lastControllerProps.products.map(product => product.id)).toEqual([3])
  })

  it('refreshes the balance when a product is redeemed', async () => {
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.balance).toBe(120))
    wallets = [{ id: 2, type: 'credit_point', balance: 20 }]
    await act(async () => { ctx.handlers.platform_product_redeemed() })
    await waitFor(() => expect(lastControllerProps.balance).toBe(20))
  })

  it.each(['rewards', 'both'])('requests the catalogue in %s mode', async (mode) => {
    ctx.configs = { ...ctx.configs, wallet_credit_point_redemption_mode: { value: mode } }
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.rewardsEnabled).toBe(true)
    expect(lastControllerProps.products.map(product => product.id)).toEqual([1, 2, 3])
  })

  it.each([['cart'], [undefined]])('does not request the catalogue in %s mode, but reads the balance', async (mode) => {
    ctx.configs = mode ? { wallet_credit_point_redemption_mode: { value: mode } } : {}
    renderController(RewardsCatalog)
    await waitFor(() => expect(lastControllerProps.walletLoading).toBe(false))
    expect(lastControllerProps.rewardsEnabled).toBe(false)
    expect(lastControllerProps.products).toEqual([])
    expect(lastControllerProps.loading).toBe(false)
    expect(lastControllerProps.error).toBeNull()
    expect(lastControllerProps.balance).toBe(120)
    expect(global.fetch.mock.calls.some(([url]) => url.includes('/platform_products'))).toBe(false)
    await act(async () => { await lastControllerProps.reload() })
    expect(global.fetch.mock.calls.some(([url]) => url.includes('/platform_products'))).toBe(false)
  })
})
