import { describe, it, expect, vi, beforeEach } from 'vitest'
import { waitFor, act } from '@testing-library/react'
import { renderController, lastControllerProps } from '../../../../__tests__/helpers/renderController'

const ctx = vi.hoisted(() => ({ handlers: {} }))

vi.mock('../../../../contexts/EventContext', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    useEvent: () => [{
      on: (name, handler) => { ctx.handlers[name] = handler },
      off: (name) => { delete ctx.handlers[name] },
      emit: vi.fn()
    }]
  }
})
vi.mock('../../../../contexts/SessionContext', () => ({
  useSession: () => [{ auth: true, token: 'tok', user: { id: 8 } }]
}))
vi.mock('../../../../contexts/ApiContext', () => ({
  useApi: () => [{ root: 'https://api.test', appId: 'app', appInternalName: 'web' }]
}))
vi.mock('../../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => ({ getId: () => 'sock' })
}))

import { RedemptionsList } from '../index'

const row = (id) => ({ uuid: `u${id}`, role: 'buyer', points: 10, product: { id, name: `P${id}`, type: 'coupon' } })
const page = (rows, current, total, totalItems) => ({
  error: false,
  result: rows,
  pagination: { current_page: current, page_size: 2, total_pages: total, total: totalItems, from: 1, to: rows.length }
})

describe('RedemptionsList', () => {
  let answers

  beforeEach(() => {
    ctx.handlers = {}
    answers = {
      1: page([row(5), row(4)], 1, 2, 3),
      2: page([row(3)], 2, 2, 3)
    }
    global.fetch = vi.fn(async (url) => {
      const pageNumber = Number(new URL(url).searchParams.get('page'))
      return { json: async () => answers[pageNumber] }
    })
  })

  it('loads the first page newest first', async () => {
    renderController(RedemptionsList, { paginationSettings: { pageSize: 2 } })
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    const url = new URL(global.fetch.mock.calls[0][0])
    expect(url.pathname).toBe('/users/8/redemptions')
    expect(url.searchParams.get('orderBy')).toBe('-id')
    expect(url.searchParams.get('page')).toBe('1')
    expect(url.searchParams.get('page_size')).toBe('2')
    expect(lastControllerProps.redemptions.map(r => r.uuid)).toEqual(['u5', 'u4'])
    expect(lastControllerProps.pagination).toMatchObject({ currentPage: 1, totalPages: 2, totalItems: 3, pageSize: 2 })
    expect(lastControllerProps.hasMore).toBe(true)
  })

  it('loads more and appends, then has no more', async () => {
    renderController(RedemptionsList, { paginationSettings: { pageSize: 2 } })
    await waitFor(() => expect(lastControllerProps.hasMore).toBe(true))
    await act(async () => { await lastControllerProps.loadMore() })
    expect(new URL(global.fetch.mock.calls[1][0]).searchParams.get('page')).toBe('2')
    expect(lastControllerProps.redemptions.map(r => r.uuid)).toEqual(['u5', 'u4', 'u3'])
    expect(lastControllerProps.hasMore).toBe(false)

    await act(async () => { await lastControllerProps.loadMore() })
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('reload goes back to the first page', async () => {
    renderController(RedemptionsList, { paginationSettings: { pageSize: 2 } })
    await waitFor(() => expect(lastControllerProps.hasMore).toBe(true))
    await act(async () => { await lastControllerProps.loadMore() })
    answers[1] = page([row(6), row(5)], 1, 2, 4)
    await act(async () => { await lastControllerProps.reload() })
    expect(lastControllerProps.redemptions.map(r => r.uuid)).toEqual(['u6', 'u5'])
    expect(lastControllerProps.pagination.currentPage).toBe(1)
  })

  it('reloads when a product is redeemed', async () => {
    renderController(RedemptionsList, { paginationSettings: { pageSize: 2 } })
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    answers[1] = page([row(9), row(5)], 1, 2, 4)
    await act(async () => { ctx.handlers.platform_product_redeemed() })
    await waitFor(() => expect(lastControllerProps.redemptions.map(r => r.uuid)).toEqual(['u9', 'u5']))
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('exposes the API error keeping the list', async () => {
    renderController(RedemptionsList, { paginationSettings: { pageSize: 2 } })
    await waitFor(() => expect(lastControllerProps.hasMore).toBe(true))
    answers[2] = { error: true, result: ['Boom'] }
    await act(async () => { await lastControllerProps.loadMore() })
    expect(lastControllerProps.error).toEqual(['Boom'])
    expect(lastControllerProps.redemptions).toHaveLength(2)
    expect(lastControllerProps.loadingMore).toBe(false)
  })

  it('exposes a network error', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('offline'))
    renderController(RedemptionsList)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.error).toEqual(['offline'])
  })

  it('has an empty list and no more pages', async () => {
    answers[1] = page([], 1, 1, 0)
    renderController(RedemptionsList)
    await waitFor(() => expect(lastControllerProps.loading).toBe(false))
    expect(lastControllerProps.redemptions).toEqual([])
    expect(lastControllerProps.hasMore).toBe(false)
  })
})
