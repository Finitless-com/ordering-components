import React, { createContext, useState, useContext, useEffect, useCallback, useMemo, useRef } from 'react'
import { useApi } from '../ApiContext'

/**
 * Create LanguageContext
 * This context will manage the current languages internally and provide an easy interface
 */
export const LanguageContext = createContext()

const normalizeHtmlLang = (code) => {
  if (!code || typeof code !== 'string') return 'en'
  const trimmed = code.trim()
  if (!trimmed) return 'en'
  return trimmed.replace(/_/g, '-')
}

/**
 * Custom provider to languages manager
 * This provider has a reducer for manage languages state
 * @param {props} props
 * {restOfProps} props
 * This prop doesn't need permission from sdk put extra settings there.
 */
export const LanguageProvider = ({ settings, children, strategy, restOfProps }) => {
  const [state, setState] = useState({
    loading: true,
    dictionary: {}
  })

  const [ordering, apiHelper] = useApi()
  // Capture primitives: Ordering can be mutated in place between renders.
  const identity = { project: ordering?.project, locale: ordering?.language, product: restOfProps?.app_internal_name }
  const languageWrites = useRef(Promise.resolve())
  const languageSelection = useRef(0)
  const requestedLanguage = useRef(null)
  const languageCode = useRef(state.language?.code)
  languageCode.current = state.language?.code
  const request = useRef({ ...identity, generation: 0 })
  const v1Transition = useRef(null)
  if (request.current.project !== identity.project || request.current.locale !== identity.locale || request.current.product !== identity.product) {
    if (request.current.project !== identity.project || request.current.product !== identity.product) {
      languageSelection.current += 1
      requestedLanguage.current = null
    }
    const transition = v1Transition.current
    const ownLanguageChange = transition && transition.generation === request.current.generation &&
      transition.project === identity.project && transition.product === identity.product && transition.locale === identity.locale
    request.current = { ...identity, generation: request.current.generation + (ownLanguageChange ? 0 : 1) }
    v1Transition.current = null
  }
  const beginRequest = () => {
    request.current.generation += 1
    return { ...request.current }
  }
  const isCurrent = (snapshot) => snapshot.generation === request.current.generation &&
    snapshot.project === ordering?.project && snapshot.locale === ordering?.language &&
    snapshot.product === request.current.product

  /**
   * Load language from localstorage and set state or load default language
   */
  const setLanguageFromLocalStorage = async () => {
    const language = await strategy.getItem('language', true)
    if (!language) {
      if (restOfProps?.use_project_domain) {
        setState(previous => ({ ...previous, loading: false }))
        return
      }
      loadDefaultLanguage()
    } else {
      setState(previous => ({ ...previous, language }))
      apiHelper.setLanguage(language?.code)
    }
  }

  const updateLanguageContext = async () => {
    const snapshot = beginRequest()
    try {
      setState(previous => ({ ...previous, loading: true, dictionaryMetadata: undefined }))
      const _language = await strategy.getItem('language', true)
      let dictionary = {}
      const { content: { error: errDict, result: resDict } } = await ordering.translations().asDictionary().get()
      dictionary = errDict ? {} : resDict
      if (!isCurrent(snapshot)) return

      const { content: { error, result } } = await ordering.languages().where([{ attribute: _language ? _language?.code : 'default', value: true }]).get()
      if (!isCurrent(snapshot)) return
      const language = { id: result[0].id, code: result[0].code, rtl: result[0].rtl }
      v1Transition.current = { generation: snapshot.generation, project: snapshot.project, product: snapshot.product, locale: language.code }
      apiHelper.setLanguage(result[0].code)
      setState(previous => snapshot.generation === request.current.generation &&
        snapshot.project === ordering?.project && snapshot.product === request.current.product &&
        (ordering?.language === snapshot.locale || ordering?.language === language.code)
        ? ({
            ...previous,
            dictionaryMetadata: undefined,
            loading: false,
            error: error ? typeof result === 'string' ? result : result?.[0] : null,
            dictionary,
            language
          })
        : previous)
    } catch {
      if (isCurrent(snapshot)) setState(previous => ({ ...previous, loading: false, dictionaryMetadata: undefined }))
    }
  }

  const refreshTranslations = async () => {
    const snapshot = beginRequest()
    try {
      setState(previous => ({ ...previous, loading: true, dictionaryMetadata: undefined }))
      let params = {}
      const conditons = []
      const appInternalName = restOfProps?.app_internal_name ?? null
      if (appInternalName) {
        conditons.push({
          attribute: 'product',
          value: appInternalName
        })
        params = {
          ...params,
          version: 'v2'
        }
      }
      const { content: { error, result, translation_metadata: metadata } } = await ordering.translations().parameters(params).where(conditons).asDictionary().get()
      if (!isCurrent(snapshot)) return
      const representation = metadata?.driverOrderRepresentation
      const validMetadata = !error && snapshot.product === 'driver_app' &&
        typeof snapshot.project === 'string' && snapshot.project !== '' &&
        typeof snapshot.locale === 'string' && snapshot.locale !== '' &&
        languageCode.current === snapshot.locale &&
        representation?.version === 1 && representation?.product === 'driver_app' &&
        representation?.project === snapshot.project && representation?.locale === snapshot.locale
      setState(previous => isCurrent(snapshot)
        ? ({
            ...previous,
            loading: false,
            dictionary: error ? {} : result,
            dictionaryMetadata: validMetadata && previous.language?.code === snapshot.locale ? metadata : undefined
          })
        : previous)
    } catch (err) {
      if (isCurrent(snapshot)) setState(previous => ({ ...previous, loading: false, dictionaryMetadata: undefined }))
    }
  }

  const loadDefaultLanguage = async () => {
    const _language = await strategy.getItem('language', true)
    try {
      const { content: { error, result } } = await ordering.languages().where([{ attribute: _language ? _language?.code : 'default', value: true }]).get()
      if (error) {
        setState(previous => ({
          ...previous,
          loading: false,
          error: typeof result === 'string' ? result : result?.[0]
        }))
        return
      }
      const language = { id: result[0].id, code: result[0].code, rtl: result[0].rtl }
      apiHelper.setLanguage(result[0].code)
      setState(previous => ({
        ...previous,
        language
      }))
    } catch (err) {
      setState(previous => ({ ...previous, loading: false }))
    }
  }

  const setLanguage = async (language) => {
    if (!language || language.id === (requestedLanguage.current?.id ?? state.language?.id)) return
    const _language = { id: language.id, code: language.code, rtl: language.rtl }
    const snapshot = { ...request.current }
    const selection = ++languageSelection.current
    const sameScope = () => snapshot.project === request.current.project && snapshot.product === request.current.product
    requestedLanguage.current = _language
    // Serialize writes so a slower earlier selection cannot overwrite the latest one.
    const write = languageWrites.current.catch(() => {}).then(() =>
      sameScope() ? strategy.setItem('language', _language, true) : undefined
    )
    languageWrites.current = write
    try {
      await write
    } catch (error) {
      if (selection === languageSelection.current && sameScope()) {
        requestedLanguage.current = null
      }
      throw error
    }
    if (selection === languageSelection.current) requestedLanguage.current = null
    if (_language.code !== snapshot.locale && selection === languageSelection.current && sameScope() && snapshot.project === ordering?.project &&
      snapshot.locale === request.current.locale && snapshot.locale === ordering?.language) {
      request.current.generation += 1
      setState(previous => sameScope() && selection === languageSelection.current
        ? { ...previous, loading: true, language: _language, dictionaryMetadata: undefined }
        : previous)
      apiHelper.setLanguage(_language.code)
    }
  }

  /**
   * Refresh translation when change language from ordering
   */
  useEffect(() => {
    const checkLanguage = async () => {
      const snapshot = beginRequest()
      setState(previous => previous.dictionaryMetadata === undefined ? previous : { ...previous, dictionaryMetadata: undefined })
      const isValidLanguage = !!(state?.language?.code && state?.language?.code === ordering?.language)
      const isProjectDomain = restOfProps?.use_project_domain
      if ((!isProjectDomain && isValidLanguage) || (isProjectDomain && !!ordering?.project && isValidLanguage)) {
        const token = await strategy.getItem('token')
        if (!isCurrent(snapshot)) return
        settings?.use_root_point && settings?.force_update_lang && !token ? updateLanguageContext() : refreshTranslations()
      }
    }

    checkLanguage()
  }, [state.language?.code, ordering, identity.project, identity.locale, identity.product])

  useEffect(() => {
    setLanguageFromLocalStorage()
  }, [])

  useEffect(() => {
    if (!restOfProps?.use_project_subdomain || !ordering?.project || ordering?.language === restOfProps?.api?.language) return
    loadDefaultLanguage()
  }, [ordering?.project])

  useEffect(() => {
    if (ordering.language !== state?.language?.code) return
    apiHelper.setLanguage(state?.language?.code)
  }, [state.language])

  useEffect(() => {
    if (typeof document === 'undefined' || !document?.documentElement) return
    document.documentElement.lang = normalizeHtmlLang(state?.language?.code)
  }, [state?.language?.code])

  // `t` changes only with the dictionary (and the app's prefix): a new one on every
  // render broke the memoization of everything that receives it.
  const appInternalName = restOfProps.app_internal_name ?? null
  const t = useCallback((key, fallback = null) => {
    let originalKey = key
    if (appInternalName !== null) {
      const prefix = `${appInternalName.toUpperCase()}_`
      if (!key?.startsWith || !key?.substring) return fallback ?? key
      if (!key?.startsWith(prefix)) {
        key = `${prefix}${key}`
      } else {
        originalKey = key.substring(prefix.length)
      }
    }
    const textValue = state?.dictionary?.[key] ?? state?.dictionary?.[originalKey] ?? fallback ?? key

    return textValue
  }, [state?.dictionary, appInternalName])

  // The actions keep one identity and always run their latest version.
  const latest = useRef({})
  latest.current = { setLanguage, refreshTranslations, loadDefaultLanguage }
  const stableSetLanguage = useCallback((...args) => latest.current.setLanguage(...args), [])
  const stableRefreshTranslations = useCallback((...args) => latest.current.refreshTranslations(...args), [])
  const stableLoadDefaultLanguage = useCallback((...args) => latest.current.loadDefaultLanguage(...args), [])

  // Do not expose metadata from a previous identity, even before effects run.
  const representation = state.dictionaryMetadata?.driverOrderRepresentation
  const visibleState = representation && (representation.project !== identity.project || representation.locale !== identity.locale || representation.locale !== state.language?.code || identity.product !== 'driver_app')
    ? { ...state, dictionaryMetadata: undefined }
    : state
  const value = useMemo(
    () => [visibleState, t, stableSetLanguage, stableRefreshTranslations, stableLoadDefaultLanguage],
    [visibleState, t, stableSetLanguage, stableRefreshTranslations, stableLoadDefaultLanguage]
  )

  return (
    <LanguageContext.Provider value={value}>
      {children}
    </LanguageContext.Provider>
  )
}

/**
 * Hook to get and update language state
 */
export const useLanguage = () => {
  const languageManager = useContext(LanguageContext)
  return languageManager || [{}, (key, fallback = null) => fallback || key, async () => {}, async () => {}]
}
