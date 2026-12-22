import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { act, render } from '@testing-library/react'
import { EventProvider } from '../../../contexts/EventContext'
import { ControllerUI, lastControllerProps } from '../../../__tests__/helpers/renderController'

const auth = vi.hoisted(() => {
  const state = { configs: {} }
  const mockAuth = vi.fn()
  const mockOrdering = {
    appId: 'app',
    appInternalName: 'app',
    root: 'https://api.test',
    setAccessToken: vi.fn(() => mockOrdering),
    users: vi.fn(() => ({ auth: mockAuth }))
  }
  const socket = { getId: () => 'socket-1' }
  const t = (key, fallback) => fallback || key
  return { state, mockAuth, mockOrdering, socket, t }
})

vi.mock('../../../contexts/SessionContext', () => ({
  useSession: () => [{ user: null, auth: false }, { login: vi.fn() }]
}))

vi.mock('../../../contexts/LanguageContext', () => ({
  useLanguage: () => [{ language: { code: 'en' } }, auth.t]
}))

vi.mock('../../../contexts/ApiContext', () => ({
  useApi: () => [auth.mockOrdering]
}))

vi.mock('../../../contexts/ConfigContext', () => ({
  useConfig: () => [{ configs: auth.state.configs }]
}))

vi.mock('../../../contexts/WebsocketContext', () => ({
  useWebsocket: () => auth.socket
}))

import { LoginForm } from '../index'

const methods = (values = {}) => ({
  email_password_login_enabled: { value: '1' },
  phone_password_login_enabled: { value: '0' },
  opt_email_enabled: { value: '1' },
  otp_cellphone_enabled: { value: '1' },
  ...values
})

const tree = () => <EventProvider><LoginForm UIComponent={ControllerUI} /></EventProvider>

const openLogin = (configs) => {
  auth.state.configs = configs
  const view = render(tree())
  return {
    reload: (next) => {
      auth.state.configs = next
      act(() => { view.rerender(tree()) })
    }
  }
}

const chooseOtp = (type) => act(() => {
  lastControllerProps.handleChangeTab('otp')
  lastControllerProps.setOtpType(type)
})

const requestCode = (values) => act(async () => { await lastControllerProps.generateOtpCode(values) })
const enterCode = (code) => act(async () => { await lastControllerProps.handleButtonLoginClick({ code }) })

describe('LoginForm when the configs are read again', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.mockAuth.mockResolvedValue({ content: { error: true, result: ['Refused'] } })
    global.fetch = vi.fn().mockResolvedValue({ json: async () => ({ error: false, result: 'OK' }) })
  })

  it('sends the emailed code entered after the reload', async () => {
    const { reload } = openLogin(methods())
    chooseOtp('email')
    await requestCode({ email: 'a@test.com' })
    reload(methods())
    await enterCode('102684')
    expect(auth.mockAuth.mock.calls[0][0]).toEqual({ email: 'a@test.com', one_time_password: '102684' })
  })

  it('sends the code of the SMS entered after the reload', async () => {
    const { reload } = openLogin(methods())
    chooseOtp('cellphone')
    await requestCode({ cellphone: '199001234', country_phone_code: '33' })
    reload(methods())
    await enterCode('102684')
    expect(auth.mockAuth.mock.calls[0][0]).toEqual({
      cellphone: '199001234', country_phone_code: '33', one_time_password: '102684'
    })
  })

  it('keeps the chosen method when the reload fails and leaves no configs', async () => {
    const { reload } = openLogin(methods())
    chooseOtp('cellphone')
    reload({})
    expect(lastControllerProps.loginTab).toBe('otp')
    expect(lastControllerProps.otpType).toBe('cellphone')
    reload(methods())
    expect(lastControllerProps.loginTab).toBe('otp')
    expect(lastControllerProps.otpType).toBe('cellphone')
  })

  it('keeps the phone and password tab', () => {
    const { reload } = openLogin(methods({ phone_password_login_enabled: { value: '1' } }))
    act(() => lastControllerProps.handleChangeTab('cellphone'))
    reload(methods({ phone_password_login_enabled: { value: '1' } }))
    expect(lastControllerProps.loginTab).toBe('cellphone')
  })

  it('opens the default method of the project when the configs arrive and nothing was chosen', () => {
    const { reload } = openLogin({})
    expect(lastControllerProps.loginTab).toBe('email')
    reload(methods({ email_password_login_enabled: { value: '0' }, opt_email_enabled: { value: '0' } }))
    expect(lastControllerProps.loginTab).toBe('otp')
    expect(lastControllerProps.otpType).toBe('cellphone')
  })

  it('leaves the chosen tab when the project turned it off', () => {
    const { reload } = openLogin(methods())
    chooseOtp('email')
    reload(methods({ opt_email_enabled: { value: '0' }, otp_cellphone_enabled: { value: '0' } }))
    expect(lastControllerProps.loginTab).toBe('email')
  })

  it('moves to the other code when the project turned the chosen one off', () => {
    const { reload } = openLogin(methods())
    chooseOtp('email')
    reload(methods({ opt_email_enabled: { value: '0' } }))
    expect(lastControllerProps.loginTab).toBe('otp')
    expect(lastControllerProps.otpType).toBe('cellphone')
  })
})
