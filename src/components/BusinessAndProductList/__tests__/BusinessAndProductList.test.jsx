import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { ControllerUI, renderController, lastControllerProps } from '../../../__tests__/helpers/renderController'
import { EventProvider } from '../../../contexts/EventContext'
import { BusinessAndProductList } from '../index'

const menu = vi.hoisted(() => {
  const h = require('../../../__tests__/helpers/menuListingTestHelpers')
  const api = h.createMenuListingApiMocks(vi)
  const mockShowToast = vi.fn()
  const mockCaptureReferral = vi.fn()
  const reset = () => {
    vi.clearAllMocks()
    h.applyDefaultMenuListingMockImplementations(vi, api)
    h.setupMenuListingFetchMock(vi)
  }
  return {
    ...api,
    mockOrdering: h.buildMenuListingMockOrdering(vi, api),
    mockShowToast,
    mockCaptureReferral,
    reset,
    defaultOrderState: h.defaultOrderState,
    sampleBusinessWithSubs: h.sampleBusinessWithSubs,
    lazyBusiness: h.lazyBusiness,
    sampleProducts: h.sampleProducts
  }
})

const studentHookState = vi.hoisted(() => ({ studentId: null }))

vi.mock('../../../hooks/useSelectedStudent', () => ({
  useSelectedStudent: () => ({ studentId: studentHookState.studentId, setStudentId: vi.fn() })
}))

vi.mock('../../../contexts/LanguageContext', () => ({
  useLanguage: () => [{ loading: false, language: { code: 'en' } }, (key, fallback) => fallback || key]
}))

vi.mock('../../../contexts/ToastContext', () => ({
  useToast: () => [[], { showToast: menu.mockShowToast }],
  ToastType: { error: 'error', success: 'success' }
}))

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [{
    auth: true,
    user: { id: 8 },
    token: 'session-tok'
  }]
}))

vi.mock('../../../contexts/CustomerContext', () => ({
  useCustomer: () => [{ user: { id: 12 } }]
}))

vi.mock('../../../contexts/ConfigContext', () => ({
  useConfig: () => [{
    configs: {
      use_parent_category: { value: '0' }
    }
  }]
}))

vi.mock('../../../contexts/OrderContext', () => ({
  useOrder: () => [menu.defaultOrderState, { removeProduct: vi.fn(), captureReferral: menu.mockCaptureReferral }]
}))

vi.mock('../../../contexts/ApiContext', () => ({
  useApi: () => [menu.mockOrdering]
}))

vi.mock('../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => ({ getId: () => 'socket-12' })
}))

describe('BusinessAndProductList', () => {
  const baseProps = {
    slug: 'taco-shop',
    ordering: menu.mockOrdering,
    businessProps: ['id', 'name', 'categories', 'slug'],
    avoidBusinessLoading: false
  }

  const defaultBusinessesImpl = menu.mockOrdering.businesses.getMockImplementation()

  beforeEach(() => {
    studentHookState.studentId = null
    menu.reset()
    menu.mockOrdering.businesses.mockImplementation(defaultBusinessesImpl)
  })

  it('loads business and exposes product list handlers', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => {
      expect(lastControllerProps.businessState.loading).toBe(false)
    })
    expect(lastControllerProps.businessState.business.name).toBe('Taco Shop')
    expect(typeof lastControllerProps.handleChangeSearch).toBe('function')
    expect(typeof lastControllerProps.handleChangeCategory).toBe('function')
  })

  it('reports the loaded store as the one the visit opened', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    expect(menu.mockCaptureReferral).toHaveBeenCalledWith(lastControllerProps.businessState.business.id)
  })

  it('filters products when search changes', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    await waitFor(() => expect(lastControllerProps.categoryState.loading).toBe(false))
    lastControllerProps.handleChangeSearch('burger')
    await waitFor(() => {
      expect(lastControllerProps.searchValue).toBe('burger')
    })
  })

  it('updates products in local state', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    await waitFor(() => expect(lastControllerProps.categoryState.products?.length).toBeGreaterThan(0))
    lastControllerProps.handleUpdateProducts(10, { name: 'Double Burger' })
    await waitFor(() => {
      const updated = lastControllerProps.categoryState.products.find((p) => p.id === 10)
      expect(updated?.name).toBe('Double Burger')
    })
  })

  it('sorts products when sort option changes', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    await waitFor(() => expect(lastControllerProps.categoryState.products?.length).toBeGreaterThan(0))
    lastControllerProps.handleChangeSortBy('a-z')
    await waitFor(() => {
      expect(lastControllerProps.sortByValue).toBe('a-z')
    })
  })

  it('adds business to favorites', async () => {
    const onChangeBusinessSelected = vi.fn()
    renderController(BusinessAndProductList, {
      ...baseProps,
      onChangeBusinessSelected
    })
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    await lastControllerProps.handleFavoriteBusiness(true)
    await waitFor(() => {
      expect(lastControllerProps.businessState.business.favorite).toBe(true)
    })
    expect(menu.mockShowToast).toHaveBeenCalled()
  })

  it('toggles subcategory sections when a parent category is selected', async () => {
    menu.mockBusinessGet.mockResolvedValue({
      content: { error: false, result: menu.sampleBusinessWithSubs }
    })
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    const parentCategory = lastControllerProps.businessState.business.categories[0]
    lastControllerProps.handleChangeCategory(parentCategory)
    await waitFor(() => {
      expect(lastControllerProps.openCategories).toContain(2)
    })
    lastControllerProps.handleChangeCategory(parentCategory)
    await waitFor(() => {
      expect(lastControllerProps.openCategories).not.toContain(2)
    })
  })

  it('loads featured products when featured category is selected', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    lastControllerProps.handleChangeCategory({ id: 'featured', name: 'Featured' })
    await waitFor(() => {
      expect(lastControllerProps.categorySelected.id).toBe('featured')
    })
    await waitFor(() => {
      expect(lastControllerProps.categoryState.products?.length).toBeGreaterThan(0)
    })
  })

  it('applies price and menu filters', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    lastControllerProps.handleChangePriceFilterValues('min', '5')
    lastControllerProps.handleChangeFilterByMenus(1)
    await waitFor(() => {
      expect(lastControllerProps.priceFilterValues.min).toBe('5')
      expect(lastControllerProps.filterByMenus).toBe(1)
    })
  })

  it('updates store product and category from dashboard actions', async () => {
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    await waitFor(() => expect(lastControllerProps.categoryState.products?.length).toBeGreaterThan(0))
    await lastControllerProps.updateStoreProduct(1, 10, { enabled: false })
    await lastControllerProps.updateStoreCategory(1, { enabled: false })
    await waitFor(() => {
      expect(menu.mockProductSave).toHaveBeenCalled()
      expect(menu.mockCategorySave).toHaveBeenCalled()
    })
  })

  it('loads products lazily when business recommends lazy loading', async () => {
    menu.mockBusinessGet.mockResolvedValue({
      content: { error: false, result: menu.lazyBusiness }
    })
    menu.mockCategoriesGet.mockResolvedValue({
      content: {
        error: false,
        result: [{ id: 1, name: 'Mains', products: menu.sampleProducts }],
        pagination: { current_page: 1, page_size: 20, total_pages: 1, total: 2 }
      }
    })
    renderController(BusinessAndProductList, baseProps)
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    await waitFor(() => {
      expect(lastControllerProps.categoryState.loading).toBe(false)
    })
    expect(menu.mockCategoriesGet).toHaveBeenCalled()
  })

  it('skips product loading when notLoadProducts is enabled', async () => {
    renderController(BusinessAndProductList, { ...baseProps, notLoadProducts: true })
    await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
    await waitFor(() => {
      expect(lastControllerProps.categoryState.loading).toBe(false)
    })
  })

  describe('showMenuWhenClosed', () => {
    const closedBusiness = { id: 5, slug: 'taco-shop', name: 'Taco Shop', open: false, categories: [] }
    const reopenedBusiness = {
      id: 5,
      slug: 'taco-shop',
      name: 'Taco Shop',
      open: true,
      categories: [{ id: 1, name: 'Mains', products: menu.sampleProducts, subcategories: [] }]
    }

    // All params calls recorded on the business-by-slug chain, in request order
    const getBusinessRequestParamsCalls = () => {
      const { calls, results } = menu.mockOrdering.businesses.mock
      const paramsCalls = []
      calls.forEach(([arg], i) => {
        if (arg === baseProps.slug) {
          paramsCalls.push(...results[i].value.parameters.mock.calls.map((call) => call[0]))
        }
      })
      return paramsCalls
    }

    // Renders the controller directly (bypassing lastControllerProps) so we can inspect every
    // intermediate render, not just the last one, and prove loading never flips to false early
    const renderWithProbe = (props) => {
      const renders = []
      const ProbeUI = (probeProps) => {
        renders.push({
          loading: probeProps.businessState.loading,
          business: probeProps.businessState.business,
          businessCallCount: menu.mockBusinessGet.mock.calls.length
        })
        return null
      }
      render(
        <EventProvider>
          <BusinessAndProductList UIComponent={ProbeUI} {...props} />
        </EventProvider>
      )
      return renders
    }

    afterEach(() => {
      delete menu.defaultOrderState.options.moment
    })

    it('retries with ignore_menu_schedule when true, ASAP and the business answers closed, without ever exposing the empty first result', async () => {
      menu.mockBusinessGet
        .mockResolvedValueOnce({ content: { error: false, result: closedBusiness } })
        .mockResolvedValueOnce({ content: { error: false, result: reopenedBusiness } })
      const renders = renderWithProbe({ ...baseProps, showMenuWhenClosed: true })

      await waitFor(() => expect(renders[renders.length - 1].loading).toBe(false))

      expect(menu.mockBusinessGet).toHaveBeenCalledTimes(2)
      const paramsCalls = getBusinessRequestParamsCalls()
      expect(paramsCalls).toHaveLength(2)
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
      expect(paramsCalls[1].ignore_menu_schedule).toBe(1)

      // the final render must carry the retried (open) business, never the closed one
      const lastRender = renders[renders.length - 1]
      expect(lastRender.business.open).toBe(true)
      expect(lastRender.business.categories).toHaveLength(1)

      // no render reported loading:false before the second request had already happened
      const prematureFalseRender = renders.find((r) => r.loading === false && r.businessCallCount < 2)
      expect(prematureFalseRender).toBeUndefined()
    })

    it('sends a single request without ignore_menu_schedule when true, ASAP and the business is open', async () => {
      const openBusiness = { id: 5, slug: 'taco-shop', name: 'Taco Shop', open: true, categories: [] }
      menu.mockBusinessGet.mockResolvedValueOnce({ content: { error: false, result: openBusiness } })
      const renders = renderWithProbe({ ...baseProps, showMenuWhenClosed: true })

      await waitFor(() => expect(renders[renders.length - 1].loading).toBe(false))

      expect(menu.mockBusinessGet).toHaveBeenCalledTimes(1)
      const paramsCalls = getBusinessRequestParamsCalls()
      expect(paramsCalls).toHaveLength(1)
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
    })

    it('sends a single request with timestamp and no ignore_menu_schedule when a valid moment is set', async () => {
      menu.defaultOrderState.options.moment = '2026-01-01 10:00:00'
      const renders = renderWithProbe({ ...baseProps, showMenuWhenClosed: true })

      await waitFor(() => expect(renders[renders.length - 1].loading).toBe(false))

      expect(menu.mockBusinessGet).toHaveBeenCalledTimes(1)
      const paramsCalls = getBusinessRequestParamsCalls()
      expect(paramsCalls).toHaveLength(1)
      expect(typeof paramsCalls[0].timestamp).toBe('number')
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
    })

    it('sends a single request without ignore_menu_schedule when the prop is absent, even if the business is closed', async () => {
      menu.mockBusinessGet.mockResolvedValueOnce({ content: { error: false, result: closedBusiness } })
      const renders = renderWithProbe(baseProps)

      await waitFor(() => expect(renders[renders.length - 1].loading).toBe(false))

      expect(menu.mockBusinessGet).toHaveBeenCalledTimes(1)
      const paramsCalls = getBusinessRequestParamsCalls()
      expect(paramsCalls).toHaveLength(1)
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
    })

    it('still retries with ignore_menu_schedule when the first response errored and a student retry corrected it to closed', async () => {
      studentHookState.studentId = 99
      menu.mockBusinessGet
        .mockResolvedValueOnce({ content: { error: true, result: 'Invalid student_id for this business' } })
        .mockResolvedValueOnce({ content: { error: false, result: closedBusiness } })
        .mockResolvedValueOnce({ content: { error: false, result: reopenedBusiness } })

      // getBusiness mutates (deletes student_id/version from) and reuses the same parameters
      // object across the student retry and the closed retry, so mock.calls would only show
      // its final, mutated state; snapshot each call's params eagerly instead.
      const paramsCalls = []
      const originalBusinesses = menu.mockOrdering.businesses.getMockImplementation()
      menu.mockOrdering.businesses.mockImplementation((ref) => {
        const api = originalBusinesses(ref)
        const originalParameters = api.parameters
        api.parameters = vi.fn((p) => {
          if (ref === baseProps.slug) paramsCalls.push({ ...p })
          return originalParameters.call(api, p)
        })
        return api
      })

      const renders = renderWithProbe({ ...baseProps, showMenuWhenClosed: true })

      await waitFor(() => expect(renders[renders.length - 1].loading).toBe(false))

      expect(menu.mockBusinessGet).toHaveBeenCalledTimes(3)
      expect(paramsCalls).toHaveLength(3)
      expect(paramsCalls[0].student_id).toBe(99)
      expect(paramsCalls[1].student_id).toBeUndefined()
      expect(paramsCalls[2].ignore_menu_schedule).toBe(1)

      // the third (ignore_menu_schedule) request's result is what reaches the UI, not the closed student-retry result
      const lastRender = renders[renders.length - 1]
      expect(lastRender.business.open).toBe(true)
      expect(lastRender.business.categories).toHaveLength(1)
    })
  })

  describe('getProduct showMenuWhenClosed', () => {
    // All params passed to .parameters() on the products() endpoint of every businesses(<businessId>) call
    const getProductRequestParamsCalls = (businessId) => {
      const { calls, results } = menu.mockOrdering.businesses.mock
      const paramsCalls = []
      calls.forEach(([arg], i) => {
        if (arg === businessId) {
          results[i].value.categories.mock.results.forEach((catResult) => {
            catResult.value.products.mock.results.forEach((prodResult) => {
              paramsCalls.push(...prodResult.value.parameters.mock.calls.map((call) => call[0]))
            })
          })
        }
      })
      return paramsCalls
    }

    afterEach(() => {
      delete menu.defaultOrderState.options.moment
    })

    it('adds ignore_menu_schedule when the business is known closed, ASAP, and the prop is set', async () => {
      const closedBusiness = { id: 5, slug: 'taco-shop', name: 'Taco Shop', open: false, categories: [] }
      menu.mockBusinessGet.mockResolvedValue({ content: { error: false, result: closedBusiness } })
      renderController(BusinessAndProductList, { ...baseProps, categoryId: 1, productId: 10, isInitialRender: true, showMenuWhenClosed: true })

      await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
      await waitFor(() => expect(lastControllerProps.productModal.product?.id).toBe(10))

      const paramsCalls = getProductRequestParamsCalls(5)
      expect(paramsCalls).toHaveLength(1)
      expect(paramsCalls[0].ignore_menu_schedule).toBe(1)
    })

    it('does not re-request a deep-linked product when a menu reload loses its business', async () => {
      const available = { id: 5, slug: 'taco-shop', name: 'Taco Shop', open: true, categories: [] }
      menu.mockBusinessGet.mockResolvedValue({ content: { error: false, result: available } })
      const props = { ...baseProps, categoryId: 1, productId: 10, isInitialRender: true }
      const view = renderController(BusinessAndProductList, props)
      await waitFor(() => expect(lastControllerProps.productModal.product?.id).toBe(10))
      const productRequests = getProductRequestParamsCalls(5).length

      menu.mockBusinessGet.mockResolvedValue({ content: { error: false, result: null } })
      menu.defaultOrderState.options.moment = '2026-01-01 10:00:00'
      view.rerender(<EventProvider><BusinessAndProductList UIComponent={ControllerUI} {...props} /></EventProvider>)

      await waitFor(() => expect(lastControllerProps.businessState.business).toBeNull())
      expect(getProductRequestParamsCalls(5)).toHaveLength(productRequests)
      expect(lastControllerProps.productModal.error).toBeNull()

      const product = { businessId: 6, categoryId: 1, id: 10 }
      view.rerender(<EventProvider><BusinessAndProductList UIComponent={ControllerUI} {...props} product={product} /></EventProvider>)
      await waitFor(() => expect(getProductRequestParamsCalls(6)).toHaveLength(1))
    })

    it('does not add ignore_menu_schedule when the business is open', async () => {
      const openBusiness = { id: 5, slug: 'taco-shop', name: 'Taco Shop', open: true, categories: [] }
      menu.mockBusinessGet.mockResolvedValue({ content: { error: false, result: openBusiness } })
      renderController(BusinessAndProductList, { ...baseProps, categoryId: 1, productId: 10, isInitialRender: true, showMenuWhenClosed: true })

      await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
      await waitFor(() => expect(lastControllerProps.productModal.product?.id).toBe(10))

      const paramsCalls = getProductRequestParamsCalls(5)
      expect(paramsCalls).toHaveLength(1)
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
    })

    it('sends timestamp and no ignore_menu_schedule when a valid moment is set, even if the business is closed', async () => {
      menu.defaultOrderState.options.moment = '2026-01-01 10:00:00'
      const closedBusiness = { id: 5, slug: 'taco-shop', name: 'Taco Shop', open: false, categories: [] }
      menu.mockBusinessGet.mockResolvedValue({ content: { error: false, result: closedBusiness } })
      renderController(BusinessAndProductList, { ...baseProps, categoryId: 1, productId: 10, isInitialRender: true, showMenuWhenClosed: true })

      await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
      await waitFor(() => expect(lastControllerProps.productModal.product?.id).toBe(10))

      const paramsCalls = getProductRequestParamsCalls(5)
      expect(paramsCalls).toHaveLength(1)
      expect(typeof paramsCalls[0].timestamp).toBe('number')
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
    })

    it('does not add ignore_menu_schedule when the prop is absent, even if the business is closed', async () => {
      const closedBusiness = { id: 5, slug: 'taco-shop', name: 'Taco Shop', open: false, categories: [] }
      menu.mockBusinessGet.mockResolvedValue({ content: { error: false, result: closedBusiness } })
      renderController(BusinessAndProductList, { ...baseProps, categoryId: 1, productId: 10, isInitialRender: true })

      await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
      await waitFor(() => expect(lastControllerProps.productModal.product?.id).toBe(10))

      const paramsCalls = getProductRequestParamsCalls(5)
      expect(paramsCalls).toHaveLength(1)
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
    })

    it('retries with ignore_menu_schedule only after the first request errors, when the business is not known yet (props.product route)', async () => {
      menu.mockProductGet
        .mockResolvedValueOnce({ content: { error: true, result: 'Product does not exist' } })
        .mockResolvedValueOnce({ content: { error: false, result: { id: 10, name: 'Burger', extras: [] } } })

      renderController(BusinessAndProductList, {
        ...baseProps,
        slug: undefined,
        isSlugRequired: true,
        showMenuWhenClosed: true,
        product: { businessId: 5, categoryId: 1, id: 10 }
      })

      await waitFor(() => expect(lastControllerProps.productModal.loading).toBe(false))

      const paramsCalls = getProductRequestParamsCalls(5)
      expect(paramsCalls).toHaveLength(2)
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
      expect(paramsCalls[1].ignore_menu_schedule).toBe(1)
      expect(lastControllerProps.productModal.product?.id).toBe(10)
      expect(lastControllerProps.notFound).toBeFalsy()
    })

    it('keeps a text error, never the browser event, when the product request fails at the network', async () => {
      menu.mockProductGet.mockRejectedValueOnce(new window.ProgressEvent('error'))
      renderController(BusinessAndProductList, { ...baseProps, slug: undefined, isSlugRequired: true, product: { businessId: 5, categoryId: 1, id: 10 } })

      await waitFor(() => expect(lastControllerProps.productModal.loading).toBe(false))
      expect(lastControllerProps.productModal.error).toEqual(['Network error'])
      expect(lastControllerProps.productModal.product).toBeNull()
    })

    it('keeps the message of a product request that fails with an Error', async () => {
      menu.mockProductGet.mockRejectedValueOnce(new Error('Request timed out'))
      renderController(BusinessAndProductList, { ...baseProps, slug: undefined, isSlugRequired: true, product: { businessId: 5, categoryId: 1, id: 10 } })

      await waitFor(() => expect(lastControllerProps.productModal.loading).toBe(false))
      expect(lastControllerProps.productModal.error).toEqual(['Request timed out'])
    })
  })

  describe('isApp lazy product loading reads the fresh business', () => {
    // All params passed to .parameters() on every businesses(<numeric id>) call, in request order
    const getLazyFetchParamsCalls = () => {
      const { calls, results } = menu.mockOrdering.businesses.mock
      const paramsCalls = []
      calls.forEach(([arg], i) => {
        if (arg !== baseProps.slug) {
          results[i].value.categories.mock.results.forEach((catResult) => {
            paramsCalls.push(...catResult.value.parameters.mock.calls.map((call) => call[0]))
          })
        }
      })
      return paramsCalls
    }

    afterEach(() => {
      delete menu.defaultOrderState.options.moment
    })

    it('adds ignore_menu_schedule to the lazy products request made before setBusinessState commits, when the business is closed', async () => {
      const closedLazyBusiness = { ...menu.lazyBusiness, open: false }
      menu.mockBusinessGet
        .mockResolvedValueOnce({ content: { error: false, result: closedLazyBusiness } })
        .mockResolvedValueOnce({ content: { error: false, result: closedLazyBusiness } })

      renderController(BusinessAndProductList, { ...baseProps, isApp: true, showMenuWhenClosed: true })

      await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
      await waitFor(() => expect(lastControllerProps.categoryState.loading).toBe(false))

      const paramsCalls = getLazyFetchParamsCalls()
      expect(paramsCalls.length).toBeGreaterThan(0)
      // the first lazy fetch is the one isApp triggers from inside getBusiness, before setBusinessState commits
      expect(paramsCalls[0].ignore_menu_schedule).toBe(1)
    })

    it('does not add ignore_menu_schedule to the lazy products request when the business is open', async () => {
      const openLazyBusiness = { ...menu.lazyBusiness, open: true }
      menu.mockBusinessGet.mockResolvedValueOnce({ content: { error: false, result: openLazyBusiness } })

      renderController(BusinessAndProductList, { ...baseProps, isApp: true, showMenuWhenClosed: true })

      await waitFor(() => expect(lastControllerProps.businessState.loading).toBe(false))
      await waitFor(() => expect(lastControllerProps.categoryState.loading).toBe(false))

      const paramsCalls = getLazyFetchParamsCalls()
      expect(paramsCalls.length).toBeGreaterThan(0)
      expect(paramsCalls[0].ignore_menu_schedule).toBeUndefined()
    })
  })
})
