/**
 * The delivery quote of a cart: api-core prices a delivery with the driver
 * company that will take it. The cart carries `delivery_quote` (null when
 * nobody quotes it; else `status` ok | error | pending, `fee` and `error`) and
 * `valid_delivery_quote` (false: it cannot be ordered with that quote).
 */
export const DELIVERY_QUOTE_ERRORS = [
  'invalid_phone', 'invalid_address', 'out_of_area', 'cash_not_supported', 'business_incomplete', 'unavailable', 'other'
]

const REFUSAL_PREFIX = 'cart.delivery_quote.'

/** The known error of a code; `other` for any other code. */
export const toDeliveryQuoteError = (code) => DELIVERY_QUOTE_ERRORS.includes(code) ? code : 'other'

/** The cart changed and nobody has asked for its new quote: only reading the cart asks for it. */
export const isDeliveryQuotePending = (cart) => cart?.delivery_quote?.status === 'pending'

export const isDeliveryQuoteBlocked = (cart) =>
  cart?.delivery_quote?.status === 'error' && cart?.valid_delivery_quote === false

/** The quote is the only reason the cart is not valid: everything else about it can be ordered. */
export const isOnlyDeliveryQuoteInvalid = (cart) => (
  isDeliveryQuoteBlocked(cart) &&
  ['valid_schedule', 'valid_address', 'valid_products', 'valid_preorder'].every(key => cart[key] !== false)
)

/** The delivery quote errors among the `error_codes` of a refused place, in order. */
export const deliveryQuoteRefusals = (errorCodes) => (Array.isArray(errorCodes) ? errorCodes : [])
  .filter(code => typeof code === 'string' && code.startsWith(REFUSAL_PREFIX))
  .map(code => toDeliveryQuoteError(code.slice(REFUSAL_PREFIX.length)))

/**
 * Whether the quote and the new total explain every message of a refused
 * place, so the screen can show them in place of an alert.
 */
export const isDeliveryQuoteRefusal = ({ messages, refusals, totalChanged }) => {
  const known = refusals.length + (totalChanged ? 1 : 0)
  return known > 0 && (Array.isArray(messages) ? messages.length : 1) <= known
}

/**
 * The quote error of each cart of a refused group place, by cart uuid. The API
 * answers one code per refused store, and its message starts with the store's name.
 */
export const groupDeliveryQuoteRefusals = ({ messages, refusals, carts }) => {
  const errors = {}
  const pending = [...refusals]
  const names = Array.isArray(messages) ? messages : []
  names.forEach(message => {
    const cart = carts.find(({ uuid, business }) =>
      !errors[uuid] && business?.name && typeof message === 'string' && message.startsWith(`${business.name}: `))
    if (cart && pending.length) errors[cart.uuid] = pending.shift()
  })
  return { errors, complete: pending.length === 0 }
}
