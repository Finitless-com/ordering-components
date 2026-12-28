import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { ConfigProvider, useConfig } from '../index'
import { UtilsProviders, useUtils } from '../../UtilsContext'
import { EventProvider, useEvent } from '../../EventContext'
import { OptimizationLoadProvider, useOptimizationLoad } from '../../OptimizationLoadContext'
import { WebStrategy } from '../../../webStrategy'

const mocks = vi.hoisted(() => ({ ordering: {}, languageState: { loading: false } }))

vi.mock('../../ApiContext', () => ({
  useApi: () => [mocks.ordering]
}))

vi.mock('../../LanguageContext', () => {
  const t = (_key, fallback) => fallback
  return { useLanguage: () => [mocks.languageState, t] }
})

const entry = (value, extra) => ({ value, ...extra })
const formatConfigs = (currency) => ({
  format_number_currency: entry(currency),
  currency_position: entry('left'),
  format_number_decimal_length: entry(2),
  format_number_decimal_separator: entry('.'),
  format_number_thousand_separator: entry(',')
})
const country = { default_country_code: entry('GB', { calling_number: '+44' }) }
const poundConfigs = { ...formatConfigs('£'), ...country }
const euroConfigs = { ...formatConfigs('€'), ...country }

const answer = (result) => Promise.resolve({ content: { error: false, result } })
const offline = () => Promise.reject(new Error('Network Error'))

const createOrdering = (project, get) => {
  const where = () => ({ asDictionary: () => ({ get: () => answer({}) }) })
  return {
    project,
    root: `https://api.test/${project}`,
    configs: () => ({ asDictionary: () => ({ get }), where })
  }
}

const neverSettles = () => new Promise(() => {})

let probe
const Probe = () => {
  const [configState, { refreshConfigs }] = useConfig()
  const [{ parsePrice }] = useUtils()
  const [events] = useEvent()
  const [optimizationLoad] = useOptimizationLoad()
  probe.price = parsePrice(18.5)
  probe.configState = configState
  probe.refreshConfigs = refreshConfigs
  probe.events = events
  probe.optimizationLoad = optimizationLoad
  probe.loadingHistory.push(configState.loading)
  return null
}

const webStrategy = new WebStrategy()

const Tree = ({ strategy = webStrategy, settings = {} }) => (
  <EventProvider>
    <OptimizationLoadProvider settings={settings} strategy={strategy}>
      <ConfigProvider strategy={strategy}>
        <UtilsProviders strategy={strategy}>
          <Probe />
        </UtilsProviders>
      </ConfigProvider>
    </OptimizationLoadProvider>
  </EventProvider>
)

const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

const mount = async (props) => {
  const view = render(<Tree {...props} />)
  await flush()
  return view
}

const switchProject = async (view, project, get, props) => {
  mocks.ordering = createOrdering(project, get)
  view.rerender(<Tree {...props} />)
  await flush()
}

const changeLanguage = async (view, props) => {
  for (const loading of [true, false]) {
    mocks.languageState = { loading }
    view.rerender(<Tree {...props} />)
    await flush()
  }
}

describe('ConfigProvider keeps the project currency', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    probe = { loadingHistory: [] }
    vi.stubGlobal('fetch', vi.fn(neverSettles))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('prints the configured currency when configs load', async () => {
    mocks.ordering = createOrdering('vines', () => answer(poundConfigs))
    await mount()
    expect(probe.price).toBe('£ 18.50')
  })

  it('recovers without a remount when the request fails and the retry succeeds', async () => {
    const get = vi.fn().mockImplementationOnce(offline).mockImplementation(() => answer(poundConfigs))
    mocks.ordering = createOrdering('vines', get)
    await mount()
    expect(probe.configState.loading).toBe(false)
    probe.loadingHistory = []

    await flush(2000)

    expect(probe.price).toBe('£ 18.50')
    expect(probe.loadingHistory).not.toContain(true)
  })

  it('treats an error answer as a failure and retries', async () => {
    const get = vi.fn()
      .mockImplementationOnce(() => Promise.resolve({ content: { error: true, result: ['Server error'] } }))
      .mockImplementation(() => answer(poundConfigs))
    mocks.ordering = createOrdering('vines', get)
    await mount()
    await flush(2000)
    expect(probe.price).toBe('£ 18.50')
  })

  it('retries after 2, 5, 15, 30 and then every 60 seconds', async () => {
    const get = vi.fn(offline)
    mocks.ordering = createOrdering('vines', get)
    await mount()

    const delays = [2000, 5000, 15000, 30000, 60000, 60000]
    for (const [index, delay] of delays.entries()) {
      await flush(delay - 1)
      expect(get).toHaveBeenCalledTimes(index + 1)
      await flush(1)
      expect(get).toHaveBeenCalledTimes(index + 2)
    }
  })

  it('keeps the good configs when a later refresh fails', async () => {
    const get = vi.fn().mockImplementationOnce(() => answer(poundConfigs)).mockImplementation(offline)
    mocks.ordering = createOrdering('vines', get)
    await mount()

    await act(async () => { probe.refreshConfigs() })
    await flush()

    expect(probe.price).toBe('£ 18.50')
    expect(probe.configState.loading).toBe(false)
  })

  it('refreshes on a country change without loaders and keeps the good configs on failure', async () => {
    const get = vi.fn().mockImplementationOnce(() => answer(poundConfigs)).mockImplementation(offline)
    mocks.ordering = createOrdering('vines', get)
    await mount()
    probe.loadingHistory = []

    await act(async () => { probe.events.emit('country_code_changed', 'GB') })
    await flush()

    expect(get).toHaveBeenLastCalledWith({ headers: { 'X-Country-Code-X': 'GB' } })
    expect(probe.price).toBe('£ 18.50')
    expect(probe.loadingHistory).not.toContain(true)
  })

  it('does not let a slow old answer overwrite a newer one', async () => {
    let answerOld
    const get = vi.fn()
      .mockImplementationOnce(() => new Promise(resolve => { answerOld = resolve }))
      .mockImplementation(() => answer(poundConfigs))
    mocks.ordering = createOrdering('vines', get)
    await mount()
    await act(async () => { probe.refreshConfigs() })
    await flush()

    await act(async () => { answerOld({ content: { error: false, result: euroConfigs } }) })
    await flush()

    expect(probe.price).toBe('£ 18.50')
  })

  it('uses the stored format of the project when the launch request fails', async () => {
    mocks.ordering = createOrdering('vines', () => answer({ ...poundConfigs, google_maps_api_key: entry('secret') }))
    const view = await mount()
    view.unmount()

    mocks.ordering = createOrdering('vines', offline)
    await mount()

    expect(probe.price).toBe('£ 18.50')
    expect(probe.configState.configs).toEqual({})
    expect(probe.configState.loading).toBe(false)
    const stored = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toContain('vines')
    expect(window.localStorage.getItem(stored[0])).not.toContain('secret')
  })

  it('does not use the stored format of another project', async () => {
    mocks.ordering = createOrdering('vines', () => answer(poundConfigs))
    const view = await mount()
    view.unmount()

    mocks.ordering = createOrdering('other', offline)
    await mount()

    expect(probe.price).toBe('$ 18,50')
  })

  it('works with an async strategy and survives storage errors', async () => {
    const strategy = {
      getItem: vi.fn(() => Promise.reject(new Error('storage'))),
      setItem: vi.fn(() => Promise.reject(new Error('storage')))
    }
    const get = vi.fn().mockImplementationOnce(offline).mockImplementation(() => answer(poundConfigs))
    mocks.ordering = createOrdering('vines', get)
    await mount({ strategy })
    expect(probe.configState.loading).toBe(false)

    await flush(2000)

    expect(probe.price).toBe('£ 18.50')
  })

  it('does not ask ipapi when the project has its country and calling number', async () => {
    mocks.ordering = createOrdering('vines', () => answer(poundConfigs))
    await mount()
    expect(probe.price).toBe('£ 18.50')
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('waits for ipapi 3 seconds at most when the project has no country', async () => {
    mocks.ordering = createOrdering('vines', () => answer(formatConfigs('£')))
    await mount()
    await flush(2999)
    expect(probe.configState.loading).toBe(true)

    await flush(1)

    expect(probe.price).toBe('£ 18.50')
    expect(probe.configState.configs.default_country_code).toEqual({ value: 'US', calling_number: '+1' })
  })

  it('stops retrying on unmount', async () => {
    const get = vi.fn(offline)
    mocks.ordering = createOrdering('vines', get)
    const view = await mount()
    view.unmount()

    await flush(120000)

    expect(get).toHaveBeenCalledTimes(1)
  })

  it('stops retrying the old project on project change', async () => {
    const oldGet = vi.fn(offline)
    mocks.ordering = createOrdering('vines', oldGet)
    const view = await mount()

    await switchProject(view, 'other', () => answer(euroConfigs))
    await flush(120000)

    expect(oldGet).toHaveBeenCalledTimes(1)
    expect(probe.price).toBe('€ 18.50')
  })

  it('does not keep the currency of the previous project when the new one fails', async () => {
    mocks.ordering = createOrdering('vines', () => answer(poundConfigs))
    const view = await mount()

    const get = vi.fn().mockImplementationOnce(offline).mockImplementation(() => answer(euroConfigs))
    await switchProject(view, 'other', get)
    expect(probe.price).toBe('$ 18,50')

    await flush(2000)
    expect(probe.price).toBe('€ 18.50')
  })

  it('does not mix the published configs of the previous project into the new one', async () => {
    mocks.ordering = createOrdering('vines', () => answer(poundConfigs))
    const view = await mount()

    await switchProject(view, 'other', () => answer(country))

    expect(probe.price).toBe('$ 18,50')
  })

  it('shows "$" for a project with no currency', async () => {
    mocks.ordering = createOrdering('vines', () => answer(country))
    await mount()
    expect(probe.price).toBe('$ 18,50')
  })

  it('recovers when the optimized first load and the direct request fail', async () => {
    vi.stubGlobal('fetch', vi.fn(offline))
    const get = vi.fn().mockImplementationOnce(offline).mockImplementation(() => answer(poundConfigs))
    mocks.ordering = createOrdering('vines', get)
    await mount({ settings: { useOptimizeLoad: true } })
    expect(probe.optimizationLoad.error).toBeTruthy()

    await flush(2000)
    probe.loadingHistory = []
    await flush(10000)

    expect(probe.price).toBe('£ 18.50')
    expect(get).toHaveBeenCalledTimes(2)
    expect(probe.loadingHistory).not.toContain(true)
  })

  it('applies the configs handed over by the optimized first load', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
      json: () => Promise.resolve({ error: false, result: { configs: poundConfigs } })
    })))
    const get = vi.fn(offline)
    mocks.ordering = createOrdering('vines', get)
    await mount({ settings: { useOptimizeLoad: true } })

    expect(probe.price).toBe('£ 18.50')
    expect(get).not.toHaveBeenCalled()
  })

  describe('a language change during a country refresh', () => {
    const props = { settings: { useOptimizeLoad: true } }
    const mountWithHandedConfigs = async (get) => {
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({
        json: () => Promise.resolve({ error: false, result: { configs: poundConfigs } })
      })))
      mocks.ordering = createOrdering('vines', get)
      const view = await mount(props)
      await act(async () => { probe.events.emit('country_code_changed', 'ES') })
      await flush()
      return view
    }

    it('keeps the answer of the request in flight', async () => {
      let answerCountry
      const view = await mountWithHandedConfigs(vi.fn(() => new Promise(resolve => { answerCountry = resolve })))
      await changeLanguage(view, props)

      await act(async () => { answerCountry({ content: { error: false, result: euroConfigs } }) })
      await flush()

      expect(probe.price).toBe('€ 18.50')
    })

    it('keeps the retry that is waiting', async () => {
      const get = vi.fn().mockImplementationOnce(offline).mockImplementation(() => answer(euroConfigs))
      const view = await mountWithHandedConfigs(get)
      await changeLanguage(view, props)
      expect(probe.price).toBe('£ 18.50')

      await flush(2000)

      expect(get).toHaveBeenLastCalledWith({ headers: { 'X-Country-Code-X': 'ES' } })
      expect(probe.price).toBe('€ 18.50')
    })
  })
})
