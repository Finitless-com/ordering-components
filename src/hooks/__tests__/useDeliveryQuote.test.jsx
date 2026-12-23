import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const order = vi.hoisted(() => ({ state: { loading: false, options: { type: 1, address_id: 1 } }, refreshCart: vi.fn() }))
vi.mock('../../contexts/OrderContext', () => ({
  useOrder: () => [order.state, { refreshCart: order.refreshCart }]
}))

// eslint-disable-next-line import/first
import { useDeliveryQuote } from '../useDeliveryQuote'

const cart = (quote, valid = true) => ({ uuid: 'c', delivery_quote: quote, valid_delivery_quote: valid })
const pending = cart({ status: 'pending' })
const ok = cart({ status: 'ok', fee: 5 })
const run = (initial, options) => renderHook(({ cart }) => useDeliveryQuote(cart, options), { initialProps: { cart: initial } })
const settle = () => act(async () => {})

describe('useDeliveryQuote', () => {
  beforeEach(() => {
    order.state = { loading: false, options: { type: 1, address_id: 1 } }
    order.refreshCart.mockReset().mockResolvedValue({ error: false, result: ok })
  })

  it.each([
    [cart(null), null, null, null],
    [cart({ status: 'ok', fee: null }), 'ok', null, null],
    [ok, 'ok', null, 5],
    [cart({ status: 'error', error: 'unavailable' }, true), 'standard', 'unavailable', null],
    [cart({ status: 'error', error: 'invalid_phone' }, false), 'blocked', 'invalid_phone', null],
    [cart({ status: 'error', error: 'brand_new' }, false), 'blocked', 'other', null]
  ])('reads %j', (value, status, error, fee) => {
    const { result } = run(value)
    expect(result.current).toMatchObject({ status, error, fee })
    expect(order.refreshCart).not.toHaveBeenCalled()
  })

  it('asks for a pending quote once and stops at its answer', async () => {
    const { result, rerender } = run(pending)
    expect(result.current.status).toBe('calculating')
    await settle()
    rerender({ cart: { ...pending } })
    rerender({ cart: ok })
    await settle()
    expect(result.current.status).toBe('ok')
    expect(order.refreshCart).toHaveBeenCalledTimes(1)
  })

  it('asks again when what the quote depends on changes while it is pending', async () => {
    const { rerender } = run(pending)
    order.state = { loading: false, options: { type: 1, address_id: 2 } }
    rerender({ cart: { ...pending } })
    await settle()
    expect(order.refreshCart).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['fails', { error: true, result: ['offline'] }],
    ['comes back pending', { error: false, result: pending }]
  ])('ends as an error to retry when the read %s', async (_, answer) => {
    order.refreshCart.mockResolvedValue(answer)
    const { result, rerender } = run(pending)
    await settle()
    expect(result.current).toMatchObject({ status: 'blocked', error: 'unavailable' })
    expect(order.refreshCart).toHaveBeenCalledTimes(1)
    order.refreshCart.mockResolvedValue({ error: false, result: ok })
    let retry
    act(() => { retry = result.current.refresh() })
    expect(result.current.status).toBe('calculating')
    await act(async () => { await retry })
    rerender({ cart: ok })
    expect(result.current.status).toBe('ok')
  })

  it('is calculating while a write of a quoted order is in flight, not of one without quote, nor while placing', () => {
    order.state = { ...order.state, loading: true }
    expect(run(ok).result.current.status).toBe('calculating')
    expect(run(cart(null)).result.current.status).toBe(null)
    expect(run(ok, { placing: true }).result.current.status).toBe('ok')
  })
})
