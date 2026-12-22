import { useEffect, useRef } from 'react'
import PropTypes from 'prop-types'
import { useEvent } from '../../contexts/EventContext'
import { useSession } from '../../contexts/SessionContext'
import { useOrder } from '../../contexts/OrderContext'
import { useConfig } from '../../contexts/ConfigContext'
import { useCustomer } from '../../contexts/CustomerContext'
import { JOURNEY_BUS_EVENTS } from '../../utils/journeyBusEvents'
import { toJourneyEvent } from '../../utils/journeyEvents'

const CUSTOMER_LEVEL = 3
const CART_EVENTS = ['product_added', 'cart_product_removed', 'checkout_started']
const SESSION_EVENTS = ['singup_user', 'user_logged_in']

const safe = (fn) => (...args) => {
  try {
    fn(...args)
  } catch (e) {}
}

const isPaused = (sessionUser, customerUser) => {
  if (customerUser) return true
  const level = sessionUser?.level
  return level !== undefined && level !== null && Number(level) !== CUSTOMER_LEVEL
}

const identifiableId = (user) => user && user.id !== undefined && user.id !== null && !user.guest_id
  ? String(user.id)
  : null

export const CustomerJourney = ({ client, platform, baseProperties, buffer }) => {
  const [events] = useEvent()
  const [session] = useSession()
  const [orderState] = useOrder()
  const [configState] = useConfig()
  const [customerState] = useCustomer()

  const auth = session?.auth
  const sessionUser = session?.user
  const paused = isPaused(sessionUser, customerState?.user)
  const hasClient = Boolean(client)

  const latest = useRef({})
  latest.current = {
    client,
    platform,
    baseProperties,
    buffer,
    auth,
    sessionUser,
    paused,
    orderType: orderState?.options?.type,
    currency: configState?.configs?.stripe_currency?.value
  }
  const startedRef = useRef(false)
  const identifiedRef = useRef(null)
  const signedUpRef = useRef(null)
  const placedRef = useRef(new Set())
  const storeNamesRef = useRef({})

  const register = () => {
    const current = latest.current
    current.client.register({ platform: current.platform, ...current.baseProperties })
  }

  const identifyAs = (id) => {
    if (identifiedRef.current === id) return
    const previous = identifiedRef.current
    identifiedRef.current = id
    if (previous) {
      latest.current.client.reset()
      register()
    }
    latest.current.client.identify(id)
  }

  const syncIdentity = () => {
    const current = latest.current
    if (!current.client || current.paused) return
    const id = current.auth ? identifiableId(current.sessionUser) : null
    if (id) {
      identifyAs(id)
    } else if (identifiedRef.current) {
      identifiedRef.current = null
      current.client.reset()
      register()
    }
  }

  const learnStore = (id, name) => {
    if (id !== undefined && id !== null && typeof name === 'string' && name) storeNamesRef.current[id] = name
  }

  const handle = (name, args, time) => {
    const current = latest.current
    if (!current.client || current.paused) return
    const [payload] = args
    if (SESSION_EVENTS.includes(name) && isPaused(payload, null)) return
    if (name === 'store_viewed') learnStore(payload?.id, payload?.name)
    if (CART_EVENTS.includes(name)) args.forEach((arg) => learnStore(arg?.business_id, arg?.business?.name))
    if (name === 'singup_user') {
      const id = identifiableId(payload)
      if (id) {
        signedUpRef.current = id
        identifyAs(id)
      }
    }
    if (name === 'user_logged_in') {
      const id = identifiableId(payload)
      if (!id) return
      if (id === signedUpRef.current) {
        signedUpRef.current = null
        return
      }
      if (time === undefined && id === identifiedRef.current) return
      identifyAs(id)
    }
    if (name === 'order_placed') {
      const key = payload?.id ?? payload?.order_id
      if (key !== undefined && key !== null) {
        if (placedRef.current.has(String(key))) return
        placedRef.current.add(String(key))
      }
    }
    const event = toJourneyEvent(name, args, {
      orderType: current.orderType,
      currency: current.currency,
      storeNames: storeNamesRef.current
    })
    if (!event) return
    if (time === undefined) current.client.track(event.name, event.properties)
    else current.client.track(event.name, event.properties, time)
  }

  useEffect(() => {
    if (!hasClient) return
    if (!startedRef.current) {
      startedRef.current = true
      safe(register)()
      safe(syncIdentity)()
      let entries = []
      safe(() => { entries = latest.current.buffer?.drain() || [] })()
      if (Array.isArray(entries)) entries.forEach((entry) => safe(() => handle(entry.name, entry.args || [], entry.time))())
      safe(syncIdentity)()
    }
    const listeners = JOURNEY_BUS_EVENTS.map((name) => {
      const listener = safe((...args) => handle(name, args))
      events.on(name, listener)
      return { name, listener }
    })
    return () => {
      listeners.forEach(({ name, listener }) => events.off(name, listener))
    }
  }, [hasClient, events])

  useEffect(() => {
    if (hasClient) safe(syncIdentity)()
  }, [hasClient, auth, sessionUser?.id, sessionUser?.guest_id, paused])

  return null
}

CustomerJourney.propTypes = {
  client: PropTypes.shape({
    track: PropTypes.func,
    identify: PropTypes.func,
    reset: PropTypes.func,
    register: PropTypes.func
  }),
  platform: PropTypes.oneOf(['web', 'ios', 'android']),
  baseProperties: PropTypes.object,
  buffer: PropTypes.shape({
    drain: PropTypes.func,
    stop: PropTypes.func
  })
}
