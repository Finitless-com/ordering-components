import { describe, expect, it } from 'vitest'
import {
  deliveryQuoteRefusals,
  groupDeliveryQuoteRefusals,
  isDeliveryQuoteBlocked,
  isDeliveryQuoteRefusal,
  isOnlyDeliveryQuoteInvalid,
  toDeliveryQuoteError
} from '../deliveryQuote'
import { getEligibleCartUuids } from '../../components/MultiCartCreate/getEligibleCartUuids'

const blocked = {
  uuid: 'c32929e7-167a-4f04-a1d3-eb40ffcc2d3f',
  business_id: 3,
  valid: false,
  valid_delivery_quote: false,
  delivery_quote: { status: 'error', error: 'out_of_area' }
}

describe('deliveryQuote', () => {
  it('treats an unknown code as other', () => {
    expect(toDeliveryQuoteError('invalid_phone')).toBe('invalid_phone')
    expect(toDeliveryQuoteError('new_code')).toBe('other')
    expect(toDeliveryQuoteError(null)).toBe('other')
  })

  it('blocks only when the cart cannot be ordered with its quote', () => {
    expect(isDeliveryQuoteBlocked(blocked)).toBe(true)
    expect(isDeliveryQuoteBlocked({ ...blocked, valid_delivery_quote: true })).toBe(false)
    expect(isDeliveryQuoteBlocked({ delivery_quote: null })).toBe(false)
    expect(isOnlyDeliveryQuoteInvalid({ ...blocked, valid_products: false })).toBe(false)
  })

  it('reads the quote codes of a refusal and ignores the others', () => {
    expect(deliveryQuoteRefusals(['cart.checkout_in_progress', 'cart.delivery_quote.new', 'cart.delivery_quote.unavailable'])).toEqual(['other', 'unavailable'])
    expect(deliveryQuoteRefusals(undefined)).toEqual([])
  })

  it('explains a refusal only when no message is left over', () => {
    expect(isDeliveryQuoteRefusal({ messages: ['a', 'b'], refusals: ['other'], totalChanged: true })).toBe(true)
    expect(isDeliveryQuoteRefusal({ messages: ['a', 'b'], refusals: ['other'], totalChanged: false })).toBe(false)
    expect(isDeliveryQuoteRefusal({ messages: ['a'], refusals: [], totalChanged: false })).toBe(false)
  })

  it('gives each refused store its error', () => {
    const carts = [{ uuid: 'a', business: { name: 'Bakery' } }, { uuid: 'b', business: { name: 'Wine' } }]
    const messages = ['Wine: no', 'Bakery: phone', 'Total changed']
    expect(groupDeliveryQuoteRefusals({ messages, refusals: ['other', 'invalid_phone'], carts })).toEqual({ errors: { b: 'other', a: 'invalid_phone' }, complete: true })
    expect(groupDeliveryQuoteRefusals({ messages: ['?'], refusals: ['other'], carts })).toEqual({ errors: {}, complete: false })
  })

  it('groups a blocked cart only when asked', () => {
    expect(getEligibleCartUuids([blocked])).toEqual([])
    expect(getEligibleCartUuids([blocked], { keepQuoteBlockedCarts: true })).toEqual([blocked.uuid])
  })
})
