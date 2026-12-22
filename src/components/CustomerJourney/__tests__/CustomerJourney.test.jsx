import React, { useEffect } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render } from '@testing-library/react'
import { CustomerJourney } from '../index'
import { EventProvider, useEvent } from '../../../contexts/EventContext'
import { JOURNEY_BUS_EVENTS } from '../../../utils/journeyBusEvents'

const mocks = vi.hoisted(() => ({
  session: null,
  order: null,
  config: null,
  customer: null
}))

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [mocks.session, {}]
}))

vi.mock('../../../contexts/OrderContext', () => ({
  useOrder: () => [mocks.order, {}]
}))

vi.mock('../../../contexts/ConfigContext', () => ({
  useConfig: () => [mocks.config]
}))

vi.mock('../../../contexts/CustomerContext', () => ({
  useCustomer: () => [mocks.customer, {}]
}))

const EventProbe = ({ onReady }) => {
  const [events] = useEvent()
  useEffect(() => {
    onReady(events)
  }, [events, onReady])
  return null
}

const makeClient = () => ({
  track: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
  register: vi.fn()
})

const setup = (props = {}) => {
  const ref = { events: null }
  const onReady = (events) => { ref.events = events }
  const tree = (extra = {}) => (
    <EventProvider>
      <EventProbe onReady={onReady} />
      <CustomerJourney platform='web' {...props} {...extra} />
    </EventProvider>
  )
  const utils = render(tree())
  return { ...utils, ref, rerenderWith: (extra) => utils.rerender(tree(extra)) }
}

const trackedNames = (client) => client.track.mock.calls.map(([name]) => name)

const clearClient = (client) => {
  Object.keys(client).forEach((method) => client[method].mockClear())
}

const callOrder = (client) => {
  const calls = []
  Object.keys(client).forEach((method) => {
    client[method].mock.invocationCallOrder.forEach((order, index) => {
      calls.push({ order, method, args: client[method].mock.calls[index] })
    })
  })
  return calls.sort((a, b) => a.order - b.order).map(({ method, args }) => [method, ...args])
}

describe('CustomerJourney', () => {
  beforeEach(() => {
    mocks.session = { auth: false, user: null, token: null, loading: false }
    mocks.order = { options: { type: 1 } }
    mocks.config = { configs: { stripe_currency: { value: 'USD' } }, loading: false }
    mocks.customer = { user: null, loading: false }
  })

  it('registers the platform and the base properties on mount and renders nothing', () => {
    const client = makeClient()
    const { container } = setup({ client, baseProperties: { app_version: '2.1.0' } })
    expect(client.register).toHaveBeenCalledTimes(1)
    expect(client.register).toHaveBeenCalledWith({ platform: 'web', app_version: '2.1.0' })
    expect(container.innerHTML).toBe('')
  })

  it('does nothing and listens to nothing without a client', () => {
    const { ref } = setup()
    JOURNEY_BUS_EVENTS.forEach((name) => {
      expect(ref.events._events[name] || []).toHaveLength(0)
    })
  })

  it('keeps the latest client without registering again when the host passes a new one', () => {
    const first = makeClient()
    const second = makeClient()
    const { ref, rerenderWith } = setup({ client: first })
    rerenderWith({ client: second })
    ref.events.emit('store_list_viewed', { stores_count: 2 })
    expect(first.register).toHaveBeenCalledTimes(1)
    expect(second.register).not.toHaveBeenCalled()
    expect(first.track).not.toHaveBeenCalled()
    expect(second.track).toHaveBeenCalledWith('Store List Viewed', { stores_count: 2, order_type: 'delivery', currency: 'USD' })
  })

  it('sends every bus event of the list with its standard name, the order type and the currency', () => {
    const client = makeClient()
    const { ref } = setup({ client })
    const cart = { uuid: 'c1', business_id: 7, business: { name: 'Roma' }, total: 10, products: [{ quantity: 1 }] }
    const product = { id: 1, name: 'Burger', price: 10, quantity: 1 }
    ref.events.emit('store_list_viewed', { stores_count: 3 })
    ref.events.emit('store_viewed', { id: 7, name: 'Roma', slug: 'roma' })
    ref.events.emit('product_viewed', product, { business: { id: 7, name: 'Roma' } })
    ref.events.emit('product_added', product, cart)
    ref.events.emit('cart_product_removed', product, cart)
    ref.events.emit('checkout_started', cart)
    ref.events.emit('order_placed', { id: 99, business_id: 7, total: 12 })
    ref.events.emit('singup_user', { id: 5 })
    ref.events.emit('user_logged_in', { id: 6 })
    expect(trackedNames(client)).toEqual([
      'Store List Viewed',
      'Store Viewed',
      'Product Viewed',
      'Product Added',
      'Product Removed',
      'Checkout Started',
      'Order Placed',
      'Signed Up',
      'Logged In'
    ])
    client.track.mock.calls.forEach(([, properties]) => {
      expect(properties).toEqual(expect.objectContaining({ order_type: 'delivery', currency: 'USD' }))
    })
  })

  it('does not let a throwing client reach the emitter', () => {
    const client = makeClient()
    client.track.mockImplementation(() => { throw new Error('tracker down') })
    const { ref } = setup({ client })
    expect(() => ref.events.emit('product_added', { id: 1, name: 'Burger' }, { business_id: 7 })).not.toThrow()
    expect(client.track).toHaveBeenCalledWith('Product Added', expect.objectContaining({ product_id: 1 }))
  })

  it('identifies a restored session without sending Logged In', () => {
    mocks.session = { auth: true, user: { id: 3, level: 3 }, token: 't', loading: false }
    const client = makeClient()
    setup({ client })
    expect(client.identify).toHaveBeenCalledWith('3')
    expect(client.reset).not.toHaveBeenCalled()
    expect(trackedNames(client)).not.toContain('Logged In')
  })

  it('identifies and then sends Logged In when a customer logs in', () => {
    const client = makeClient()
    const { ref } = setup({ client })
    clearClient(client)
    ref.events.emit('user_logged_in', { id: 3, level: 3 })
    expect(callOrder(client)).toEqual([
      ['identify', '3'],
      ['track', 'Logged In', { order_type: 'delivery', currency: 'USD' }]
    ])
  })

  it('sends no Logged In and does not reset when the identified customer is announced as logged in again', () => {
    mocks.session = { auth: true, user: { id: 3, level: 3 }, token: 't', loading: false }
    const client = makeClient()
    const { ref } = setup({ client })
    clearClient(client)
    ref.events.emit('user_logged_in', { id: 3, level: 3 })
    expect(client.track).not.toHaveBeenCalled()
    expect(client.reset).not.toHaveBeenCalled()
    expect(client.identify).not.toHaveBeenCalled()
  })

  it('sends the Logged In of a buffered login of the customer the session already holds', () => {
    mocks.session = { auth: true, user: { id: 7, level: 3 }, token: 't', loading: false }
    const client = makeClient()
    const buffer = {
      drain: vi.fn(() => [{ name: 'user_logged_in', args: [{ id: 7, level: 3 }], time: 1000 }]),
      stop: vi.fn()
    }
    setup({ client, buffer })
    expect(trackedNames(client)).toEqual(['Logged In'])
  })

  it('sends one Signed Up and no Logged In when the same id signs up and then logs in', () => {
    const client = makeClient()
    const { ref, rerenderWith } = setup({ client })
    ref.events.emit('singup_user', { id: 3 })
    ref.events.emit('user_logged_in', { id: 3 })
    mocks.session = { auth: true, user: { id: 3, level: 3 }, token: 't', loading: false }
    rerenderWith({})
    expect(trackedNames(client)).toEqual(['Signed Up'])
    expect(client.identify).toHaveBeenCalledTimes(1)
    expect(client.identify).toHaveBeenCalledWith('3')
    expect(client.reset).not.toHaveBeenCalled()
    mocks.session = { auth: false, user: null, token: null, loading: false }
    rerenderWith({})
    ref.events.emit('user_logged_in', { id: 3 })
    expect(trackedNames(client)).toEqual(['Signed Up', 'Logged In'])
  })

  it('never identifies a guest nor sends their Logged In, but sends their cart events', () => {
    mocks.session = { auth: true, user: { id: 9, guest_id: 'g-1' }, token: 't', loading: false }
    const client = makeClient()
    const { ref } = setup({ client })
    ref.events.emit('user_logged_in', { id: 9, guest_id: 'g-1' })
    ref.events.emit('product_added', { id: 1, name: 'Burger' }, { business_id: 7 })
    expect(client.identify).not.toHaveBeenCalled()
    expect(trackedNames(client)).toEqual(['Product Added'])
  })

  it('resets, registers again and identifies B when B logs in with A identified', () => {
    mocks.session = { auth: true, user: { id: 'A', level: 3 }, token: 't', loading: false }
    const client = makeClient()
    const { rerenderWith } = setup({ client, baseProperties: { app: 'demo' } })
    expect(client.identify).toHaveBeenCalledWith('A')
    clearClient(client)
    mocks.session = { auth: true, user: { id: 'B', level: 3 }, token: 't', loading: false }
    rerenderWith({})
    expect(callOrder(client)).toEqual([
      ['reset'],
      ['register', { platform: 'web', app: 'demo' }],
      ['identify', 'B']
    ])
  })

  it('resets and registers again when the session ends', () => {
    mocks.session = { auth: true, user: { id: 3, level: 3 }, token: 't', loading: false }
    const client = makeClient()
    const { rerenderWith } = setup({ client })
    expect(client.identify).toHaveBeenCalledWith('3')
    clearClient(client)
    mocks.session = { auth: false, user: null, token: null, loading: false }
    rerenderWith({})
    expect(callOrder(client)).toEqual([
      ['reset'],
      ['register', { platform: 'web' }]
    ])
  })

  it('sends Order Placed once per order', () => {
    const client = makeClient()
    const { ref } = setup({ client })
    ref.events.emit('order_placed', { id: 99, total: 12 })
    ref.events.emit('order_placed', { id: 99, total: 12 })
    ref.events.emit('order_placed', { order_id: 100 })
    ref.events.emit('order_placed', { order_id: 100 })
    ref.events.emit('order_placed', { total: 1 })
    ref.events.emit('order_placed', { total: 1 })
    expect(trackedNames(client)).toEqual(['Order Placed', 'Order Placed', 'Order Placed', 'Order Placed'])
  })

  it.each([
    ['a staff member orders for a customer', () => { mocks.customer = { user: { id: 50 }, loading: false } }],
    ['the session user is not a customer', () => { mocks.session = { auth: true, user: { id: 2, level: 0 }, token: 't', loading: false } }]
  ])('tracks and identifies nothing while %s', (_, arrange) => {
    arrange()
    const client = makeClient()
    const { ref } = setup({ client })
    ref.events.emit('product_added', { id: 1, name: 'Burger' }, { business_id: 7 })
    ref.events.emit('user_logged_in', { id: 2 })
    ref.events.emit('order_placed', { id: 99 })
    expect(client.track).not.toHaveBeenCalled()
    expect(client.identify).not.toHaveBeenCalled()
  })

  it.each([
    ['user_logged_in'],
    ['singup_user']
  ])('never identifies nor tracks a staff member whose %s arrives from an anonymous session', (busName) => {
    const client = makeClient()
    const { ref } = setup({ client })
    ref.events.emit(busName, { id: 2, level: 0 })
    expect(client.identify).not.toHaveBeenCalled()
    expect(client.track).not.toHaveBeenCalled()
  })

  it('does not leave a buffered login identified when the session is logged out at start', () => {
    const client = makeClient()
    const buffer = {
      drain: vi.fn(() => [{ name: 'user_logged_in', args: [{ id: 7, level: 3 }], time: 1000 }]),
      stop: vi.fn()
    }
    const { ref } = setup({ client, buffer })
    const identityCalls = callOrder(client).filter(([method]) => method !== 'track')
    expect(identityCalls.slice(-2)).toEqual([
      ['reset'],
      ['register', { platform: 'web' }]
    ])
    client.track.mockClear()
    ref.events.emit('store_list_viewed', { stores_count: 1 })
    expect(client.track).toHaveBeenCalledWith('Store List Viewed', { stores_count: 1, order_type: 'delivery', currency: 'USD' })
  })

  it('ends identified as the session customer after a buffered login of another customer', () => {
    mocks.session = { auth: true, user: { id: 9, level: 3 }, token: 't', loading: false }
    const client = makeClient()
    const buffer = {
      drain: vi.fn(() => [{ name: 'user_logged_in', args: [{ id: 7, level: 3 }], time: 1000 }]),
      stop: vi.fn()
    }
    setup({ client, buffer })
    expect(client.identify).toHaveBeenLastCalledWith('9')
  })

  it('sends the buffered entries with their time before any new event', () => {
    const client = makeClient()
    const buffer = {
      drain: vi.fn(() => [
        { name: 'store_viewed', args: [{ id: 7, name: 'Roma' }], time: 1000 },
        { name: 'product_added', args: [{ id: 1, name: 'Burger' }, { business_id: 7 }], time: 2000 }
      ]),
      stop: vi.fn()
    }
    const { ref } = setup({ client, buffer })
    ref.events.emit('store_list_viewed', { stores_count: 1 })
    expect(buffer.drain).toHaveBeenCalledTimes(1)
    expect(client.track.mock.calls).toEqual([
      ['Store Viewed', { store_id: 7, store_name: 'Roma', order_type: 'delivery', currency: 'USD' }, 1000],
      ['Product Added', expect.objectContaining({ product_id: 1, store_name: 'Roma' }), 2000],
      ['Store List Viewed', { stores_count: 1, order_type: 'delivery', currency: 'USD' }]
    ])
  })

  it('names the store of a cart without a name from the store viewed before', () => {
    const client = makeClient()
    const { ref } = setup({ client })
    ref.events.emit('store_viewed', { id: 7, name: 'Roma' })
    ref.events.emit('product_added', { id: 1, name: 'Burger', quantity: 1 }, { business_id: 7 })
    expect(client.track).toHaveBeenLastCalledWith('Product Added', expect.objectContaining({ store_id: 7, store_name: 'Roma' }))
  })

  it('removes all of its listeners from the emitter on unmount', () => {
    const client = makeClient()
    const { ref, unmount } = setup({ client })
    const emitter = ref.events
    JOURNEY_BUS_EVENTS.forEach((name) => {
      expect(emitter._events[name]).toHaveLength(1)
    })
    unmount()
    JOURNEY_BUS_EVENTS.forEach((name) => {
      expect(emitter._events[name]).toHaveLength(0)
    })
    emitter.emit('product_added', { id: 1 }, { business_id: 7 })
    expect(client.track).not.toHaveBeenCalled()
  })
})
