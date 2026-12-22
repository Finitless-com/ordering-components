import { describe, it, expect } from 'vitest'
import { mixpanelSettings } from '../mixpanelSettings'

const of = (token, region) => mixpanelSettings({ mixpanel_token: { value: token }, mixpanel_region: { value: region } })

describe('mixpanelSettings', () => {
  it('reads a real token and trims it', () => {
    expect(of(' 0123456789abcdef0123456789abcdef ', 'us')).toEqual({ token: '0123456789abcdef0123456789abcdef', region: 'us', serverUrl: null })
  })

  it.each([[''], ['0'], ['   '], ['Add your Mixpanel token'], ['abc'], ['has spaces inside'], [null], [undefined]])('treats %p as no token', (value) => {
    expect(of(value, 'us').token).toBeNull()
  })

  it.each([['eu', 'eu', 'https://api-eu.mixpanel.com'], ['EU', 'eu', 'https://api-eu.mixpanel.com'], [' in ', 'in', 'https://api-in.mixpanel.com'], ['us', 'us', null], ['europe', 'us', null], ['', 'us', null], [undefined, 'us', null]])('reads region %p as %p', (value, region, serverUrl) => {
    expect(of('0123456789abcdef', value)).toMatchObject({ region, serverUrl })
  })

  it('survives no configs at all', () => {
    expect(mixpanelSettings(undefined)).toEqual({ token: null, region: 'us', serverUrl: null })
  })
})
