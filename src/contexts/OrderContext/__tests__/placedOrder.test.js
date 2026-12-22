import { describe, it, expect } from 'vitest'
import { toPlacedOrder } from '../placedOrder'

describe('toPlacedOrder', () => {
  it('keeps every field it had and adds the order type and the product count', () => {
    expect(toPlacedOrder({
      uuid: 'cart-1',
      order: { uuid: 'order-1', id: 31, delivery_type: 2 },
      business: { name: 'Roma' },
      business_id: 7,
      total: 250,
      tax: 20,
      delivery_price: 30,
      paymethod_data: { gateway: 'cash' },
      products: [{ quantity: 2 }, { quantity: 1 }]
    })).toEqual({
      id: 'order-1',
      cart_id: 'cart-1',
      order_id: 31,
      order_number: 31,
      order_uuid: 'order-1',
      business: { name: 'Roma' },
      total: 250,
      tax_total: 20,
      delivery_zone_price: 30,
      business_id: 7,
      paymethod: 'cash',
      delivery_type: 2,
      products_count: 3
    })
  })

  it('falls back to the cart uuid when the cart carries no order', () => {
    expect(toPlacedOrder({ uuid: 'cart-1', business_id: 7 }).id).toBe('cart-1')
  })

  it('carries the cart id so a consumer can tell it from the order id', () => {
    expect(toPlacedOrder({ uuid: 'cart-1', business_id: 7 }).cart_id).toBe('cart-1')
  })

  it('leaves the product count out when the cart lists no products', () => {
    expect(toPlacedOrder({ uuid: 'cart-1' }).products_count).toBeUndefined()
    expect(toPlacedOrder({ uuid: 'cart-1', products: [] }).products_count).toBeUndefined()
  })

  it('takes the order type from the cart when the order does not carry it', () => {
    expect(toPlacedOrder({ uuid: 'cart-1', delivery_type: 3 }).delivery_type).toBe(3)
    expect(toPlacedOrder({ uuid: 'cart-1', order: { uuid: 'o' }, delivery_type: 3 }).delivery_type).toBe(3)
    expect(toPlacedOrder({ uuid: 'cart-1' }).delivery_type).toBeUndefined()
  })

  it('takes the numeric order id from the top of a plain place answer', () => {
    const placed = toPlacedOrder({
      uuid: 'cart-1',
      status: 1,
      business_id: 7,
      total: 250,
      order: { uuid: 'cart-1', is_appointment: false },
      order_id: 262
    })
    expect(placed.order_number).toBe(262)
    expect(placed.order_id).toBeUndefined()
    expect(placed.id).toBe('cart-1')
    expect(placed.order_uuid).toBe('cart-1')
  })

  it('takes the numeric order id of the order when a confirm answer carries it', () => {
    const placed = toPlacedOrder({ uuid: 'cart-1', order: { id: 262, uuid: 'cart-1' } })
    expect(placed.order_number).toBe(262)
    expect(placed.order_id).toBe(262)
    expect(placed.order_uuid).toBe('cart-1')
  })

  it('carries only the order uuid when a cart of a group answer has no numeric id', () => {
    const placed = toPlacedOrder({ uuid: 'cart-2', order: { uuid: 'cart-2' } })
    expect(placed.order_number).toBeUndefined()
    expect(placed.order_id).toBeUndefined()
    expect(placed.order_uuid).toBe('cart-2')
  })

  it('treats a null order id as absent', () => {
    expect(toPlacedOrder({ uuid: 'cart-1', order: { id: null, uuid: 'cart-1' }, order_id: 262 }).order_number).toBe(262)
  })

  it('carries no order id nor order uuid when the answer has no order', () => {
    const placed = toPlacedOrder({ uuid: 'cart-1', business_id: 7 })
    expect(placed.order_number).toBeUndefined()
    expect(placed.order_id).toBeUndefined()
    expect(placed.order_uuid).toBeUndefined()
  })
})
