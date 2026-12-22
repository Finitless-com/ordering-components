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
})
