import { normalizeCartUuid } from '../../utils/normalizeCartUuid'
import { isOnlyDeliveryQuoteInvalid } from '../../utils/deliveryQuote'

export const getEligibleCartUuids = (carts, { keepQuoteBlockedCarts = false } = {}) => Object.values(carts || {})
  .filter(cart => (cart?.valid || (keepQuoteBlockedCarts && isOnlyDeliveryQuoteInvalid(cart))) && cart.status !== 2 && cart.business_id)
  .map(cart => normalizeCartUuid(cart.uuid))
  .filter(Boolean)
