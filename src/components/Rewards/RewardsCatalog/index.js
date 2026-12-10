import React, { useEffect, useMemo, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useSession } from '../../../contexts/SessionContext'
import { useApi } from '../../../contexts/ApiContext'
import { useConfig } from '../../../contexts/ConfigContext'
import { useEvent } from '../../../contexts/EventContext'
import { useWebsocket } from '../../../contexts/WebsocketContext'
import { canRedeemRewards } from '../../../utils/pointsRedemptionMode'

const REWARD_TYPES = ['coupon', 'gift_card']

/**
 * Component to list what the customer can redeem with credit points, without UI component.
 * `products` has only enabled coupons / gift cards with `points_price` > 0 (coupons only when the
 * project has the advanced offers module); a coupon's `businesses` comes as the API sends it
 * (`[{ id, name, slug }]`, or null for all stores).
 * When the project's `wallet_credit_point_redemption_mode` is `cart` the catalogue is not requested:
 * `rewardsEnabled` is false and `products` is empty (only the points balance is read).
 */
/** Page size of the catalogue requests (the API caps it at 50) and the most pages read */
const CATALOG_PAGE_SIZE = 50
const MAX_CATALOG_PAGES = 20

export const RewardsCatalog = (props) => {
  const { UIComponent } = props

  const [{ token, user, auth }] = useSession()
  const [ordering] = useApi()
  const [{ configs }] = useConfig()
  const socket = useWebsocket()
  const [events] = useEvent()

  const [catalog, setCatalog] = useState({ loading: true, rawProducts: [], error: null })
  const [walletState, setWalletState] = useState({ loading: true, wallet: null, error: null })
  const catalogRequestRef = useRef(0)
  const walletRequestRef = useRef(0)

  const rewardsEnabled = canRedeemRewards(configs)
  const advancedOffersEnabled = ['1', 1, true].includes(configs?.advanced_offers_module?.value)

  const getRequestOptions = () => ({
    method: 'GET',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-App-X': ordering.appId,
      'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
      'X-Socket-Id-X': socket?.getId()
    }
  })

  const getProducts = async () => {
    const requestId = ++catalogRequestRef.current
    try {
      setCatalog(prev => ({ ...prev, loading: true, error: null }))
      // Ask for the pages explicitly: a project with forced pagination would
      // otherwise answer only the first page of the catalogue.
      let rows = []
      let failure = null
      for (let page = 1; page <= MAX_CATALOG_PAGES; page++) {
        const response = await fetch(`${ordering.root}/platform_products?page=${page}&page_size=${CATALOG_PAGE_SIZE}`, getRequestOptions())
        const { error, result, pagination } = await response.json()
        if (error) {
          failure = result
          break
        }
        rows = rows.concat(Array.isArray(result) ? result : [])
        const totalPages = Number(pagination?.total_pages) || 1
        if (page >= totalPages) break
      }
      if (requestId !== catalogRequestRef.current) return
      setCatalog({
        loading: false,
        rawProducts: failure ? [] : rows,
        error: failure
      })
    } catch (err) {
      if (requestId !== catalogRequestRef.current) return
      setCatalog(prev => ({ ...prev, loading: false, error: [err.message] }))
    }
  }

  const getPointsWallet = async () => {
    const requestId = ++walletRequestRef.current
    try {
      const response = await fetch(`${ordering.root}/users/${user.id}/wallets`, getRequestOptions())
      const { error, result } = await response.json()
      if (requestId !== walletRequestRef.current) return
      setWalletState({
        loading: false,
        wallet: !error && Array.isArray(result) ? (result.find(wallet => wallet.type === 'credit_point') ?? null) : null,
        error: error ? result : null
      })
    } catch (err) {
      if (requestId !== walletRequestRef.current) return
      setWalletState(prev => ({ ...prev, loading: false, error: [err.message] }))
    }
  }

  const reload = () => Promise.all([
    rewardsEnabled ? getProducts() : Promise.resolve(),
    getPointsWallet()
  ])

  const products = useMemo(() => {
    if (!rewardsEnabled) return []
    return catalog.rawProducts.filter(product => (
      product &&
      ![false, 0, '0'].includes(product.enabled) &&
      REWARD_TYPES.includes(product.type) &&
      Number(product.points_price) > 0 &&
      (product.type !== 'coupon' || advancedOffersEnabled)
    ))
  }, [catalog.rawProducts, advancedOffersEnabled, rewardsEnabled])

  const balance = Number(walletState.wallet?.balance) || 0

  const reloadRef = useRef({ getPointsWallet })
  reloadRef.current = { getPointsWallet }

  useEffect(() => {
    if (!auth || !user?.id) return
    reload()
  }, [auth, user?.id, rewardsEnabled])

  useEffect(() => {
    // After a redemption the balance changed
    const handleRedeemed = () => reloadRef.current.getPointsWallet()
    events.on('platform_product_redeemed', handleRedeemed)
    return () => {
      events.off('platform_product_redeemed', handleRedeemed)
    }
  }, [])

  return (
    <>
      {UIComponent && (
        <UIComponent
          {...props}
          products={products}
          rewardsEnabled={rewardsEnabled}
          loading={rewardsEnabled && catalog.loading}
          error={rewardsEnabled ? catalog.error : null}
          reload={reload}
          pointsWallet={walletState.wallet}
          balance={balance}
          walletLoading={walletState.loading}
          walletError={walletState.error}
        />
      )}
    </>
  )
}

RewardsCatalog.propTypes = {
  /**
   * UI Component, this must be containt all graphic elements and use parent props
   */
  UIComponent: PropTypes.elementType
}
