import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, waitFor } from '@testing-library/react'
import { renderController, lastControllerProps } from '../../../__tests__/helpers/renderController'

const cart = vi.hoisted(() => {
  const { createCartCheckoutTestContext } = require('../../../__tests__/helpers/cartCheckoutTestHelpers')
  return createCartCheckoutTestContext(vi)
})

vi.mock('../../../contexts/LanguageContext', () => ({
  useLanguage: () => [{ loading: false, language: { code: 'en' } }, (key, fallback) => fallback || key]
}))

vi.mock('../../../contexts/ToastContext', () => ({
  useToast: () => [[], { showToast: cart.mockShowToast }],
  ToastType: { error: 'error', success: 'success', info: 'info' }
}))

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [{
    auth: true,
    user: { id: 8 },
    token: 'session-tok'
  }]
}))

vi.mock('../../../contexts/OrderContext', () => ({
  useOrder: () => [cart.mockOrderState, {
    placeMultiCarts: cart.mockPlaceMultiCarts,
    setAlert: mockSetAlert
  }]
}))

vi.mock('../../../contexts/ApiContext', () => ({
  useApi: () => [cart.mockOrdering]
}))

vi.mock('../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => ({ getId: () => 'socket-14' })
}))

const mockSetAlert = vi.hoisted(() => vi.fn())

const referral = vi.hoisted(() => ({
  getReferralCode: vi.fn(),
  consumeReferralCode: vi.fn()
}))

vi.mock('../../../contexts/ReferralContext', () => ({
  useReferral: () => [{ referralCode: null }, {
    getReferralCode: referral.getReferralCode,
    consumeReferralCode: referral.consumeReferralCode
  }]
}))

const cfg = vi.hoisted(() => ({ configs: {} }))
vi.mock('../../../contexts/ConfigContext', () => ({
  useConfig: () => [{ configs: cfg.configs }]
}))

import { MultiCheckout } from '../index'

describe('MultiCheckout', () => {
  beforeEach(() => {
    cart.reset()
    cfg.configs = {}
    referral.getReferralCode.mockResolvedValue(null)
    referral.consumeReferralCode.mockResolvedValue(undefined)
  })

  it('loads cart group on mount', async () => {
    renderController(MultiCheckout, { cartUuid: 'group-uuid-1' })
    await waitFor(() => {
      expect(lastControllerProps.cartGroup.result?.uuid).toBe('group-uuid-1')
    })
    expect(lastControllerProps.totalCartsPrice).toBe(40)
  })

  it('selects paymethod for group checkout', async () => {
    renderController(MultiCheckout, { cartUuid: 'group-uuid-1' })
    await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    lastControllerProps.handleSelectPaymethod({ id: 4, gateway: 'cash', paymethod_data: { token: 'abc' } })
    await waitFor(() => {
      expect(lastControllerProps.paymethodSelected.id).toBe(4)
    })
  })

  it('does not treat Apple Pay as placed when confirmPayment fails', async () => {
    cart.mockPlaceMultiCarts.mockResolvedValue({
      error: false,
      result: {
        status: 'completed',
        id: 99,
        payment_events: [{ data: { extra: { client_secret: 'secret_group' } } }]
      }
    })
    const onPlaceOrderClick = vi.fn()
    const confirmPayment = vi.fn().mockResolvedValue({ error: { message: 'Card declined' } })
    renderController(MultiCheckout, {
      cartUuid: 'group-uuid-1',
      onPlaceOrderClick
    })
    await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    lastControllerProps.handleSelectPaymethod({
      gateway: 'global_apple_pay',
      paymethod: { id: 9, gateway: 'global_apple_pay' }
    })
    await waitFor(() => {
      expect(lastControllerProps.paymethodSelected.gateway).toBe('global_apple_pay')
    })
    await lastControllerProps.handleGroupPlaceOrder(confirmPayment)
    expect(confirmPayment).toHaveBeenCalledWith('secret_group')
    expect(onPlaceOrderClick).not.toHaveBeenCalled()
  })

  it('calls onPlaceOrderClick once after a successful Apple Pay confirm', async () => {
    cart.mockPlaceMultiCarts.mockResolvedValue({
      error: false,
      result: {
        status: 'completed',
        id: 99,
        payment_events: [{ data: { extra: { client_secret: 'secret_group' } } }]
      }
    })
    const onPlaceOrderClick = vi.fn()
    const confirmPayment = vi.fn().mockResolvedValue({ error: null })
    renderController(MultiCheckout, {
      cartUuid: 'group-uuid-1',
      onPlaceOrderClick
    })
    await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    lastControllerProps.handleSelectPaymethod({
      gateway: 'global_apple_pay',
      paymethod: { id: 9, gateway: 'global_apple_pay' }
    })
    await waitFor(() => {
      expect(lastControllerProps.paymethodSelected.gateway).toBe('global_apple_pay')
    })
    await lastControllerProps.handleGroupPlaceOrder(confirmPayment)
    expect(onPlaceOrderClick).toHaveBeenCalledTimes(1)
  })

  it('prices every cart with the referral code before placing the group', async () => {
    referral.getReferralCode.mockResolvedValue('REF123')
    cart.mockCartSet.mockResolvedValue({
      content: {
        error: false,
        result: { uuid: 'cart-uuid-5', business_id: 5 },
        referral_attribution: { accepted: true, error_code: null }
      }
    })
    const baseFetch = global.fetch
    let groupGets = 0
    global.fetch = vi.fn(async (url, options = {}) => {
      const isGroup = String(url).includes('/cart_groups/group-uuid-1') && !String(url).includes('prepare') && (options.method || 'GET') === 'GET'
      if (isGroup) {
        groupGets += 1
        if (groupGets > 1) {
          return {
            json: async () => ({
              error: false,
              result: {
                uuid: 'group-uuid-1',
                balance: 33,
                carts: [
                  { uuid: 'cart-uuid-5', business_id: 5, valid: true, status: 0, total: 18, balance: 18, referral: { name: 'Referral', applied: true, notice: null } },
                  { uuid: 'cart-uuid-6', business_id: 6, valid: true, status: 0, total: 15, balance: 15, referral: { notice: null } }
                ]
              }
            })
          }
        }
      }
      return baseFetch(url, options)
    })

    renderController(MultiCheckout, { cartUuid: 'group-uuid-1', onPlaceOrderClick: vi.fn() })
    await waitFor(() => expect(cart.mockCartSet).toHaveBeenCalledWith({ referral_code: 'REF123' }))
    await waitFor(() => expect(lastControllerProps.cartGroup.result?.balance).toBe(33))
    expect(referral.consumeReferralCode).toHaveBeenCalled()
    expect(lastControllerProps.referralLines[0].name).toBe('Referral')

    await lastControllerProps.handleGroupPlaceOrder()
    const payload = cart.mockPlaceMultiCarts.mock.calls.at(-1)[0]
    expect(payload.amount).toBe(33)
    expect(payload).not.toHaveProperty('referral_code')
    expect(cart.mockCartSet).toHaveBeenCalledTimes(2)
  })

  describe('delivery quote', () => {
    const ready = { uuid: 'a', business_id: 1, business: { name: 'Bakery' }, status: 0, valid: true, total: 10, delivery_price_with_discount: 2 }
    const quoted = { uuid: 'b', business_id: 2, business: { name: 'Wine' }, status: 0, valid: true, total: 20, delivery_price_with_discount: 5, delivery_quote: { status: 'ok', fee: 5 }, valid_delivery_quote: true }
    const blocked = { ...quoted, valid: false, delivery_quote: { status: 'error', error: 'out_of_area' }, valid_delivery_quote: false }
    let carts
    let balance
    let originalFetch

    beforeEach(() => {
      mockSetAlert.mockClear()
      carts = [ready, quoted]
      balance = 30
      originalFetch = global.fetch
      global.fetch = vi.fn(async (url) => ({
        json: async () => String(url).includes('/cart_groups/')
          ? { error: false, result: { uuid: 'g', status: 'pending', balance, carts } }
          : { error: false, result: [] }
      }))
    })
    afterEach(() => { global.fetch = originalFetch })

    const open = async (props) => {
      renderController(MultiCheckout, { cartUuid: 'g', ...props })
      await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    }
    const place = async () => {
      let response
      await act(async () => { response = await lastControllerProps.handleGroupPlaceOrder() })
      return response
    }

    it('leaves out a blocked cart, as before, unless keepQuoteBlockedCarts', async () => {
      carts = [ready, blocked]
      await open()
      expect(lastControllerProps.openCarts.map(({ uuid }) => uuid)).toEqual(['a'])
      await open({ keepQuoteBlockedCarts: true })
      expect(lastControllerProps.openCarts.map(({ uuid }) => uuid)).toEqual(['a', 'b'])
    })

    it('never keeps a cart that is invalid for another reason', async () => {
      carts = [ready, { ...blocked, valid_schedule: false }]
      await open({ keepQuoteBlockedCarts: true })
      expect(lastControllerProps.openCarts.map(({ uuid }) => uuid)).toEqual(['a'])
    })

    it('marks the store a place refused, until the payment method changes', async () => {
      await open({ keepQuoteBlockedCarts: true })
      cart.mockPlaceMultiCarts.mockResolvedValue({ error: true, status: 400, result: ['Wine: Not in cash'], error_codes: ['cart.delivery_quote.cash_not_supported'] })
      const response = await place()
      expect(cart.mockPlaceMultiCarts).toHaveBeenCalledWith(expect.any(Object), 'g', { silent: true })
      expect(response.rejection).toMatchObject({ quoteErrors: { b: 'cash_not_supported' }, totalChanged: false })
      expect(lastControllerProps.openCarts[1]).toMatchObject({ valid_delivery_quote: false, delivery_quote: { status: 'error', error: 'cash_not_supported' } })
      expect(mockSetAlert).not.toHaveBeenCalled()
      act(() => { lastControllerProps.handleSelectPaymethod({ paymethod: { id: 9 } }) })
      expect(lastControllerProps.openCarts[1].valid_delivery_quote).toBe(true)
    })

    it('returns the previous price when the total changed', async () => {
      await open({ keepQuoteBlockedCarts: true })
      cart.mockPlaceMultiCarts.mockResolvedValue({ error: true, status: 400, result: ['Total changed'], error_codes: [] })
      balance = 33
      const response = await place()
      expect(response.rejection).toEqual({ quoteErrors: {}, totalChanged: true, previous: { fee: 7, total: 30 } })
      expect(lastControllerProps.cartGroup.result.balance).toBe(33)
      expect(mockSetAlert).not.toHaveBeenCalled()
    })

    it('alerts any other refusal', async () => {
      await open({ keepQuoteBlockedCarts: true })
      cart.mockPlaceMultiCarts.mockResolvedValue({ error: true, status: 400, result: ['Store closed'], error_codes: [] })
      expect(await place()).toBeUndefined()
      expect(mockSetAlert).toHaveBeenCalledWith({ show: true, content: ['Store closed'], status: 400 })
    })
  })

  it('places multi-cart order on success', async () => {
    const onPlaceOrderClick = vi.fn()
    renderController(MultiCheckout, {
      cartUuid: 'group-uuid-1',
      onPlaceOrderClick
    })
    await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    lastControllerProps.handleSelectPaymethod({ paymethod: { id: 4, gateway: 'cash' } })
    await lastControllerProps.handleGroupPlaceOrder()
    expect(cart.mockPlaceMultiCarts).toHaveBeenCalled()
    expect(onPlaceOrderClick).toHaveBeenCalled()
  })

  it('places a braintree multi-cart order without Forter fields or a client IP lookup', async () => {
    const getForterToken = vi.fn(() => 'forter-tok')
    const getForterMobileUid = vi.fn(() => 'forter-uid')
    renderController(MultiCheckout, {
      cartUuid: 'group-uuid-1',
      onPlaceOrderClick: vi.fn(),
      getForterToken,
      getForterMobileUid
    })
    await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    lastControllerProps.handleSelectPaymethod({ paymethod: { id: 31, gateway: 'braintree' }, paymethod_data: { nonce: 'bt-nonce' } })
    await waitFor(() => expect(lastControllerProps.paymethodSelected.paymethod?.id).toBe(31))
    const fetchSpy = vi.spyOn(global, 'fetch')
    await lastControllerProps.handleGroupPlaceOrder()
    expect(cart.mockPlaceMultiCarts).toHaveBeenCalledWith(
      expect.objectContaining({ paymethod_id: 31 }),
      'group-uuid-1'
    )
    const payload = cart.mockPlaceMultiCarts.mock.calls[0][0]
    expect(payload).not.toHaveProperty('forter_token')
    expect(payload).not.toHaveProperty('forter_mobile_uid')
    expect(payload).not.toHaveProperty('customer_ip')
    expect(getForterToken).not.toHaveBeenCalled()
    expect(getForterMobileUid).not.toHaveBeenCalled()
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('ipify'))).toBe(false)
    fetchSpy.mockRestore()
  })

  it('places multi-cart with remaining group balance', async () => {
    const originalFetch = global.fetch
    global.fetch = vi.fn(async (url, options = {}) => {
      if (String(url).includes('/cart_groups/group-uuid-1') && !String(url).includes('prepare') && (options.method || 'GET') === 'GET') {
        return {
          json: async () => ({
            error: false,
            result: {
              uuid: 'group-uuid-1',
              balance: 10,
              total: 40,
              carts: [
                { uuid: 'cart-uuid-5', business_id: 5, valid: true, status: 0, total: 25, delivery_price_with_discount: 2 },
                { uuid: 'cart-uuid-6', business_id: 6, valid: true, status: 0, total: 15, delivery_price_with_discount: 1 }
              ]
            }
          })
        }
      }
      return originalFetch(url, options)
    })
    renderController(MultiCheckout, { cartUuid: 'group-uuid-1', onPlaceOrderClick: vi.fn() })
    await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    lastControllerProps.handleSelectPaymethod({ paymethod: { id: 4, gateway: 'cash' } })
    await waitFor(() => expect(lastControllerProps.paymethodSelected.paymethod?.id).toBe(4))
    await lastControllerProps.handleGroupPlaceOrder()
    expect(cart.mockPlaceMultiCarts).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 10 }),
      'group-uuid-1'
    )
  })

  it('places multi-cart with total when group balance is missing', async () => {
    const originalFetch = global.fetch
    global.fetch = vi.fn(async (url, options = {}) => {
      if (String(url).includes('/cart_groups/group-uuid-1') && !String(url).includes('prepare') && (options.method || 'GET') === 'GET') {
        return {
          json: async () => ({
            error: false,
            result: {
              uuid: 'group-uuid-1',
              total: 40,
              carts: [
                { uuid: 'cart-uuid-5', business_id: 5, valid: true, status: 0, total: 25, delivery_price_with_discount: 2 },
                { uuid: 'cart-uuid-6', business_id: 6, valid: true, status: 0, total: 15, delivery_price_with_discount: 1 }
              ]
            }
          })
        }
      }
      return originalFetch(url, options)
    })
    renderController(MultiCheckout, { cartUuid: 'group-uuid-1', onPlaceOrderClick: vi.fn() })
    await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
    lastControllerProps.handleSelectPaymethod({ paymethod: { id: 4, gateway: 'cash' } })
    await waitFor(() => expect(lastControllerProps.paymethodSelected.paymethod?.id).toBe(4))
    await lastControllerProps.handleGroupPlaceOrder()
    expect(cart.mockPlaceMultiCarts).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 40 }),
      'group-uuid-1'
    )
  })

  // SERGIO-1685: the order types' fields are the rules of the order; opt-in `requireCheckoutFields` waits for them
  describe('the order types\' checkout fields', () => {
    const originalFetch = global.fetch
    const withFieldsAnswer = (answer) => {
      const calls = { count: 0 }
      global.fetch = vi.fn(async (url, options = {}) => {
        if (String(url).includes('/validation_field_order_types')) {
          calls.count += 1
          return answer(calls.count)
        }
        return originalFetch(url, options)
      })
      return calls
    }
    const fieldsFailing = () => ({ json: async () => ({ error: true, result: ['Unavailable'] }) })
    const fieldsOk = () => ({ json: async () => ({ error: false, result: [{ order_type_id: 1, enabled: true, required: true, validation_field: { code: 'coupon' } }] }) })
    const readyToPlace = async (props) => {
      renderController(MultiCheckout, { cartUuid: 'group-uuid-1', onPlaceOrderClick: vi.fn(), ...props })
      await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
      lastControllerProps.handleSelectPaymethod({ paymethod: { id: 4, gateway: 'cash' } })
      await waitFor(() => expect(lastControllerProps.paymethodSelected.paymethod?.id).toBe(4))
    }

    it('says when they are loaded, and offers to read them again', async () => {
      withFieldsAnswer(fieldsOk)
      await readyToPlace()
      await waitFor(() => expect(lastControllerProps.checkoutFieldsState.loaded).toBe(true))
      expect(lastControllerProps.checkoutFieldsState.failed).toBe(false)
      expect(lastControllerProps.checkoutFieldsState.error).toBeNull()
      expect(typeof lastControllerProps.retryCheckoutFields).toBe('function')
    })

    it('by default the order goes out whether or not they loaded (as before)', async () => {
      withFieldsAnswer(fieldsFailing)
      await readyToPlace()
      await waitFor(() => expect(lastControllerProps.checkoutFieldsState.error).toBeTruthy())
      expect(lastControllerProps.checkoutFieldsState.loaded).toBe(false)
      await lastControllerProps.handleGroupPlaceOrder()
      expect(cart.mockPlaceMultiCarts).toHaveBeenCalledTimes(1)
    })

    it('with requireCheckoutFields nothing is placed while they have not loaded or failed, and a retry that loads them lets it go', async () => {
      const calls = withFieldsAnswer((count) => count === 1 ? fieldsFailing() : fieldsOk())
      await readyToPlace({ requireCheckoutFields: true })
      await waitFor(() => expect(lastControllerProps.checkoutFieldsState.error).toBeTruthy())
      await lastControllerProps.handleGroupPlaceOrder()
      expect(cart.mockPlaceMultiCarts).not.toHaveBeenCalled()

      await act(async () => { await lastControllerProps.retryCheckoutFields() })
      expect(calls.count).toBe(2)
      await waitFor(() => expect(lastControllerProps.checkoutFieldsState.loaded).toBe(true))
      expect(lastControllerProps.checkoutFieldsState.failed).toBe(false)
      expect(lastControllerProps.checkoutFieldsState.error).toBeNull()
      await lastControllerProps.handleGroupPlaceOrder()
      expect(cart.mockPlaceMultiCarts).toHaveBeenCalledTimes(1)
    })

    it('error stays what the API answered (never forced to true) and loaded says the read failed', async () => {
      withFieldsAnswer(fieldsFailing)
      await readyToPlace({ requireCheckoutFields: true })
      await waitFor(() => expect(lastControllerProps.checkoutFieldsState.loading).toBe(false))
      await waitFor(() => expect(lastControllerProps.checkoutFieldsState.error).toEqual(['Unavailable']))
      expect(lastControllerProps.checkoutFieldsState.loaded).toBe(false)
    })

    it('a failure that carries no message leaves error as it was before (empty), not true', async () => {
      withFieldsAnswer(() => ({ json: async () => ({ error: true }) }))
      await readyToPlace({ requireCheckoutFields: true })
      await waitFor(() => expect(global.fetch).toHaveBeenCalledWith(expect.stringContaining('/validation_field_order_types'), expect.anything()))
      await waitFor(() => expect(lastControllerProps.checkoutFieldsState.loading).toBe(false))
      expect(lastControllerProps.checkoutFieldsState.error).toBeFalsy()
      expect(lastControllerProps.checkoutFieldsState.error).not.toBe(true)
      expect(lastControllerProps.checkoutFieldsState.loaded).toBe(false)
      // `failed` is the signal that does not depend on the API's message
      expect(lastControllerProps.checkoutFieldsState.failed).toBe(true)
    })
  })

  describe('applying a wallet to the cart group', () => {
    const walletCalls = () => global.fetch.mock.calls.filter(([url, options]) => url.includes('/cart_groups/group-uuid-1/wallets') && options?.method === 'POST')

    it.each(['cart', 'both', undefined])('applies the points wallet in %s mode', async (mode) => {
      cfg.configs = mode ? { wallet_credit_point_redemption_mode: { value: mode } } : {}
      renderController(MultiCheckout, { cartUuid: 'group-uuid-1' })
      await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
      expect(lastControllerProps.canPayWithPoints).toBe(true)
      await act(async () => { await lastControllerProps.handleSelectWallet(true, { id: 4, type: 'credit_point' }) })
      expect(walletCalls()).toHaveLength(1)
    })

    it('does not apply the points wallet in rewards mode, but still applies cash and removes a wallet', async () => {
      cfg.configs = { wallet_credit_point_redemption_mode: { value: 'rewards' } }
      renderController(MultiCheckout, { cartUuid: 'group-uuid-1' })
      await waitFor(() => expect(lastControllerProps.cartGroup.loading).toBe(false))
      expect(lastControllerProps.canPayWithPoints).toBe(false)
      await act(async () => { await lastControllerProps.handleSelectWallet(true, { id: 4, type: 'credit_point' }) })
      expect(walletCalls()).toHaveLength(0)
      await act(async () => { await lastControllerProps.handleSelectWallet(true, { id: 3, type: 'cash' }) })
      expect(walletCalls()).toHaveLength(1)
      await act(async () => { await lastControllerProps.handleSelectWallet(false, { id: 4, type: 'credit_point' }) })
      expect(global.fetch.mock.calls.some(([url, options]) => url.endsWith('/cart_groups/group-uuid-1/wallets/4') && options?.method === 'DELETE')).toBe(true)
    })
  })
})
