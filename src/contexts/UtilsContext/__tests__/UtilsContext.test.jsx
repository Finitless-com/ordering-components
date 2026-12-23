import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { UtilsProviders, useUtils } from '../index'

const mocks = vi.hoisted(() => ({
  configs: {},
  ordering: {}
}))

vi.mock('../../ConfigContext', () => ({
  useConfig: () => [{ configs: mocks.configs }]
}))

vi.mock('../../LanguageContext', () => ({
  useLanguage: () => [{ loading: true }, (_key, fallback) => fallback]
}))

vi.mock('../../ApiContext', () => ({
  useApi: () => [mocks.ordering]
}))

vi.mock('../../EventContext', () => ({
  useEvent: () => [{ on: vi.fn(), off: vi.fn() }]
}))

const baseConfigs = {
  format_number_decimal_length: { value: 2 },
  format_number_decimal_separator: { value: ',' },
  format_number_thousand_separator: { value: '.' },
  currency_position: { value: 'left' }
}

const strategy = {
  getItem: () => new Promise(() => {})
}

const PriceConsumer = ({ onReady }) => {
  const [{ parsePrice }] = useUtils()
  onReady(parsePrice)
  return null
}

const DateConsumer = ({ onReady }) => {
  const [utils] = useUtils()
  onReady(utils)
  return null
}

describe('UtilsContext price formatting', () => {
  beforeEach(() => {
    mocks.configs = { ...baseConfigs }
  })

  it('prioritizes the configured display currency over an order currency symbol', () => {
    mocks.configs.format_number_currency = { value: 'SRD' }
    let parsePrice

    render(
      <UtilsProviders strategy={strategy}>
        <PriceConsumer onReady={value => { parsePrice = value }} />
      </UtilsProviders>
    )

    expect(parsePrice(1617, { currency: '$', currencyPosition: 'right' })).toBe('SRD 1.617,00')
  })

  it('uses the requested currency as a fallback when no display currency is configured', () => {
    delete mocks.configs.currency_position
    let parsePrice

    render(
      <UtilsProviders strategy={strategy}>
        <PriceConsumer onReady={value => { parsePrice = value }} />
      </UtilsProviders>
    )

    expect(parsePrice(1617, { currency: '€', currencyPosition: 'right' })).toBe('1.617,00 €')
  })
})

describe('UtilsContext derived date and distance helpers', () => {
  beforeEach(() => {
    mocks.configs = { ...baseConfigs }
  })

  it('exposes formats derived from dates_general_format', () => {
    mocks.configs.dates_general_format = { value: 'MM/DD/YYYY hh:mm A' }
    let utils

    render(
      <UtilsProviders strategy={strategy}>
        <DateConsumer onReady={value => { utils = value }} />
      </UtilsProviders>
    )

    expect(utils.dateFormat).toBe('MM/DD/YYYY')
    expect(utils.timeFormat).toBe('hh:mm A')
    expect(utils.is12Hours).toBe(true)
    expect(utils.preorderDateFormat).toBe('MM/DD')
  })

  it('uses distance_unit only', () => {
    mocks.configs.distance_unit = { value: 'MI' }
    let utils

    render(
      <UtilsProviders strategy={strategy}>
        <DateConsumer onReady={value => { utils = value }} />
      </UtilsProviders>
    )

    expect(utils.parseDistance(1, { decimal: 2, separator: '.', thousand: ',' })).toBe('0.62 mi')
  })
})

describe('UtilsContext parseDistance', () => {
  const renderParseDistance = () => {
    let utils
    render(
      <UtilsProviders strategy={strategy}>
        <DateConsumer onReady={value => { utils = value }} />
      </UtilsProviders>
    )
    return utils.parseDistance
  }

  beforeEach(() => {
    mocks.configs = { ...baseConfigs }
  })

  describe('in kilometres', () => {
    it('shows one decimal whatever format_number_decimal_length says', () => {
      for (const value of [0, '0', 2, '2', undefined]) {
        mocks.configs.format_number_decimal_length = { value }
        const parseDistance = renderParseDistance()
        expect(parseDistance(3.8)).toBe('3,8 km')
        expect(parseDistance(3.84)).toBe('3,8 km')
        expect(parseDistance(4)).toBe('4,0 km')
        expect(parseDistance(12.34)).toBe('12,3 km')
      }
    })

    it('shows one decimal when format_number_decimal_length is not configured', () => {
      delete mocks.configs.format_number_decimal_length
      expect(renderParseDistance()(3.8)).toBe('3,8 km')
    })

    it('uses the project decimal separator', () => {
      mocks.configs.format_number_decimal_separator = { value: '.' }
      mocks.configs.format_number_thousand_separator = { value: ',' }
      const parseDistance = renderParseDistance()
      expect(parseDistance(3.8)).toBe('3.8 km')
      expect(parseDistance(1)).toBe('1.0 km')
      expect(parseDistance(12.34)).toBe('12.3 km')
    })

    it('shows metres rounded to the nearest 10 below one kilometre', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(0.65)).toBe('650 m')
      expect(parseDistance(0.647)).toBe('650 m')
      expect(parseDistance(0.644)).toBe('640 m')
      expect(parseDistance(0.145)).toBe('150 m')
      expect(parseDistance(0.05)).toBe('50 m')
      expect(parseDistance(0.005)).toBe('10 m')
      expect(parseDistance(0.004)).toBe('0 m')
      expect(parseDistance(0.994)).toBe('990 m')
      expect(parseDistance(0)).toBe('0 m')
    })

    it('shows one kilometre when the metres round up to 1000', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(0.995)).toBe('1,0 km')
      expect(parseDistance(0.996)).toBe('1,0 km')
      expect(parseDistance(0.9999)).toBe('1,0 km')
      expect(parseDistance(1)).toBe('1,0 km')
    })

    it('shortens values of 1000 km or more as before', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(1000)).toBe('1K km')
      expect(parseDistance(1234)).toBe('1.2K km')
      expect(parseDistance(2500000)).toBe('2.5M km')
    })

    it('parses string input', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance('3.8')).toBe('3,8 km')
      expect(parseDistance('0.65')).toBe('650 m')
    })

    it('shows zero metres for input that is not a number', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(null)).toBe('0 m')
      expect(parseDistance(undefined)).toBe('0 m')
      expect(parseDistance(NaN)).toBe('0 m')
      expect(parseDistance('abc')).toBe('0 m')
    })

    it('keeps the sign of a negative value', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(-3.8)).toBe('-3,8 km')
      expect(parseDistance(-0.65)).toBe('-650 m')
    })
  })

  describe('in miles', () => {
    beforeEach(() => {
      mocks.configs.distance_unit = { value: 'MI' }
      mocks.configs.format_number_decimal_separator = { value: '.' }
      mocks.configs.format_number_thousand_separator = { value: ',' }
    })

    it('shows one decimal whatever format_number_decimal_length says', () => {
      for (const value of [0, '0', 2]) {
        mocks.configs.format_number_decimal_length = { value }
        const parseDistance = renderParseDistance()
        expect(parseDistance(1)).toBe('0.6 mi')
        expect(parseDistance(5)).toBe('3.1 mi')
      }
    })

    it('uses the project decimal separator', () => {
      mocks.configs.format_number_decimal_separator = { value: ',' }
      mocks.configs.format_number_thousand_separator = { value: '.' }
      expect(renderParseDistance()(5)).toBe('3,1 mi')
    })

    it('shows feet rounded to the nearest 10 below 0.1 mi', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(0.05)).toBe('160 ft')
      expect(parseDistance(0.16)).toBe('520 ft')
      expect(parseDistance(0)).toBe('0 ft')
      expect(parseDistance(null)).toBe('0 ft')
    })

    it('shows 0.1 mi when the feet round up to 528 or more', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(0.1601)).toBe('0.1 mi')
      expect(parseDistance(0.1609)).toBe('0.1 mi')
      expect(parseDistance(0.17)).toBe('0.1 mi')
    })

    it('shortens values of 1000 mi or more as before', () => {
      expect(renderParseDistance()(2000)).toBe('1.2K mi')
    })
  })

  describe('with options', () => {
    it('lets options.unit override distance_unit, case-insensitively', () => {
      mocks.configs.distance_unit = { value: 'KM' }
      expect(renderParseDistance()(5, { unit: 'mi' })).toBe('3,1 mi')
      mocks.configs.distance_unit = { value: 'MI' }
      expect(renderParseDistance()(3.8, { unit: 'KM' })).toBe('3,8 km')
    })

    it('uses an explicit decimal option', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(3.8, { decimal: 2 })).toBe('3,80 km')
      expect(parseDistance(12.345, { decimal: 3 })).toBe('12,345 km')
      expect(parseDistance(0.996, { decimal: 2 })).toBe('1,00 km')
      expect(parseDistance(5, { unit: 'MI', decimal: 2 })).toBe('3,11 mi')
      expect(parseDistance(0.65, { decimal: 2 })).toBe('650 m')
    })

    it('uses explicit separator options', () => {
      const parseDistance = renderParseDistance()
      expect(parseDistance(3.8, { separator: '.', thousand: ',' })).toBe('3.8 km')
    })
  })
})

describe('UtilsContext getGiftCardPaymethods', () => {
  const token = 'customer-token'
  const credentials = { publishable: 'pk_test_123' }
  let getCredentials
  let fetchMock

  const mockPaymethodsResponse = (content) => {
    fetchMock.mockResolvedValue({ json: () => Promise.resolve(content) })
  }

  const renderGetGiftCardPaymethods = () => {
    let utils
    render(
      <UtilsProviders strategy={strategy}>
        <DateConsumer onReady={value => { utils = value }} />
      </UtilsProviders>
    )
    return utils.getGiftCardPaymethods
  }

  beforeEach(() => {
    mocks.configs = { ...baseConfigs }
    getCredentials = vi.fn().mockResolvedValue({ content: { result: credentials } })
    mocks.ordering = {
      root: 'https://api.example.com/v400/en/mylocal',
      appId: 'web-app',
      appInternalName: 'website',
      setAccessToken: vi.fn(() => ({ paymentCards: () => ({ getCredentials }) }))
    }
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns the project Stripe paymethod id instead of id 1', async () => {
    mockPaymethodsResponse({
      error: false,
      result: [
        { id: 1, gateway: 'cash', name: 'Cash' },
        { id: 22, gateway: 'stripe', name: 'Stripe' }
      ]
    })
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    const paymethods = await getGiftCardPaymethods(token, {})

    expect(paymethods).toEqual([{ id: 22, gateway: 'stripe', name: 'Stripe', credentials }])
  })

  it('returns no paymethods when the project has no Stripe paymethod', async () => {
    mockPaymethodsResponse({ error: false, result: [{ id: 1, gateway: 'cash', name: 'Cash' }] })
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    await expect(getGiftCardPaymethods(token, {})).resolves.toEqual([])
  })

  it('skips a disabled Stripe paymethod and uses the enabled one', async () => {
    mockPaymethodsResponse({
      error: false,
      result: [
        { id: 5, gateway: 'stripe', name: 'Old Stripe', enabled: false },
        { id: 22, gateway: 'stripe', name: 'Stripe', enabled: true }
      ]
    })
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    const paymethods = await getGiftCardPaymethods(token, {})

    expect(paymethods.map(method => method.id)).toEqual([22])
  })

  it('returns no paymethods when the only Stripe paymethod is disabled', async () => {
    mockPaymethodsResponse({ error: false, result: [{ id: 22, gateway: 'stripe', name: 'Stripe', enabled: false }] })
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    await expect(getGiftCardPaymethods(token, {})).resolves.toEqual([])
  })

  it('returns no paymethods when the paymethods request rejects', async () => {
    fetchMock.mockRejectedValue(new Error('Network down'))
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    await expect(getGiftCardPaymethods(token, {})).resolves.toEqual([])
  })

  it('returns no paymethods when the paymethods response has an error', async () => {
    mockPaymethodsResponse({ error: true, result: 'Unauthorized' })
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    await expect(getGiftCardPaymethods(token, {})).resolves.toEqual([])
  })

  it('keeps the Stripe paymethod with null credentials when the credentials request fails', async () => {
    mockPaymethodsResponse({ error: false, result: [{ id: 22, gateway: 'stripe', name: 'Stripe' }] })
    getCredentials.mockRejectedValue(new Error('No credentials'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    const paymethods = await getGiftCardPaymethods(token, {})

    expect(paymethods).toEqual([{ id: 22, gateway: 'stripe', name: 'Stripe', credentials: null }])
  })

  it('requests the project paymethods with the session token', async () => {
    mockPaymethodsResponse({ error: false, result: [] })
    const getGiftCardPaymethods = renderGetGiftCardPaymethods()

    await getGiftCardPaymethods(token, {})

    const [url, options] = fetchMock.mock.calls[0]
    expect(url.startsWith(`${mocks.ordering.root}/paymethods`)).toBe(true)
    expect(options.headers.Authorization).toBe(`Bearer ${token}`)
  })
})
