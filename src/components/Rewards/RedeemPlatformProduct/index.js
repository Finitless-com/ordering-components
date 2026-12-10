import React, { useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useSession } from '../../../contexts/SessionContext'
import { useApi } from '../../../contexts/ApiContext'
import { useConfig } from '../../../contexts/ConfigContext'
import { useEvent } from '../../../contexts/EventContext'
import { useWebsocket } from '../../../contexts/WebsocketContext'
import { WebStrategy } from '../../../webStrategy'
import { canRedeemRewards } from '../../../utils/pointsRedemptionMode'
import {
  createMemoryStrategy,
  createRedemptionKeyStore,
  shouldKeepRedemptionKey
} from '../../../utils/redemptionIdempotency'

/** Error codes of the redeem endpoint that the UI maps (`error_codes[0]` of the envelope) */
export const REDEMPTION_ERROR_CODES = {
  WALLET_FEATURE_DISABLED: 'wallet.feature_disabled',
  WALLET_DISABLED: 'wallet.disabled',
  WALLET_CREDIT_POINT_DISABLED: 'wallet.credit_point_disabled',
  /** Not from the API: the project's `wallet_credit_point_redemption_mode` is `cart`, so no request is sent. */
  REWARDS_REDEMPTION_DISABLED: 'wallet.rewards_redemption_disabled',
  WALLET_NOT_FOUND: 'wallet.not_found',
  WALLET_LOCKED: 'wallet.locked',
  WALLET_INSUFFICIENT_BALANCE: 'wallet.insufficient_balance',
  PRODUCT_NOT_FOUND: 'platform_product.not_found',
  PRODUCT_NOT_REDEEMABLE: 'platform_product.not_redeemable',
  PRODUCT_ADVANCED_OFFERS_REQUIRED: 'platform_product.advanced_offers_required',
  RECIPIENT_NOT_FOUND: 'redemption.recipient_not_found',
  CODE_UNAVAILABLE: 'redemption.code_unavailable',
  /** Not from the API: no readable answer (network error, timeout). The redemption may have happened. */
  NETWORK_ERROR: 'network_error',
  /** Not from the API: HTTP 5xx without an error code. The redemption may have happened. */
  SERVER_ERROR: 'server_error'
}

const DEFAULT_TIMEOUT_MS = 30000

const initialState = {
  state: 'idle',
  loading: false,
  redemption: null,
  replayed: false,
  error: null,
  errorCode: null,
  canRetry: false
}

const toMessages = (result, fallback) => {
  if (Array.isArray(result)) return result.map(String)
  if (typeof result === 'string' && result) return [result]
  return [fallback]
}

/**
 * Component to redeem a platform product (coupon or gift card) with credit points, without UI.
 *
 * `redeem({ product, recipientEmail, transferable })` keeps ONE idempotency key per intent
 * (product + recipient + transferable), saved in the storage `strategy` before the request. It is
 * sent again when the outcome is unknown (network error, timeout, 5xx, `redemption.code_unavailable`)
 * and dropped on success or on any other refusal. `replayed: true` is a success.
 * On success it emits `platform_product_redeemed` with the redemption.
 */
export const RedeemPlatformProduct = (props) => {
  const {
    UIComponent,
    strategy,
    requestTimeout = DEFAULT_TIMEOUT_MS
  } = props

  const [{ token, user }] = useSession()
  const [ordering] = useApi()
  const socket = useWebsocket()
  const [{ configs }] = useConfig()
  const [events] = useEvent()
  const rewardsEnabled = canRedeemRewards(configs)

  const [redeemState, setRedeemState] = useState(initialState)
  const inFlightRef = useRef(null)

  /**
   * `strategy` is the same class the app gives to OrderingProvider (WebStrategy / NativeStrategy).
   * Without it the browser's localStorage is used; with neither, keys live only in memory.
   */
  const keyStore = useMemo(() => {
    let storage = strategy
    if (!storage) {
      storage = typeof window !== 'undefined' && window.localStorage ? new WebStrategy() : createMemoryStrategy()
    }
    return createRedemptionKeyStore(storage)
  }, [strategy])

  const send = async ({ product, recipientEmail, transferable }) => {
    const productId = product?.id ?? product
    const email = String(recipientEmail ?? '').trim()
    const intent = { productId, recipientEmail: email, transferable: !!transferable }

    setRedeemState({ ...initialState, state: 'loading', loading: true })

    let idempotencyKey
    try {
      idempotencyKey = await keyStore.getKey(user?.id, intent)
    } catch (err) {
      const failure = { error: toMessages(null, err.message), errorCode: null, canRetry: true }
      setRedeemState({ ...initialState, state: 'error', ...failure })
      return { error: true, result: failure.error, errorCode: null }
    }

    const body = { idempotency_key: idempotencyKey }
    if (email) body.recipient_email = email
    if (intent.transferable) body.transferable = true

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller && requestTimeout > 0 ? setTimeout(() => controller.abort(), requestTimeout) : null

    let status = null
    try {
      const response = await fetch(`${ordering.root}/platform_products/${productId}/redeem`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-App-X': ordering.appId,
          'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
          'X-Socket-Id-X': socket?.getId()
        },
        body: JSON.stringify(body),
        ...(controller ? { signal: controller.signal } : {})
      })
      status = response.status ?? null
      const envelope = await response.json()
      const { error, result } = envelope
      const errorCode = envelope.error_codes?.[0] ?? null

      if (!error) {
        await keyStore.removeKey(user?.id, intent)
        const redemption = result
        setRedeemState({
          ...initialState,
          state: 'success',
          redemption,
          replayed: result?.replayed === true
        })
        try {
          events.emit('platform_product_redeemed', redemption)
        } catch (err) {
          // a failing listener must not turn a redemption that happened into an error
        }
        return { error: false, result: redemption, errorCode: null }
      }

      const keepKey = shouldKeepRedemptionKey({ status, errorCode })
      if (!keepKey) await keyStore.removeKey(user?.id, intent)
      const failure = {
        error: toMessages(result, 'Error'),
        errorCode: errorCode ?? (Number(status) >= 500 ? REDEMPTION_ERROR_CODES.SERVER_ERROR : null),
        canRetry: keepKey
      }
      setRedeemState({ ...initialState, state: 'error', ...failure })
      return { error: true, result: failure.error, errorCode: failure.errorCode }
    } catch (err) {
      // No readable answer: the redemption may or may not have happened, so the key stays.
      const failure = {
        error: toMessages(null, err.message),
        errorCode: Number(status) >= 500 ? REDEMPTION_ERROR_CODES.SERVER_ERROR : REDEMPTION_ERROR_CODES.NETWORK_ERROR,
        canRetry: true
      }
      setRedeemState({ ...initialState, state: 'error', ...failure })
      return { error: true, result: failure.error, errorCode: failure.errorCode }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /**
   * Redeem a product. A second call while one is running returns the running one (no double submit).
   * @param {{ product: object|number, recipientEmail?: string, transferable?: boolean }} values
   */
  const handleRedeem = (values) => {
    if (!rewardsEnabled) {
      const failure = { error: ['Rewards redemption is disabled'], errorCode: REDEMPTION_ERROR_CODES.REWARDS_REDEMPTION_DISABLED, canRetry: false }
      setRedeemState({ ...initialState, state: 'error', ...failure })
      return Promise.resolve({ error: true, result: failure.error, errorCode: failure.errorCode })
    }
    if (inFlightRef.current) return inFlightRef.current
    inFlightRef.current = send(values || {}).finally(() => {
      inFlightRef.current = null
    })
    return inFlightRef.current
  }

  /** Back to idle (the key of an unconfirmed attempt stays saved for the next try of the same intent) */
  const handleReset = () => {
    if (inFlightRef.current) return
    setRedeemState(initialState)
  }

  return (
    <>
      {UIComponent && (
        <UIComponent
          {...props}
          rewardsEnabled={rewardsEnabled}
          redeemState={redeemState}
          handleRedeem={handleRedeem}
          handleReset={handleReset}
        />
      )}
    </>
  )
}

RedeemPlatformProduct.propTypes = {
  /**
   * UI Component, this must be containt all graphic elements and use parent props
   */
  UIComponent: PropTypes.elementType,
  /**
   * Storage strategy of the app (WebStrategy / NativeStrategy) where the idempotency keys are saved
   */
  strategy: PropTypes.shape({
    getItem: PropTypes.func,
    setItem: PropTypes.func,
    removeItem: PropTypes.func
  }),
  /**
   * Milliseconds before a redeem request is aborted (outcome unknown, same key on retry)
   */
  requestTimeout: PropTypes.number
}
