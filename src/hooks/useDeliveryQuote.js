import { useEffect, useRef, useState } from 'react'
import { useOrder } from '../contexts/OrderContext'
import { isDeliveryQuoteBlocked, isDeliveryQuotePending, toDeliveryQuoteError } from '../utils/deliveryQuote'

/**
 * The delivery quote of a cart, ready for a screen. While the cart is
 * `pending` it reads the cart again, once per change of what the quote depends
 * on; a read that fails, or that comes back `pending`, ends as an
 * `unavailable` error the customer can retry, never as an endless wait.
 *
 * @param {object} cart
 * @param {object} [options]
 * @param {boolean} [options.placing] The order is being placed: the cart keeps what it shows
 * @returns {{ status: null|'calculating'|'ok'|'standard'|'blocked', error: string|null, fee: number|null, refresh: function }}
 * `status` is null when the cart is not quoted, `ok` when it is, `standard` when the quote failed
 * but the order may go on at the store's fee, and `blocked` when it may not.
 */
export const useDeliveryQuote = (cart, { placing = false } = {}) => {
  const [orderState, { refreshCart }] = useOrder()
  const [failedKey, setFailedKey] = useState(null)
  const [requests, setRequests] = useState(0)
  const mounted = useRef(true)

  const uuid = cart?.uuid
  const pending = isDeliveryQuotePending(cart)
  const options = orderState?.options
  const loading = Boolean(orderState?.loading)
  const key = pending && uuid
    ? [uuid, options?.address_id, options?.type, options?.moment, cart?.paymethod_id].join('|')
    : null

  const read = async (readKey) => {
    if (!uuid || typeof refreshCart !== 'function') return
    setFailedKey(null)
    setRequests(count => count + 1)
    const response = await refreshCart(uuid)
    if (!mounted.current) return response
    setRequests(count => count - 1)
    if (!response?.superseded && (response?.error || isDeliveryQuotePending(response?.result))) setFailedKey(readKey)
    return response
  }

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    if (key && !loading) read(key)
  }, [key, loading])

  const refresh = () => read(key)
  const quote = cart?.delivery_quote
  const failed = pending && failedKey === key && requests === 0
  const calculating = !placing && !failed && (pending || requests > 0 || (loading && Boolean(quote)))

  let status = null
  let error = null
  if (calculating) status = 'calculating'
  else if (failed) {
    status = 'blocked'
    error = 'unavailable'
  } else if (isDeliveryQuoteBlocked(cart)) {
    status = 'blocked'
    error = toDeliveryQuoteError(quote.error)
  } else if (quote?.status === 'error') {
    status = 'standard'
    error = toDeliveryQuoteError(quote.error)
  } else if (quote?.status === 'ok') status = 'ok'

  return { status, error, fee: status === 'ok' ? quote.fee ?? null : null, refresh }
}
