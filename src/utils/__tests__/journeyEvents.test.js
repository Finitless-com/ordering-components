import { describe, it, expect } from 'vitest'
import { toPlacedOrder } from '../../contexts/OrderContext/placedOrder'
import { JOURNEY_BUS_EVENTS, ORDER_TYPE_KEYS, toJourneyEvent } from '../journeyEvents'

describe('toJourneyEvent', () => {
  it('maps product_added from the product form shape', () => {
    expect(toJourneyEvent('product_added',
      [{ id: 5, name: 'Pizza', price: 90, quantity: 2, total: 200, businessId: 7 }, { business_id: 7, business: { name: 'Roma' } }],
      { orderType: 2, currency: 'MXN' }
    )).toEqual({ name: 'Product Added', properties: { product_id: 5, product_name: 'Pizza', price: 90, quantity: 2, value: 200, store_id: 7, store_name: 'Roma', order_type: 'pickup', currency: 'MXN' } })
  })

  it('maps product_added from the quick add shape and learns the store name from storeNames', () => {
    expect(toJourneyEvent('product_added',
      [{ id: 5, name: 'Pizza', price: 90, quantity: 1, business_id: 7 }, { business_id: 7 }],
      { orderType: 1, storeNames: { 7: 'Roma' } }
    )).toEqual({ name: 'Product Added', properties: { product_id: 5, product_name: 'Pizza', price: 90, quantity: 1, value: 90, store_id: 7, store_name: 'Roma', order_type: 'delivery' } })
  })

  it('sends what it has when data is missing and never throws', () => {
    expect(toJourneyEvent('product_added', [{ id: 5 }, undefined], {})).toEqual({ name: 'Product Added', properties: { product_id: 5 } })
    expect(toJourneyEvent('checkout_started', [undefined], {})).toEqual({ name: 'Checkout Started', properties: {} })
    expect(toJourneyEvent('order_placed', [{}], { orderType: 99 })).toEqual({ name: 'Order Placed', properties: {} })
  })

  it('prefers the order own type over the one in progress', () => {
    expect(toJourneyEvent('order_placed',
      [{ id: 'uuid-1', order_id: 31, business_id: 7, business: { name: 'Roma' }, total: 250, tax_total: 20, delivery_zone_price: 30, paymethod: 'cash', delivery_type: 1, products_count: 3 }],
      { orderType: 2, currency: 'MXN' }
    )).toEqual({ name: 'Order Placed', properties: { order_id: 31, store_id: 7, store_name: 'Roma', total: 250, tax: 20, delivery_fee: 30, payment_method: 'cash', products_count: 3, order_type: 'delivery', currency: 'MXN' } })
  })

  it('returns null for a bus event outside the list', () => {
    expect(toJourneyEvent('cart_updated', [{}], {})).toBeNull()
  })

  it('maps store_list_viewed', () => {
    expect(toJourneyEvent('store_list_viewed', [{ stores_count: 12 }], { orderType: 3, currency: 'USD' }))
      .toEqual({ name: 'Store List Viewed', properties: { stores_count: 12, order_type: 'eat_in', currency: 'USD' } })
  })

  it('maps store_viewed', () => {
    expect(toJourneyEvent('store_viewed', [{ id: 7, name: 'Roma', slug: 'roma' }], { orderType: 4 }))
      .toEqual({ name: 'Store Viewed', properties: { store_id: 7, store_name: 'Roma', store_slug: 'roma', order_type: 'curbside' } })
  })

  it('maps product_viewed from the business of the screen', () => {
    expect(toJourneyEvent('product_viewed',
      [{ id: 5, name: 'Pizza', price: 90, business_id: 3 }, { business: { id: 7, name: 'Roma' } }],
      { orderType: 5, currency: 'MXN' }
    )).toEqual({ name: 'Product Viewed', properties: { product_id: 5, product_name: 'Pizza', price: 90, store_id: 7, store_name: 'Roma', order_type: 'drive_thru', currency: 'MXN' } })
  })

  it('maps product_viewed falling back to the product business and storeNames', () => {
    expect(toJourneyEvent('product_viewed',
      [{ id: 5, name: 'Pizza', price: 90, businessId: 7 }, {}],
      { orderType: 6, storeNames: { 7: 'Roma' } }
    )).toEqual({ name: 'Product Viewed', properties: { product_id: 5, product_name: 'Pizza', price: 90, store_id: 7, store_name: 'Roma', order_type: 'seat_delivery' } })
  })

  it('maps cart_product_removed like product_added', () => {
    expect(toJourneyEvent('cart_product_removed',
      [{ id: 5, name: 'Pizza', price: 90, quantity: 2, business_id: 7 }, { business_id: 7, business: { name: 'Roma' } }],
      { orderType: 7, currency: 'MXN' }
    )).toEqual({ name: 'Product Removed', properties: { product_id: 5, product_name: 'Pizza', price: 90, quantity: 2, value: 180, store_id: 7, store_name: 'Roma', order_type: 'catering_delivery', currency: 'MXN' } })
  })

  it('maps checkout_started and sums the quantities', () => {
    expect(toJourneyEvent('checkout_started',
      [{ uuid: 'abc', business_id: 7, business: { name: 'Roma' }, total: 250, products: [{ quantity: 2 }, { quantity: 1 }] }],
      { orderType: 8, currency: 'MXN' }
    )).toEqual({ name: 'Checkout Started', properties: { cart_id: 'abc', store_id: 7, store_name: 'Roma', total: 250, products_count: 3, order_type: 'catering_pickup', currency: 'MXN' } })
  })

  it('sends the order_id, else an order uuid that is not the cart id, else none', () => {
    const idOf = (order) => toJourneyEvent('order_placed', [order], {}).properties
    expect(idOf({ id: 'order-1', cart_id: 'cart-1', order_id: 31 }).order_id).toBe(31)
    expect(idOf({ id: 'order-1', cart_id: 'cart-1' }).order_id).toBe('order-1')
    expect(idOf({ id: 'cart-1', cart_id: 'cart-1' })).not.toHaveProperty('order_id')
    expect(idOf({ id: 'cart-1', cart_id: 'cart-1', order_uuid: 'cart-1' }).order_id).toBe('cart-1')
    expect(idOf({ id: 'cart-1', cart_id: 'cart-1', order_number: 262, order_uuid: 'cart-1' }).order_id).toBe(262)
    expect(idOf({ id: 'cart-1', cart_id: 'cart-1', order_number: 262, order_id: 31 }).order_id).toBe(262)
    expect(idOf({ id: 9 }).order_id).toBe(9)
  })

  it('sends the order id of an order built by toPlacedOrder from each real answer', () => {
    const idOf = (cart) => toJourneyEvent('order_placed', [toPlacedOrder(cart)], {}).properties
    expect(idOf({ uuid: 'cart-1', business_id: 7, order: { uuid: 'cart-1', is_appointment: false }, order_id: 262 }).order_id).toBe(262)
    expect(idOf({ uuid: 'cart-1', order: { id: 262, uuid: 'cart-1' } }).order_id).toBe(262)
    expect(idOf({ uuid: 'cart-2', order: { uuid: 'cart-2' } }).order_id).toBe('cart-2')
    expect(idOf({ uuid: 'cart-1', business_id: 7 })).not.toHaveProperty('order_id')
  })

  it('sends no products_count for an empty or missing product list', () => {
    expect(toJourneyEvent('checkout_started', [{ uuid: 'abc', products: [] }], {}).properties).not.toHaveProperty('products_count')
    expect(toJourneyEvent('checkout_started', [{ uuid: 'abc' }], {}).properties).not.toHaveProperty('products_count')
  })

  it('maps checkout_started learning the store name from storeNames', () => {
    expect(toJourneyEvent('checkout_started',
      [{ uuid: 'abc', business_id: 7, total: 100, products: [{ quantity: 1 }] }],
      { orderType: 9, storeNames: { 7: 'Roma' } }
    )).toEqual({ name: 'Checkout Started', properties: { cart_id: 'abc', store_id: 7, store_name: 'Roma', total: 100, products_count: 1, order_type: 'reservation' } })
  })

  it('maps singup_user', () => {
    expect(toJourneyEvent('singup_user', [{ id: 1, email: 'a@b.c' }], { orderType: 1, currency: 'MXN' }))
      .toEqual({ name: 'Signed Up', properties: { order_type: 'delivery', currency: 'MXN' } })
  })

  it('maps user_logged_in', () => {
    expect(toJourneyEvent('user_logged_in', [{ id: 1 }], { currency: 'MXN' }))
      .toEqual({ name: 'Logged In', properties: { currency: 'MXN' } })
  })

  it('keeps zero and false values', () => {
    expect(toJourneyEvent('order_placed', [{ id: 9, total: 0, tax_total: 0, delivery_zone_price: 0 }], {}))
      .toEqual({ name: 'Order Placed', properties: { order_id: 9, total: 0, tax: 0, delivery_fee: 0 } })
  })

  it('returns an event for every name in the list', () => {
    JOURNEY_BUS_EVENTS.forEach((name) => {
      expect(toJourneyEvent(name, [{}], {})).not.toBeNull()
    })
  })

  it('exposes the order type keys', () => {
    expect(ORDER_TYPE_KEYS[1]).toBe('delivery')
    expect(ORDER_TYPE_KEYS[9]).toBe('reservation')
  })
})
