import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, waitFor } from '@testing-library/react'

import { LanguageProvider, useLanguage } from '../index'

const mocks = vi.hoisted(() => ({ ordering: null, apiHelper: null }))

vi.mock('../../ApiContext', () => ({
  useApi: () => [mocks.ordering, mocks.apiHelper]
}))

const en = { id: 1, code: 'en', rtl: false }
const es = { id: 2, code: 'es', rtl: false }
const metadata = (project = 'alpha', locale = 'en', product = 'driver_app') => ({
  driverOrderRepresentation: { version: 1, project, locale, product }
})
const response = (dictionary, extra = {}) => ({
  content: { error: false, result: dictionary, ...extra }
})
const deferred = () => {
  let complete
  const promise = new Promise(resolve => { complete = resolve })
  return { promise, resolve: complete }
}

// Match the SDK's chainable translations and languages builders.
const orderingFor = (project, language, getTranslations, getLanguages = () => Promise.resolve(response([en]))) => ({
  project,
  language,
  translations: () => {
    const builder = {
      parameters: vi.fn(() => builder),
      where: vi.fn(() => builder),
      asDictionary: vi.fn(() => builder),
      get: getTranslations
    }
    return builder
  },
  languages: () => ({ where: () => ({ get: getLanguages }) })
})

let current
const Consumer = () => {
  current = useLanguage()
  return null
}

const setup = (ordering, options = {}) => {
  mocks.ordering = ordering
  const strategy = options.strategy || {
    getItem: vi.fn(async key => key === 'language' ? en : null),
    setItem: vi.fn(async () => {})
  }
  const props = {
    strategy,
    settings: options.settings || {},
    restOfProps: options.restOfProps || { app_internal_name: 'driver_app', use_project_domain: true }
  }
  const view = render(<LanguageProvider {...props}><Consumer /></LanguageProvider>)
  return { ...view, strategy, props }
}

const ready = async (value) => waitFor(() => {
  expect(current[0].loading).toBe(false)
  expect(current[0].dictionary).toEqual(value)
})

describe('LanguageContext driver dictionary metadata', () => {
  beforeEach(() => {
    current = null
    mocks.apiHelper = { setLanguage: vi.fn() }
  })

  it('exposes Core metadata only for the matching driver scope and keeps scoped translation precedence', async () => {
    const dictionary = { DRIVER_APP_STATUS: 'Driver status', STATUS: 'General status' }
    const coreMetadata = metadata()
    setup(orderingFor('alpha', 'en', vi.fn(async () => response(dictionary, { translation_metadata: coreMetadata }))))

    await ready(dictionary)
    expect(current[0].language).toEqual(en)
    expect(current[0].dictionaryMetadata).toEqual(coreMetadata)
    expect(current[1]('STATUS')).toBe('Driver status')
    expect(current[1]('DRIVER_APP_STATUS')).toBe('Driver status')
    expect(current[1]('MISSING', 'Fallback')).toBe('Fallback')
  })

  it.each([
    ['project', metadata('other')],
    ['locale', metadata('alpha', 'es')],
    ['product', metadata('alpha', 'en', 'other')],
    ['version', { driverOrderRepresentation: { ...metadata().driverOrderRepresentation, version: 2 } }]
  ])('does not expose metadata with a mismatched %s', async (_field, invalidMetadata) => {
    const dictionary = { STATUS: 'General status' }
    setup(orderingFor('alpha', 'en', vi.fn(async () => response(dictionary, { translation_metadata: invalidMetadata }))))

    await ready(dictionary)
    expect(current[0].dictionaryMetadata).toBeUndefined()
    expect(current[1]('STATUS')).toBe('General status')
  })

  it('keeps the v1 language and dictionary without metadata', async () => {
    const dictionary = { STATUS: 'Legacy status' }
    const getTranslations = vi.fn(async () => response(dictionary, { translation_metadata: metadata() }))
    setup(orderingFor('alpha', 'en', getTranslations), {
      settings: { use_root_point: true, force_update_lang: true }
    })

    await ready(dictionary)
    expect(current[0].language).toEqual(en)
    expect(current[0].dictionaryMetadata).toBeUndefined()
    expect(current[1]('STATUS')).toBe('Legacy status')
  })

  it('ignores a late response from the old project after replacing Ordering', async () => {
    const oldResponse = deferred()
    const newDictionary = { STATUS: 'New project' }
    const getOldTranslations = vi.fn(() => oldResponse.promise)
    const view = setup(orderingFor('alpha', 'en', getOldTranslations))
    await waitFor(() => expect(getOldTranslations).toHaveBeenCalled())
    mocks.ordering = orderingFor('beta', 'en', vi.fn(async () => response(newDictionary, { translation_metadata: metadata('beta') })))
    view.rerender(<LanguageProvider {...view.props}><Consumer /></LanguageProvider>)
    await ready(newDictionary)
    expect(current[0].dictionaryMetadata).toEqual(metadata('beta'))

    await act(async () => { oldResponse.resolve(response({ STATUS: 'Old project' }, { translation_metadata: metadata() })); await oldResponse.promise })
    expect(current[0].dictionary).toEqual(newDictionary)
    expect(current[0].dictionaryMetadata).toEqual(metadata('beta'))
  })

  it('keeps the new project dictionary when an old project language write finishes late', async () => {
    const write = deferred()
    const strategy = {
      getItem: vi.fn(async key => key === 'language' ? en : null),
      setItem: vi.fn(() => write.promise)
    }
    const oldDictionary = { STATUS: 'Old project' }
    const newDictionary = { STATUS: 'New project' }
    const view = setup(orderingFor('alpha', 'en', vi.fn(async () => response(oldDictionary, { translation_metadata: metadata() }))), { strategy })
    await ready(oldDictionary)
    let selection
    act(() => { selection = current[2](es) })
    await waitFor(() => expect(strategy.setItem).toHaveBeenCalledWith('language', es, true))

    mocks.ordering = orderingFor('beta', 'en', vi.fn(async () => response(newDictionary, { translation_metadata: metadata('beta') })))
    view.rerender(<LanguageProvider {...view.props}><Consumer /></LanguageProvider>)
    await ready(newDictionary)
    await act(async () => { write.resolve(); await selection })
    expect(current[0].language).toEqual(en)
    expect(current[0].dictionary).toEqual(newDictionary)
    expect(current[0].dictionaryMetadata).toEqual(metadata('beta'))
    expect(mocks.apiHelper.setLanguage).not.toHaveBeenCalledWith('es')
  })

  it('settles loading when a pending selection is superseded by the active language', async () => {
    const write = deferred()
    const strategy = {
      getItem: vi.fn(async key => key === 'language' ? en : null),
      setItem: vi.fn().mockImplementationOnce(() => write.promise).mockResolvedValue(undefined)
    }
    const dictionary = { STATUS: 'Active language' }
    setup(orderingFor('alpha', 'en', vi.fn(async () => response(dictionary, { translation_metadata: metadata() }))), { strategy })
    await ready(dictionary)
    let first
    let second
    act(() => { first = current[2](es); second = current[2](en) })
    await waitFor(() => expect(strategy.setItem).toHaveBeenCalledTimes(1))
    await act(async () => { write.resolve(); await Promise.all([first, second]) })
    expect(strategy.setItem).toHaveBeenLastCalledWith('language', en, true)
    expect(current[0].loading).toBe(false)
    expect(current[0].language).toEqual(en)
    expect(current[0].dictionary).toEqual(dictionary)
    expect(current[0].dictionaryMetadata).toEqual(metadata())
    expect(mocks.apiHelper.setLanguage).not.toHaveBeenCalledWith('es')
  })
})
