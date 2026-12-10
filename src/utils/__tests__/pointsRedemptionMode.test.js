import { describe, expect, it } from 'vitest'
import {
  getPointsRedemptionMode,
  canRedeemRewards,
  canPayWithPoints
} from '../pointsRedemptionMode'

const withMode = (value) => ({ wallet_credit_point_redemption_mode: { value } })

describe('getPointsRedemptionMode', () => {
  it('reads the three modes', () => {
    expect(getPointsRedemptionMode(withMode('cart'))).toBe('cart')
    expect(getPointsRedemptionMode(withMode('rewards'))).toBe('rewards')
    expect(getPointsRedemptionMode(withMode('both'))).toBe('both')
  })

  it('normalizes case and spaces', () => {
    expect(getPointsRedemptionMode(withMode(' Rewards '))).toBe('rewards')
  })

  it('falls back to cart when missing or unknown', () => {
    expect(getPointsRedemptionMode()).toBe('cart')
    expect(getPointsRedemptionMode(null)).toBe('cart')
    expect(getPointsRedemptionMode({})).toBe('cart')
    expect(getPointsRedemptionMode({ wallet_credit_point_redemption_mode: null })).toBe('cart')
    expect(getPointsRedemptionMode(withMode(''))).toBe('cart')
    expect(getPointsRedemptionMode(withMode('everything'))).toBe('cart')
    expect(getPointsRedemptionMode(withMode(1))).toBe('cart')
    expect(getPointsRedemptionMode(withMode(undefined))).toBe('cart')
  })

  it('reads array-shaped configs', () => {
    expect(getPointsRedemptionMode([{ key: 'wallet_credit_point_redemption_mode', value: 'both' }])).toBe('both')
    expect(getPointsRedemptionMode([{ key: 'other', value: 'both' }])).toBe('cart')
  })
})

describe('canRedeemRewards', () => {
  it('is true for rewards and both only', () => {
    expect(canRedeemRewards(withMode('rewards'))).toBe(true)
    expect(canRedeemRewards(withMode('both'))).toBe(true)
    expect(canRedeemRewards(withMode('cart'))).toBe(false)
    expect(canRedeemRewards({})).toBe(false)
    expect(canRedeemRewards(undefined)).toBe(false)
  })
})

describe('canPayWithPoints', () => {
  it('is true for cart and both only (and when missing)', () => {
    expect(canPayWithPoints(withMode('cart'))).toBe(true)
    expect(canPayWithPoints(withMode('both'))).toBe(true)
    expect(canPayWithPoints(withMode('rewards'))).toBe(false)
    expect(canPayWithPoints({})).toBe(true)
    expect(canPayWithPoints(undefined)).toBe(true)
    expect(canPayWithPoints(withMode('nonsense'))).toBe(true)
  })
})
