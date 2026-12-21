import { JOURNEY_BUS_EVENTS } from './journeyBusEvents'

export const createJourneyBuffer = (emitter, { limit = 50, now = Date.now } = {}) => {
  let entries = []
  const listeners = []

  const stop = () => {
    entries = []
    while (listeners.length) {
      const { name, listener } = listeners.pop()
      try {
        emitter.off(name, listener)
      } catch (e) {}
    }
  }

  JOURNEY_BUS_EVENTS.forEach((name) => {
    const listener = (...args) => {
      try {
        entries.push({ name, args, time: now() })
        if (entries.length > limit) entries.shift()
      } catch (e) {}
    }
    emitter.on(name, listener)
    listeners.push({ name, listener })
  })

  const drain = () => {
    const taken = entries
    stop()
    return taken
  }

  return { drain, stop }
}
