const TOKEN_PATTERN = /^[A-Za-z0-9]{8,64}$/

const SERVER_URLS = {
  us: null,
  eu: 'https://api-eu.mixpanel.com',
  in: 'https://api-in.mixpanel.com'
}

const readToken = (value) => {
  if (typeof value !== 'string') return null
  const token = value.trim()
  if (!TOKEN_PATTERN.test(token)) return null
  if (token.toLowerCase().startsWith('add your')) return null
  return token
}

const readRegion = (value) => {
  if (typeof value !== 'string') return 'us'
  const region = value.trim().toLowerCase()
  return Object.prototype.hasOwnProperty.call(SERVER_URLS, region) ? region : 'us'
}

export const mixpanelSettings = (configs) => {
  const region = readRegion(configs?.mixpanel_region?.value)
  return {
    token: readToken(configs?.mixpanel_token?.value),
    region,
    serverUrl: SERVER_URLS[region]
  }
}
