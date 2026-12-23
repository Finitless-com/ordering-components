import React, { useState, useEffect, useCallback, useRef } from 'react'
import PropTypes from 'prop-types'

import { useOrder } from '../../contexts/OrderContext'
import { useApi } from '../../contexts/ApiContext'
import { useSession } from '../../contexts/SessionContext'
import { useToast, ToastType } from '../../contexts/ToastContext'
import { useLanguage } from '../../contexts/LanguageContext'
import { useWebsocket } from '../../contexts/WebsocketContext'
import { useConfig } from '../../contexts/ConfigContext'
import { canPayWithPoints } from '../../utils/pointsRedemptionMode'
import { isBlockingApplePayConfirmError } from '../../utils/applePayConfirm'
import { getPlaceAmount } from '../../utils/placeAmount'
import { useReferral } from '../../contexts/ReferralContext'
import { referralAttributionSettled } from '../../utils/referral'
import {
  deliveryQuoteRefusals,
  groupDeliveryQuoteRefusals,
  isDeliveryQuoteRefusal,
  isOnlyDeliveryQuoteInvalid
} from '../../utils/deliveryQuote'

/**
 * Component to manage Multi businesses checkout page behavior without UI component
 */

const returnMethods = ['epayco']

export const MultiCheckout = (props) => {
  const {
    UIComponent,
    onPlaceOrderClick,
    cartUuid,
    userId,
    actionsBeforePlace,
    handleOrderRedirect,
    isListenOrderUpdate,
    returnUrl,
    urlscheme,
    requireCheckoutFields,
    keepQuoteBlockedCarts
  } = props

  const qParams = userId ? `?user_id=${userId}` : ''

  const [ordering] = useApi()
  const socket = useWebsocket()
  /**
   * Session content
   */
  const [{ token }] = useSession()
  const [{ configs }] = useConfig()
  const pointsPaymentEnabled = canPayWithPoints(configs)
  const [, { getReferralCode, consumeReferralCode }] = useReferral()
  const [updatingReferralDiscount, setUpdatingReferralDiscount] = useState(false)
  const [referralAttribution, setReferralAttribution] = useState(null)
  const referralApplyRef = useRef(null)
  const [, { placeMultiCarts, confirmMultiCarts, setAlert }] = useOrder()
  /**
* Toast state
*/
  const [, { showToast }] = useToast()
  const [, t] = useLanguage()
  /**
  * Delivery Instructions options
  */
  const [instructionsOptions, setInstructionsOptions] = useState({ loading: false, result: [{ id: null, enabled: true, name: t('EITHER_WAY', 'Either way') }], error: null })
  /**
  * Delivery instructions selected
  */
  const [deliveryOptionSelected, setDeliveryOptionSelected] = useState(undefined)
  const [loyaltyPlansState, setLoyaltyPlansState] = useState({ loading: true, error: null, result: [] })

  const [placing, setPlacing] = useState(false)
  const [paymethodSelected, setPaymethodSelected] = useState({})
  const [cartGroup, setCartGroup] = useState({ loading: true, error: null, result: null })
  const [walletState, setWalletState] = useState({ loading: false, error: null, result: null })
  // `loaded` is true once the order types' fields were read: until then (and after a failed read) the rules are unknown.
  // `failed` is true after a read that failed, whether or not the API said why (`error` is only what it answered)
  const [checkoutFieldsState, setCheckoutFieldsState] = useState({ fields: [], loading: false, error: null, loaded: false, failed: false })
  const [cartsRequireConfirm, setCartsRequireConfirm] = useState(null)
  // What the last place refused, for the carts whose group read does not say it: the group is read
  // without the payment method of the place. A new method, or a new read, starts over.
  const [quoteRefusals, setQuoteRefusals] = useState({})
  const canCheckout = cart => cart?.valid || (keepQuoteBlockedCarts && isOnlyDeliveryQuoteInvalid(cart))
  const withQuoteRefusal = cart => quoteRefusals[cart?.uuid] && cart?.delivery_quote?.status === 'ok'
    ? {
        ...cart,
        valid: false,
        valid_delivery_quote: false,
        delivery_quote: { ...cart.delivery_quote, status: 'error', fee: null, error: quoteRefusals[cart.uuid] }
      }
    : cart
  const openCarts = (cartGroup?.result?.carts?.filter(cart => canCheckout(cart) && cart?.status !== 1 && cart?.business_id) || []).map(withQuoteRefusal)
  const cartsInvalid = (cartGroup?.result?.carts?.filter(cart => cart?.status !== 1) || null) || []
  const totalCartsPrice = openCarts?.length && openCarts.reduce((total, cart) => { return total + cart?.total }, 0)
  const totalCartsFee = openCarts?.length && openCarts.reduce((total, cart) => { return total + (cart?.delivery_price_with_discount) }, 0)

  const groupCarts = (group) => (
    group?.carts?.filter(cart => canCheckout(cart) && cart?.status !== 1 && cart?.business_id && cart?.uuid) || []
  )

  const fetchCartGroup = useCallback(async () => {
    const response = await fetch(`${ordering.root}/cart_groups/${cartUuid}${qParams}`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `bearer ${token}`,
        'X-App-X': ordering.appId,
        'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
        'X-Socket-Id-X': socket?.getId()
      }
    })
    return response.json()
  }, [cartUuid, ordering, qParams, socket, token])

  // The group place request adds up each cart again. A code sent at that
  // moment changes the total the customer already confirmed.
  const applyStoredReferralCode = useCallback(async (group) => {
    if (!group?.uuid || !token) return group
    const pending = referralApplyRef.current
    if (pending?.uuid === group.uuid) return pending.done ? group : pending.promise

    let referralCode = null
    try {
      referralCode = await getReferralCode()
    } catch {
      return group
    }
    if (!referralCode) return group

    const task = { uuid: group.uuid, promise: null }
    referralApplyRef.current = task
    task.promise = (async () => {
      let attribution = null
      let updated = false
      try {
        for (const cart of groupCarts(group)) {
          const response = await ordering
            .setAccessToken(token)
            .carts(cart.uuid)
            .set({ referral_code: referralCode })
          const content = response?.content
          if (!content || content.error) continue
          updated = true
          if (content.referral_attribution) attribution = content.referral_attribution
        }
        if (!updated) {
          if (referralApplyRef.current === task) referralApplyRef.current = null
          return group
        }
        if (referralAttributionSettled(attribution)) await consumeReferralCode()
        if (attribution) setReferralAttribution(attribution)
        const { result, error } = await fetchCartGroup()
        if (!error && result?.uuid) {
          setCartGroup((previous) => ({ ...previous, loading: false, result, error: null }))
          task.done = true
          return result
        }
        task.done = true
        return group
      } catch {
        if (referralApplyRef.current === task) referralApplyRef.current = null
        return group
      }
    })()
    return task.promise
  }, [consumeReferralCode, fetchCartGroup, getReferralCode, ordering, token])

  /**
   * A refused group place: reads the group again, which is what says the state of each store. The
   * refusal of the delivery quote or of the total is returned for the screen; any other is an alert.
   */
  const handleGroupRefusal = async (response, amount) => {
    const previous = { fee: totalCartsFee, total: amount }
    const refusals = deliveryQuoteRefusals(response.error_codes)
    let group = null
    try {
      const { result, error } = await fetchCartGroup()
      if (!error && result?.uuid) group = result
    } catch {}
    const { errors, complete } = groupDeliveryQuoteRefusals({ messages: response.result, refusals, carts: groupCarts(group ?? cartGroup?.result) })
    const totalChanged = Boolean(group) && Number(getPlaceAmount(group)) !== Number(amount)
    if (group) setCartGroup(prev => ({ ...prev, loading: false, result: group, error: null }))
    setQuoteRefusals(errors)
    if (complete && isDeliveryQuoteRefusal({ messages: response.result, refusals, totalChanged })) {
      return { quoteErrors: errors, totalChanged, previous }
    }
    setAlert({ show: true, content: response.result, status: response.status })
  }

  const handleGroupPlaceOrder = async (confirmPayment) => {
    // opt-in `requireCheckoutFields`: the order waits for the order types' fields (their rules); without it, as before
    if (requireCheckoutFields && !checkoutFieldsState?.loaded) return
    if (placing) {
      showToast(ToastType.Info, t('CART_IN_PROGRESS', 'Cart in progress'))
      return
    }
    const pricedGroup = await applyStoredReferralCode(cartGroup?.result)
    let paymethodData = paymethodSelected?.paymethod_data
    if (paymethodSelected?.paymethod_data && ['stripe', 'stripe_connect', 'stripe_direct'].includes(paymethodSelected?.paymethod?.gateway)) {
      paymethodData = JSON.stringify({
        source_id: paymethodSelected?.paymethod_data?.id
      })
    }
    if (returnMethods.includes(paymethodSelected?.paymethod?.gateway)) {
      paymethodData = JSON.stringify(paymethodSelected.paymethod_data)
    }
    let payload = {
      amount: getPlaceAmount(pricedGroup)
    }
    if (paymethodSelected?.paymethod) {
      payload = {
        ...payload,
        paymethod_id: paymethodSelected?.paymethod?.id || paymethodSelected?.id
      }
    }
    if (paymethodData) {
      payload = {
        ...payload,
        paymethod_data: paymethodData
      }
    }
    if (paymethodSelected?.wallet_id) {
      payload = {
        ...payload,
        wallet_id: paymethodSelected.wallet_id,
        wallet_data: paymethodSelected.wallet_data
      }
    }
    setPlacing(true)
    const response = await (keepQuoteBlockedCarts
      ? placeMultiCarts(payload, cartUuid, { silent: true })
      : placeMultiCarts(payload, cartUuid))
    const { error, result } = response

    if (error) {
      const rejection = keepQuoteBlockedCarts ? await handleGroupRefusal(response, payload.amount) : undefined
      setPlacing(false)
      return rejection && { error: true, rejection }
    }

    if ((result?.paymethod_data?.status === 2 || result?.status === 'payment_incomplete') && actionsBeforePlace) {
      await actionsBeforePlace(paymethodSelected, result)
    }

    if (confirmPayment && paymethodSelected?.gateway === 'global_apple_pay') {
      const paymentEvent = result?.payment_events?.find(event => event?.data?.extra?.client_secret)
      if (paymentEvent?.data?.extra?.client_secret) {
        const { error: confirmApplePayError } = await confirmPayment(paymentEvent?.data?.extra?.client_secret)
        if (isBlockingApplePayConfirmError(confirmApplePayError)) {
          showToast(ToastType.Error, confirmApplePayError?.message || confirmApplePayError?.localizedMessage)
          setPlacing(false)
          return
        }
      }
    }
    setPlacing(false)
    if (!error && result?.status !== 'payment_incomplete') {
      onPlaceOrderClick && onPlaceOrderClick(result)
    }
    setCartGroup({
      ...cartGroup,
      error,
      result
    })
  }

  const handleUseReferralDiscountChange = async (enabled) => {
    if (!openCarts.length || !token) return { error: true, result: null }
    setUpdatingReferralDiscount(true)
    try {
      for (const cart of openCarts) {
        await ordering
          .setAccessToken(token)
          .carts(cart.uuid)
          .set({ use_referral_discount: Boolean(enabled) })
      }
      const { result, error } = await fetchCartGroup()
      if (!error && result?.uuid) {
        setCartGroup((previous) => ({ ...previous, loading: false, result, error: null }))
      }
      return { error: Boolean(error), result }
    } catch (err) {
      return { error: true, result: [err.message] }
    } finally {
      setUpdatingReferralDiscount(false)
    }
  }

  const handleSelectPaymethod = (paymethod) => {
    setQuoteRefusals({})
    setPaymethodSelected(paymethod === null
      ? {}
      : {
          ...paymethodSelected,
          ...paymethod,
          paymethod_data: returnMethods.includes(paymethod?.gateway)
            ? {
                ...paymethod?.paymethod_data,
                ...(returnUrl && {
                  success_url: returnUrl.replace('undefined', cartGroup?.result?.uuid),
                  cancel_url: returnUrl.replace('undefined', cartGroup?.result?.uuid),
                  urlscheme
                })
              }
            : paymethod?.paymethod_data
        })
  }

  const handleSelectWallet = async (isChecked, wallet) => {
    // points can only redeem rewards (not pay a cart) in this project; removing a wallet stays allowed
    if (isChecked && !pointsPaymentEnabled && wallet?.type === 'credit_point') return
    setWalletState({ ...walletState, loading: true, error: null })
    const url = isChecked
      ? `${ordering.root}/cart_groups/${cartGroup?.result?.uuid}/wallets`
      : `${ordering.root}/cart_groups/${cartGroup?.result?.uuid}/wallets/${wallet.id}`
    try {
      const response = await fetch(url,
        {
          method: isChecked ? 'POST' : 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-App-X': ordering.appId,
            'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
            'X-Socket-Id-X': socket?.getId()
          },
          ...(isChecked && {
            body: JSON.stringify({
              wallet_id: wallet.id
            })
          })
        }
      )
      const { error, result } = await response.json()
      if (!error) {
        setCartGroup({
          ...cartGroup,
          result: {
            ...cartGroup.result,
            wallets: result?.wallets,
            payment_events: result?.payment_events,
            balance: result?.balance
          }
        })
      }
      setWalletState({
        ...walletState,
        loading: false,
        error: error ? result : null,
        result: error ? null : result
      })
    } catch (err) {
      setWalletState({
        ...walletState,
        loading: false,
        error: err?.message ?? err
      })
    }
  }

  const handlePaymethodDataChange = (data) => {
    setPaymethodSelected({
      ...paymethodSelected,
      paymethod_data: data
    })
  }

  const getDeliveryOptions = async () => {
    try {
      const response = await fetch(`${ordering.root}/delivery_options${qParams}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `bearer ${token}`,
          'X-App-X': ordering.appId,
          'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
          'X-Socket-Id-X': socket?.getId()
        }
      })
      const { result, error } = await response.json()
      if (!error) {
        setInstructionsOptions({ loading: false, result: [...instructionsOptions.result, ...result] })
        return
      }
      setInstructionsOptions({ loading: false, error: true, result })
      showToast(ToastType.Error, result)
    } catch (err) {
      setInstructionsOptions({ loading: false, error: true, result: err.message })
      showToast(ToastType.Error, err.message)
    }
  }

  const multiHandleChangeDeliveryOption = async (value, cartUuidArr) => {
    try {
      const allPromise = cartUuidArr.map(cartId => {
        // eslint-disable-next-line no-async-promise-executor
        return new Promise(async (resolve, reject) => {
          const body = { delivery_option_id: value }
          if (userId) body.user_id = userId
          const response = await fetch(`${ordering.root}/carts/${cartId}`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `bearer ${token}`,
              'X-App-X': ordering.appId,
              'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
              'X-Socket-Id-X': socket?.getId()
            },
            body: JSON.stringify(body)
          })
          const { result, error } = await response.json()
          if (!error && result?.delivery_option_id === value) {
            resolve(result)
          } else {
            // eslint-disable-next-line prefer-promise-reject-errors
            reject(false)
          }
        })
      })
      await Promise.all(allPromise) && setDeliveryOptionSelected(value)
    } catch (err) {
      showToast(ToastType.Error, err.message)
    }
  }

  const handleChangeDeliveryOption = async (value) => {
    const cartUuidArr = openCarts.map(cart => cart?.uuid)
    multiHandleChangeDeliveryOption(value, cartUuidArr)
  }

  const getMultiCart = async (confirmAfterGetOrder = false, data) => {
    try {
      if (!cartUuid) return
      setCartGroup({
        ...cartGroup,
        loading: true
      })
      const response = await fetch(`${ordering.root}/cart_groups/${cartUuid}${qParams}`, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `bearer ${token}`,
          'X-App-X': ordering.appId,
          'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
          'X-Socket-Id-X': socket?.getId()
        }
      })
      const { result, error } = await response.json()
      setQuoteRefusals({})
      setCartGroup({
        ...cartGroup,
        loading: false,
        result,
        error
      })
      if (confirmAfterGetOrder && result?.status === 'payment_incomplete') {
        handleConfirmMulticarts(data?.params)
      }
      if (cartsRequireConfirm === null) {
        setCartsRequireConfirm(result?.status === 'payment_incomplete')
      }
    } catch (err) {
      setCartGroup({
        ...cartGroup,
        loading: false,
        error: err.message
      })
    }
  }

  const getLoyaltyPlans = async () => {
    try {
      const req = await fetch(`${ordering.root}/loyalty_plans`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            'X-App-X': ordering.appId,
            'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
            'X-Socket-Id-X': socket?.getId()
          }
        }
      )
      const { error, result } = await req.json()
      setLoyaltyPlansState({
        ...loyaltyPlansState,
        loading: false,
        result: error ? [] : result,
        rewardRate: result?.find(loyal => loyal.type === 'credit_point')?.accumulation_rate ?? 0
      })
    } catch (error) {
      setLoyaltyPlansState({
        ...loyaltyPlansState,
        loading: false,
        result: []
      })
    }
  }

  const getValidationFieldOrderTypes = async () => {
    try {
      setCheckoutFieldsState({ ...checkoutFieldsState, loading: true, error: null, failed: false })

      const requestOptions = {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        }
      }
      const response = await fetch(`${ordering.root}/validation_field_order_types`, requestOptions)
      const content = await response.json()
      if (!content?.error) {
        setCheckoutFieldsState({ fields: content?.result, loading: false, error: null, loaded: true, failed: false })
      } else {
        setCheckoutFieldsState({ ...checkoutFieldsState, loading: false, loaded: false, failed: true, error: content?.result })
      }
    } catch (err) {
      setCheckoutFieldsState({ ...checkoutFieldsState, loading: false, loaded: false, failed: true, error: [err.message] })
    }
  }

  const handleConfirmMulticarts = async (params = {}) => {
    const data = {
      ...params
    }
    const confirmCartRes = await confirmMultiCarts(cartUuid, data)
    if (confirmCartRes.result.order?.uuid || confirmCartRes?.result?.status === 'completed') {
      onPlaceOrderClick && onPlaceOrderClick(confirmCartRes.result.order || { id: confirmCartRes.result.id })
    }
  }

  useEffect(() => {
    if (deliveryOptionSelected === undefined) {
      setDeliveryOptionSelected(null)
    }
  }, [instructionsOptions])

  useEffect(() => {
    Promise.any([getDeliveryOptions(), getLoyaltyPlans()])
    getValidationFieldOrderTypes()
  }, [])

  useEffect(() => {
    if (typeof window?.location?.search === 'string') {
      const urlParams = new URLSearchParams(window?.location?.search)
      const paramsObj = Object.fromEntries(urlParams.entries())
      getMultiCart(true, {
        params: {
          ...paramsObj
        }
      })
    } else {
      getMultiCart()
    }
  }, [])

  useEffect(() => {
    if (cartGroup.loading || !cartGroup.result?.uuid) return
    applyStoredReferralCode(cartGroup.result)
  }, [applyStoredReferralCode, cartGroup.loading, cartGroup.result])

  useEffect(() => {
    if (cartGroup?.result?.status === 'completed') {
      onPlaceOrderClick && onPlaceOrderClick(cartGroup.result, { id: cartGroup.result.id })
    }
  }, [cartGroup?.result?.status])

  useEffect(() => {
    const handleCartUpdate = (cart) => {
      if (cart?.status !== 1 || !cart?.order?.uuid) return
      handleOrderRedirect && handleOrderRedirect({ id: cart?.cart_group_id || cart?.order?.id })
    }
    // Only listen when the OrderContext already does (it joins the carts room). Remember whether
    // this effect registered, so the cleanup removes exactly that and does not depend on the
    // emitter's state at cleanup time.
    let registered = false
    if ((isListenOrderUpdate) && socket?.socket?._callbacks?.$carts_update) {
      socket.on('carts_update', handleCartUpdate)
      registered = true
    }
    return () => {
      if (registered) {
        socket.off('carts_update', handleCartUpdate)
      }
    }
  }, [socket, isListenOrderUpdate])

  return (
    <>
      {UIComponent && (
        <UIComponent
          {...props}
          placing={placing}
          openCarts={openCarts}
          rewardRate={loyaltyPlansState?.rewardRate}
          loyaltyPlansState={loyaltyPlansState}
          totalCartsPrice={totalCartsPrice}
          paymethodSelected={paymethodSelected}
          handleSelectPaymethod={handleSelectPaymethod}
          handleGroupPlaceOrder={handleGroupPlaceOrder}
          handleSelectWallet={handleSelectWallet}
          handlePaymethodDataChange={handlePaymethodDataChange}
          handleChangeDeliveryOption={handleChangeDeliveryOption}
          deliveryOptionSelected={deliveryOptionSelected}
          instructionsOptions={instructionsOptions}
          cartGroup={cartGroup}
          referralLines={openCarts.map(cart => cart?.referral).filter(Boolean)}
          referralNotice={openCarts.map(cart => cart?.referral?.notice).find(Boolean) ?? null}
          useReferralDiscount={openCarts.some(cart => cart?.use_referral_discount)}
          updatingReferralDiscount={updatingReferralDiscount}
          referralAttribution={referralAttribution}
          handleUseReferralDiscountChange={handleUseReferralDiscountChange}
          walletState={walletState}
          canPayWithPoints={pointsPaymentEnabled}
          totalCartsFee={totalCartsFee}
          cartsInvalid={cartsInvalid}
          checkoutFieldsState={checkoutFieldsState}
          retryCheckoutFields={getValidationFieldOrderTypes}
          getMultiCart={getMultiCart}
        />
      )}
    </>
  )
}

MultiCheckout.propTypes = {
  /**
   * UI Component, this must be containt all graphic elements and use parent props
   */
  UIComponent: PropTypes.elementType,
  /**
   * Optional: handleGroupPlaceOrder does nothing until the order types' checkout fields are loaded
   * (the UI says when, and offers `retryCheckoutFields`). Off by default.
   */
  requireCheckoutFields: PropTypes.bool,
  /**
   * Keep in `openCarts` the carts that only the delivery quote makes invalid (`valid_delivery_quote`
   * false), so the UI can say why and offer a way out, and resolve handleGroupPlaceOrder to
   * `{ error: true, rejection: { quoteErrors, totalChanged, previous } }` instead of an alert when the
   * place is refused because of the quote or a new total. Off by default: those carts are left out.
   */
  keepQuoteBlockedCarts: PropTypes.bool
}
