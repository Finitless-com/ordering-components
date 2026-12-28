import React, { createContext, useState, useContext, useEffect, useRef } from 'react'
import { useApi } from '../ApiContext'
import { useLanguage } from '../LanguageContext'
import { useEvent } from '../EventContext'
import { useOptimizationLoad } from '../OptimizationLoadContext'
import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import { DEFAULT_DATES_GENERAL_FORMAT, getDateTimeFormats } from '../../utils/configHelpers'

dayjs.extend(utc)

// first_load omits configs with enabled false. These keys are filled from the
// dictionary in one request. Add a key here when another setting has the same gap.
const dictionaryConfigKeys = [
  'add_product_with_one_click'
]

const pickDictionaryConfigs = (result, keys) => {
  if (!result) return {}
  return keys.reduce((picked, key) => {
    if (result[key]) picked[key] = result[key]
    return picked
  }, {})
}

// Kept on the device so prices keep their format when the app starts without the configs
const storedFormatConfigKeys = [
  'format_number_currency',
  'currency_position',
  'format_number_decimal_length',
  'format_number_decimal_separator',
  'format_number_thousand_separator'
]
const getStoredFormatKey = (project) => `configs-currency-format-${project}`

// The last delay repeats until the request succeeds
const retryDelaysMs = [2000, 5000, 15000, 30000, 60000]
const ipLocationTimeoutMs = 3000

const fetchIpLocation = async () => {
  let timer
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve(null), ipLocationTimeoutMs)
  })
  const request = async () => {
    try {
      const response = await fetch('https://ipapi.co/json/')
      return response.status === 200 ? await response.json() : null
    } catch (error) {
      return null
    }
  }
  try {
    return await Promise.race([request(), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Create ConfigContext
 * This context will manage the current configs internally and provide an easy interface
 */
export const ConfigContext = createContext()

/**
 * Custom provider to configs manager
 * This provider has a reducer for manage configs state
 * @param {props} props
 */
export const ConfigProvider = ({ children, strategy }) => {
  const [state, setState] = useState({ loading: true, configs: {} })
  const [languageState] = useLanguage()
  const [ordering] = useApi()
  const [events] = useEvent()
  const [optimizationLoad, { handleUpdateOptimizationState }] = useOptimizationLoad()

  const customConfigs = {
    max_days_preorder: {
      key: 'max_days_preorder',
      value: 6
    },
    meters_to_change_address: {
      key: 'meters_to_change_address',
      value: 500
    },
    default_order_type: {
      key: 'default_order_type',
      value: 'delivery'
    },
    order_types_allowed: {
      key: 'order_types_allowed',
      value: '1|2|3|4|5'
    },
    google_autocomplete_selection_required: {
      key: 'google_autocomplete_selection_required',
      value: 'true'
    },
    google_maps_api_key: {
      key: 'google_maps_api_key',
      value: null
    },
    country_autocomplete: {
      key: 'country_autocomplete',
      value: '*'
    },
    track_id_google_analytics: {
      key: 'track_id_google_analytics',
      value: 'UA-51635411-4'
    },
    guest_uuid_max_days: {
      key: 'guest_uuid_max_days',
      value: 3
    },
    guest_uuid_access: {
      key: 'guest_uuid_access',
      value: 1
    },
    location_default_latitude: {
      key: 'location_default_latitude',
      value: 40.7751052
    },
    location_default_longitude: {
      key: 'location_default_longitude',
      value: -73.9651148
    },
    driver_tip_type: {
      key: 'driver_tip_type',
      value: 2 // 1: fixed, 2: percetaje
    },
    driver_tip_options: {
      key: 'driver_tip_options',
      value: [0, 10, 15, 20, 25]
    },
    driver_tip_use_custom: {
      key: 'driver_tip_use_custom',
      value: 0 // 0: disabled, 1: enabled
    },
    validation_phone_number_lib: {
      key: 'validation_phone_number_lib',
      value: 1 // 0: disabled, 1: enabled
    },
    use_parent_category1: {
      key: 'use_parent_category',
      value: '0'
    },
    android_app_id: {
      key: 'android_app_id',
      value: null
    },
    ios_app_id: {
      key: 'ios_app_id',
      value: null
    }
  }

  // A newer request makes the answers of the older ones stale
  const requestIdRef = useRef(0)
  const retryTimerRef = useRef(null)
  // Project of the configs in memory, only when they came from a successful request
  const loadedProjectRef = useRef(null)
  // Project that the configs of the optimized first load belong to
  const handedConfigsRef = useRef(null)
  // Project whose direct request is in flight or waiting for its retry
  const directRequestProjectRef = useRef(null)
  const latestRef = useRef({})

  const cancelPendingRequests = () => {
    requestIdRef.current += 1
    directRequestProjectRef.current = null
    clearTimeout(retryTimerRef.current)
  }

  const readStorage = async (key, isJson) => {
    try {
      return await strategy.getItem(key, isJson)
    } catch (error) {
      return null
    }
  }

  const storeFormatConfigs = async (project, configs) => {
    const formatConfigs = storedFormatConfigKeys.reduce((picked, key) => {
      if (configs?.[key]) picked[key] = configs[key]
      return picked
    }, {})
    try {
      await strategy.setItem(getStoredFormatKey(project), formatConfigs, true)
    } catch (error) {
      // The stored copy is only a fallback
    }
  }

  const loadConfigs = async ({ countryCode: newCountryCode, handedResult = null, isQuiet = false, attempt = 0 }) => {
    cancelPendingRequests()
    const requestId = requestIdRef.current
    const isStale = () => requestId !== requestIdRef.current
    const project = ordering?.project
    if (!handedResult) directRequestProjectRef.current = project

    const handleFailure = async () => {
      if (loadedProjectRef.current === project) {
        setState(prevState => ({ ...prevState, loading: false }))
      } else {
        const formatConfigs = project ? await readStorage(getStoredFormatKey(project), true) : null
        if (isStale()) return
        loadedProjectRef.current = null
        // Consumers read empty configs as "not loaded", so the stored format goes apart
        setState(prevState => ({ ...prevState, loading: false, configs: {}, formatConfigs }))
      }
      if (!project) return
      const delay = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)]
      retryTimerRef.current = setTimeout(() => {
        latestRef.current.loadConfigs({ countryCode: newCountryCode, isQuiet: true, attempt: attempt + 1 })
      }, delay)
    }

    try {
      !isQuiet && setState(prevState => prevState.loading ? prevState : { ...prevState, loading: true })
      const countryCode = newCountryCode ?? await readStorage('country-code')
      if (isStale()) return
      const options = {}

      if (countryCode) {
        options.headers = {
          'X-Country-Code-X': countryCode
        }
      }
      let result = handedResult
      if (!handedResult) {
        let content = null
        try {
          ({ content } = await ordering.configs().asDictionary().get(options))
        } catch (apiError) {
          content = null
        }
        if (isStale()) return
        if (!content || content.error) {
          await handleFailure()
          return
        }
        result = content.result
      } else {
        const missingKeys = dictionaryConfigKeys.filter(key => result?.[key] == null)
        if (missingKeys.length) {
          try {
            const { content } = await ordering.configs()
              .where([{ attribute: 'key', value: missingKeys }])
              .asDictionary()
              .get(options)
            const picked = pickDictionaryConfigs(content?.result, missingKeys)
            if (Object.keys(picked).length) {
              result = {
                ...result,
                ...picked
              }
            }
          } catch (apiError) {
            // first_load omitted these rows; leave them unset
          }
        }
      }

      const hasCountry = result?.default_country_code?.value && result?.default_country_code?.calling_number
      const data = hasCountry ? null : await fetchIpLocation()
      if (isStale()) return
      const generalFormat = result?.dates_general_format?.value || DEFAULT_DATES_GENERAL_FORMAT
      const { preorderDateFormat } = getDateTimeFormats(generalFormat)
      const conditionalConfigs = {
        dates_moment_format: {
          key: 'dates_moment_format',
          value: preorderDateFormat
        },
        dates_general_format: {
          key: 'dates_general_format',
          value: generalFormat
        }
      }
      const configsResult = {
        ...customConfigs,
        ...result,
        default_country_code: {
          ...result?.default_country_code,
          value: result?.default_country_code?.value || (data && data?.country_code) || 'US',
          calling_number: result?.default_country_code?.calling_number || (data && data?.country_calling_code) || '+1'
        },
        ...conditionalConfigs
      }

      loadedProjectRef.current = project
      setState(prevState => ({ ...prevState, loading: false, configs: configsResult, formatConfigs: null }))
      if (!handedResult) {
        directRequestProjectRef.current = null
        // Publishing over the configs of another project would mix both
        const owner = handedConfigsRef.current
        if (!owner || owner.project === project) {
          latestRef.current.publishConfigs('configs', result)
        }
      }
      if (project) {
        await storeFormatConfigs(project, result)
      }
    } catch (err) {
      if (!isStale()) setState(prevState => ({ ...prevState, loading: false }))
    }
  }

  latestRef.current = { loadConfigs, publishConfigs: handleUpdateOptimizationState }

  const refreshConfigs = (newCountryCode, configs = null) =>
    latestRef.current.loadConfigs({ countryCode: newCountryCode, handedResult: configs?.result })

  const functions = {
    refreshConfigs
  }

  // Stops the retries and drops the pending answers on project change and on unmount
  useEffect(() => cancelPendingRequests, [ordering?.project])

  useEffect(() => {
    if (languageState.loading || optimizationLoad.loading) return
    if (!ordering?.project) {
      loadedProjectRef.current = null
      setState(prevState => ({ ...prevState, loading: false, configs: {}, formatConfigs: null }))
      return
    }

    const optimizedConfigs = optimizationLoad.result?.configs
    if (optimizedConfigs && handedConfigsRef.current?.configs !== optimizedConfigs) {
      handedConfigsRef.current = { configs: optimizedConfigs, project: ordering.project }
    }
    const isHandedUsable = !!optimizedConfigs && handedConfigsRef.current.project === ordering.project

    // The good configs stay until the newer direct request answers
    const isDirectRequestPending = directRequestProjectRef.current === ordering.project
    if (isDirectRequestPending && loadedProjectRef.current === ordering.project) return

    loadConfigs({
      handedResult: isHandedUsable
        ? { ...optimizedConfigs, ...optimizationLoad.result?.features }
        : null,
      // Handed configs over good ones need no loaders
      isQuiet: isHandedUsable && loadedProjectRef.current === ordering.project
    })
  }, [languageState.loading, optimizationLoad.loading, optimizationLoad.result, optimizationLoad.error, ordering?.project])

  useEffect(() => {
    const handleUpdateConfigs = (countryCode) => {
      latestRef.current.loadConfigs({ countryCode, isQuiet: true })
    }
    events.on('country_code_changed', handleUpdateConfigs)
    return () => {
      events.off('country_code_changed', handleUpdateConfigs)
    }
  }, [])

  return (
    <ConfigContext.Provider value={[state, functions]}>
      {children}
    </ConfigContext.Provider>
  )
}

/**
 * Hook to get and update configs state
 */
export const useConfig = () => {
  const configManager = useContext(ConfigContext)
  return configManager || [{}, async () => { }]
}
