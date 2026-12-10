/**
 * Project config `wallet_credit_point_redemption_mode`: what the credit points can be spent on.
 * - `cart`: store products only (the behaviour before the rewards catalogue)
 * - `rewards`: platform products (coupons / gift cards) only
 * - `both`: both
 * A missing or unknown value means `cart`.
 */
export const POINTS_REDEMPTION_MODE_KEY = 'wallet_credit_point_redemption_mode'
export const POINTS_REDEMPTION_MODES = ['cart', 'rewards', 'both']
export const DEFAULT_POINTS_REDEMPTION_MODE = 'cart'

const readConfigValue = (configs, key) => {
  if (!configs) return undefined
  if (Array.isArray(configs)) return configs.find(config => config?.key === key)?.value
  return configs[key]?.value
}

export const getPointsRedemptionMode = (configs) => {
  const raw = readConfigValue(configs, POINTS_REDEMPTION_MODE_KEY)
  const mode = typeof raw === 'string' ? raw.trim().toLowerCase() : raw
  return POINTS_REDEMPTION_MODES.includes(mode) ? mode : DEFAULT_POINTS_REDEMPTION_MODE
}

/** Points can redeem platform products (rewards catalogue) */
export const canRedeemRewards = (configs) => ['rewards', 'both'].includes(getPointsRedemptionMode(configs))

/** Points can pay a cart (the `credit_point` wallet can be applied at checkout) */
export const canPayWithPoints = (configs) => ['cart', 'both'].includes(getPointsRedemptionMode(configs))
