import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor } from '@testing-library/react'
import { renderController, lastControllerProps } from '../../../__tests__/helpers/renderController'

const biz = vi.hoisted(() => {
  const h = require('../../../__tests__/helpers/businessDiscoveryTestHelpers')
  const api = h.createBusinessApiMocks(vi)
  const state = { citiesHidden: true }
  const reset = () => {
    state.citiesHidden = true
    vi.clearAllMocks()
    h.applyDefaultBusinessMockImplementations(vi, api)
    h.setupFetchMock(vi)
  }
  return {
    ...api,
    mockOrdering: h.buildBusinessMockOrdering(vi, api),
    mockSocket: h.createBusinessMockSocket(vi),
    state,
    reset,
    defaultOrderState: h.defaultOrderState
  }
})

vi.mock('../../../contexts/LanguageContext', () => ({
  useLanguage: () => [{ language: { code: 'en' } }, (key, fallback) => fallback || key]
}))

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [{
    auth: true,
    user: { id: 8 },
    token: 'session-tok'
  }, { refreshUserInfo: vi.fn() }]
}))

vi.mock('../../../contexts/OrderingThemeContext', () => ({
  useOrderingTheme: () => [{ theme: { business_listing_view: { components: { cities: { hidden: biz.state.citiesHidden } } } } }]
}))

vi.mock('../../../contexts/OrderContext', () => ({
  useOrder: () => [biz.defaultOrderState, { changeAddress: vi.fn() }]
}))

vi.mock('../../../contexts/ApiContext', () => ({
  useApi: () => [biz.mockOrdering]
}))

vi.mock('../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => biz.mockSocket
}))

import { BusinessSearchList } from '../index'

describe('BusinessSearchList', () => {
  beforeEach(() => biz.reset())

  it('loads brand list on mount', async () => {
    renderController(BusinessSearchList, { lazySearch: true })
    await waitFor(() => {
      expect(lastControllerProps.brandList.loading).toBe(false)
    })
    expect(lastControllerProps.brandList.brands).toHaveLength(1)
  })

  it('searches when term has at least three characters', async () => {
    renderController(BusinessSearchList, { lazySearch: true })
    lastControllerProps.handleChangeTermValue('burger')
    await waitFor(() => {
      expect(lastControllerProps.businessesSearchList.loading).toBe(false)
    })
    expect(lastControllerProps.termValue).toBe('burger')
    expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/search'), expect.any(Object))
  })

  it('toggles orderBy filter direction', async () => {
    renderController(BusinessSearchList, { lazySearch: true })
    lastControllerProps.handleChangeFilters('orderBy', 'distance')
    await waitFor(() => {
      expect(lastControllerProps.filters.orderBy).toBe('distance')
    })
    lastControllerProps.handleChangeFilters('orderBy', 'distance')
    await waitFor(() => {
      expect(lastControllerProps.filters.orderBy).toBe('-distance')
    })
  })

  it('updates business in search results', async () => {
    renderController(BusinessSearchList, { lazySearch: true })
    lastControllerProps.handleChangeTermValue('burger')
    await waitFor(() => expect(lastControllerProps.businessesSearchList.businesses).toHaveLength(1))
    lastControllerProps.handleUpdateBusinessList(2, { open: false })
    await waitFor(() => {
      expect(lastControllerProps.businessesSearchList.businesses[0].open).toBe(false)
    })
  })

  it('updates nested product data', async () => {
    renderController(BusinessSearchList, { lazySearch: true })
    lastControllerProps.handleChangeTermValue('burger')
    await waitFor(() => expect(lastControllerProps.businessesSearchList.businesses).toHaveLength(1))
    lastControllerProps.handleUpdateProducts(44, 9, 2, { name: 'Double Burger' })
    await waitFor(() => {
      const product = lastControllerProps.businessesSearchList.businesses[0].categories[0].products[0]
      expect(product.name).toBe('Double Burger')
    })
  })

  it('loads cities on mount when the cities component is visible', async () => {
    biz.state.citiesHidden = false
    renderController(BusinessSearchList, { lazySearch: true })
    await waitFor(() => {
      expect(lastControllerProps.citiesState.cities).toEqual([{ id: 1, name: 'NYC' }])
    })
    expect(lastControllerProps.citiesState.loading).toBe(false)
    expect(lastControllerProps.citiesState.error).toBe(null)
  })

  it('handles a network failure while loading cities', async () => {
    biz.state.citiesHidden = false
    const unhandled = []
    const onUnhandled = (reason) => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    const baseFetch = global.fetch
    global.fetch = vi.fn((url, options) => String(url).includes('/countries')
      ? Promise.reject(new TypeError('Network request failed'))
      : baseFetch(url, options))
    try {
      renderController(BusinessSearchList, { lazySearch: true })
      await waitFor(() => {
        expect(lastControllerProps.citiesState.error).toBe('Network request failed')
      })
      expect(lastControllerProps.citiesState.loading).toBe(false)
      expect(lastControllerProps.citiesState.cities).toEqual([])
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
