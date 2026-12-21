import { describe, it, expect } from 'vitest'
import { Emitter } from '../../components/Emitter'
import { JOURNEY_BUS_EVENTS } from '../journeyBusEvents'
import { createJourneyBuffer } from '../journeyBuffer'

const listenerCount = (emitter) => JOURNEY_BUS_EVENTS.reduce((total, name) => total + (emitter._events[name] || []).length, 0)

describe('createJourneyBuffer', () => {
  it('keeps what the list emits in order with the time of now, and ignores the rest', () => {
    const emitter = new Emitter()
    let tick = 0
    const buffer = createJourneyBuffer(emitter, { now: () => ++tick })
    const first = { id: 1 }
    emitter.emit('store_viewed', first, 'a')
    emitter.emit('not_in_the_list', 'x')
    emitter.emit('product_viewed')
    const entries = buffer.drain()
    expect(entries).toEqual([
      { name: 'store_viewed', args: [first, 'a'], time: 1 },
      { name: 'product_viewed', args: [], time: 2 }
    ])
    expect(entries[0].args[0]).toBe(first)
  })

  it('drops the oldest entries past the limit', () => {
    const emitter = new Emitter()
    const buffer = createJourneyBuffer(emitter, { limit: 2 })
    emitter.emit('store_viewed', 1)
    emitter.emit('product_viewed', 2)
    emitter.emit('product_added', 3)
    expect(buffer.drain().map(entry => entry.name)).toEqual(['product_viewed', 'product_added'])
  })

  it('stops listening after drain and a second drain is empty', () => {
    const emitter = new Emitter()
    const buffer = createJourneyBuffer(emitter)
    emitter.emit('store_viewed', 1)
    expect(buffer.drain()).toHaveLength(1)
    emitter.emit('store_viewed', 2)
    expect(buffer.drain()).toEqual([])
    expect(listenerCount(emitter)).toBe(0)
    buffer.stop()
    expect(buffer.drain()).toEqual([])
  })

  it('clears and stops listening on stop, safe to repeat', () => {
    const emitter = new Emitter()
    const buffer = createJourneyBuffer(emitter)
    emitter.emit('store_viewed', 1)
    expect(buffer.stop()).toBeUndefined()
    buffer.stop()
    emitter.emit('store_viewed', 2)
    expect(buffer.drain()).toEqual([])
    expect(listenerCount(emitter)).toBe(0)
  })

  it('never throws toward the emitter even when now throws', () => {
    const emitter = new Emitter()
    const buffer = createJourneyBuffer(emitter, { now: () => { throw new Error('clock') } })
    expect(() => emitter.emit('store_viewed', 1)).not.toThrow()
    expect(buffer.drain()).toEqual([])
  })
})
