import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { act, render, waitFor } from '@testing-library/react'
import { EventProvider } from '../../../contexts/EventContext'
import { ControllerUI, lastControllerProps } from '../../../__tests__/helpers/renderController'

const upm = vi.hoisted(() => {
  const { createUserProjectMiscTestContext } = require('../../../__tests__/helpers/userProjectMiscTestHelpers')
  return createUserProjectMiscTestContext(vi)
})

const context = vi.hoisted(() => ({ socket: null, session: null }))

vi.mock('../../../contexts/LanguageContext', () => ({
  useLanguage: () => [{ loading: false, language: { code: 'en' } }, upm.mockT]
}))

vi.mock('../../../contexts/ToastContext', () => ({
  useToast: () => [[], { showToast: upm.mockShowToast }],
  ToastType: { error: 'error', success: 'success', info: 'info' }
}))

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [context.session, { changeUser: upm.mockChangeUser }]
}))

vi.mock('../../../contexts/CustomerContext', () => ({
  useCustomer: () => [{ user: upm.sampleUser }, { setUserCustomer: upm.mockSetUserCustomer }]
}))

vi.mock('../../../contexts/ValidationsFieldsContext', () => ({
  useValidationFields: () => [{ loading: false, fields: {} }]
}))

vi.mock('../../../contexts/ApiContext', () => ({
  useApi: () => [upm.mockOrdering, { setOrdering: upm.mockSetOrdering }]
}))

vi.mock('../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => context.socket
}))

import { UserFormDetails } from '../index'

const answer = (body) => ({ json: async () => body })
const points = (balance) => answer({ error: false, result: [{ type: 'credit_point', balance }] })
const shownPoints = () => lastControllerProps.wallets.result?.result?.points?.balance

const openProfile = async (balance) => {
  global.fetch.mockResolvedValueOnce(points(balance))
  render(<EventProvider><UserFormDetails UIComponent={ControllerUI} user={upm.sampleUser} isWalletPointsEnabled /></EventProvider>)
  await waitFor(() => expect(shownPoints()).toBe(balance))
}

describe('UserFormDetails wallets', () => {
  beforeEach(() => {
    upm.reset()
    context.socket = { socket: { connected: true }, getId: () => 'socket-19', on: vi.fn(), off: vi.fn(), join: vi.fn(), leave: vi.fn() }
    context.session = { auth: true, loading: false, user: upm.sampleUser, token: 'session-tok' }
    global.fetch = vi.fn()
  })

  it('gives the balance after a redemption when the wallets are read again', async () => {
    await openProfile(478)
    global.fetch.mockResolvedValueOnce(points(378))
    await act(async () => { await lastControllerProps.getWallets() })
    expect(shownPoints()).toBe(378)
  })

  it('keeps the known balance when reading again fails', async () => {
    await openProfile(478)
    global.fetch.mockRejectedValueOnce(new Error('Network request failed'))
    await act(async () => { await lastControllerProps.getWallets() })
    expect(shownPoints()).toBe(478)
    global.fetch.mockResolvedValueOnce(answer({ error: true, result: ['Refused'] }))
    await act(async () => { await lastControllerProps.getWallets() })
    expect(shownPoints()).toBe(478)
    expect(lastControllerProps.wallets.loading).toBe(false)
  })

  it('ignores an older answer that arrives after a newer one', async () => {
    await openProfile(478)
    let answerOld
    global.fetch.mockReturnValueOnce(new Promise(resolve => { answerOld = resolve }))
    global.fetch.mockResolvedValueOnce(points(378))
    await act(async () => {
      const old = lastControllerProps.getWallets()
      await lastControllerProps.getWallets()
      answerOld(points(478))
      await old
    })
    expect(shownPoints()).toBe(378)
  })

  it('reports the error when the first read fails', async () => {
    global.fetch.mockRejectedValueOnce(new Error('Network request failed'))
    render(<EventProvider><UserFormDetails UIComponent={ControllerUI} user={upm.sampleUser} isWalletPointsEnabled /></EventProvider>)
    await waitFor(() => expect(lastControllerProps.wallets.result).toEqual({ error: true, result: 'Network request failed' }))
  })
})
