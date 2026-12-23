import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import PropTypes from 'prop-types'
import { useOrder } from '../../contexts/OrderContext'
import { useConfig } from '../../contexts/ConfigContext'
import { useApi } from '../../contexts/ApiContext'
import { useSession } from '../../contexts/SessionContext'
import { useToast, ToastType } from '../../contexts/ToastContext'
import { useLanguage } from '../../contexts/LanguageContext'
import { useWebsocket } from '../../contexts/WebsocketContext'
import { useReferral } from '../../contexts/ReferralContext'
import { isBlockingApplePayConfirmError } from '../../utils/applePayConfirm'
import { getPlaceAmount } from '../../utils/placeAmount'
import { normalizeReferralCode, referralAttributionSettled } from '../../utils/referral'

/**
 * Redirect gateways whose pending cart (status 2) can be released on demand,
 * with the body to send to the confirm endpoint for each one
 */
const releasablePendingCartGateways = {
  mercado_pago_checkout_pro: { mercado_pago_data: { status: 'cancelled' } },
  mercado_pago_checkout_pro_direct: { mercado_pago_data: { status: 'cancelled' } }
}

const getPaymethodData = (cart) => {
  const data = cart?.paymethod_data
  if (typeof data === 'string') {
    try {
      return JSON.parse(data)
    } catch {
      return null
    }
  }
  return data
}

/**
 * Component to manage Checkout page behavior without UI component
 */
export const Checkout = (props) => {
  props = { ...defaultProps, ...props }
  const {
    cartState,
    propsToFetch,
    actionsBeforePlace,
    handleCustomClick,
    onPlaceOrderClick,
    UIComponent,
    isApp,
    isKiosk,
    isCustomerMode,
    isListenOrderUpdate,
    handleOrderRedirect,
    instructionsOptionsDefault,
    enableCheckoutFieldsRetry,
    returnQuoteRefusal
  } = props

  const [ordering] = useApi()
  const socket = useWebsocket()
  const [{ options }, { refreshOrderOptions }] = useOrder()
  const [{ configs }, { refreshConfigs }] = useConfig()

  const [placing, setPlacing] = useState(false)
  const [updatingReferralDiscount, setUpdatingReferralDiscount] = useState(false)
  const [referralAttribution, setReferralAttribution] = useState(null)
  const referralApplyRef = useRef(null)
  const [errors, setErrors] = useState(null)
  /**
   * Language context
   */
  const [, t] = useLanguage()
  /**
   * Order context
   */
  const [orderState, { placeCart, confirmCart, setStateValues, changePaymethod }] = useOrder()
  /**
   * Session content
   */
  const [{ token, user }] = useSession()
  const [, { getReferralCode, consumeReferralCode }] = useReferral()
  /**
   * Toast state
   */
  const [, { showToast }] = useToast()
  /**
   * Delivery Instructions options
   */
  const [instructionsOptions, setInstructionsOptions] = useState({ loading: false, result: instructionsOptionsDefault ?? [{ id: null, enabled: true, name: t('EITHER_WAY', 'Either way') }], error: null })
  /**
   * Delivery instructions selected
   */
  const [deliveryOptionSelected, setDeliveryOptionSelected] = useState(undefined)
  /**
 * Comment state
 */
  const [commentState, setCommentState] = useState({ loading: false, result: null, error: null })
  /**
   * Object to save an object with business information
   */
  const [businessDetails, setBusinessDetails] = useState({ business: null, loading: true, error: null })
  const businessRequest = useRef(0)
  /**
   * This must be contains an object with info about paymente selected
   */
  const [paymethodSelected, setPaymethodSelected] = useState(null)
  /**
   * Loyalty plans state
   */
  const [loyaltyPlansState, setLoyaltyPlansState] = useState({ loading: true, error: null, result: [] })

  const [checkoutFieldsState, setCheckoutFieldsState] = useState({ fields: [], loading: !!enableCheckoutFieldsRetry, error: null })
  const checkoutFieldsRequest = useRef(0)

  const businessId = props.uuid
    ? Object.values(orderState.carts).find(_cart => _cart?.uuid === props.uuid)?.business_id ?? {}
    : props.businessId
  /**
   * Current cart
   */
  const cart = businessId && typeof businessId === 'number' ? orderState.carts?.[`businessId:${businessId}`] : orderState.carts?.['businessId:null']

  // The place request prices the cart again after it stores a code. Sending the
  // code there changes the total the customer already confirmed. Store it on
  // the cart first and pay the total that comes back.
  const applyStoredReferralCode = useCallback(async (currentCart) => {
    if (!currentCart?.uuid || !token) return currentCart
    const pending = referralApplyRef.current
    if (pending?.uuid === currentCart.uuid) return pending.promise

    let referralCode = null
    try {
      referralCode = await getReferralCode()
    } catch {
      return currentCart
    }
    if (!referralCode) return currentCart

    const task = { uuid: currentCart.uuid, promise: null }
    referralApplyRef.current = task
    task.promise = (async () => {
      try {
        const response = await ordering
          .setAccessToken(token)
          .carts(currentCart.uuid)
          .set({ referral_code: referralCode })
        const content = response?.content
        const result = content?.result
        if (!content || content.error || !result?.uuid) {
          if (referralApplyRef.current === task) referralApplyRef.current = null
          return currentCart
        }
        const key = result.business_id ? `businessId:${result.business_id}` : 'businessId:null'
        setStateValues({
          carts: {
            ...orderState.carts,
            [key]: result
          }
        })
        if (content.referral_attribution) setReferralAttribution(content.referral_attribution)
        if (referralAttributionSettled(content.referral_attribution)) await consumeReferralCode()
        return result
      } catch {
        if (referralApplyRef.current === task) referralApplyRef.current = null
        return currentCart
      }
    })()

    return task.promise
  }, [consumeReferralCode, getReferralCode, orderState.carts, ordering, setStateValues, token])

  useEffect(() => {
    if (!cart?.uuid || !token) return
    applyStoredReferralCode(cart)
  }, [applyStoredReferralCode, cart?.uuid, token])
  /**
   * Place spot state from chackout
   */
  const [placeSpotNumber, setPlaceSpotNumber] = useState(cartState?.cart?.spot_number ?? cart?.spot_number)
  /**
   * Body to release the current cart when it is pending on a releasable gateway
   */
  const paymethodData = getPaymethodData(cart)
  const releasePendingCartBody = cart?.status === 2 &&
    Object.prototype.hasOwnProperty.call(releasablePendingCartGateways, paymethodData?.gateway)
    ? releasablePendingCartGateways[paymethodData.gateway]
    : undefined
  const isPendingCartReleasable = !!releasePendingCartBody
  const [releasingPendingCart, setReleasingPendingCart] = useState(false)
  const releasingPendingCartRef = useRef(false)
  /**
   * Timeout for update cart comment
   */
  let timeout = null
  /**
   * Cart comment stagged
   */
  let previousComment
  /**
   * order types delivery
   */
  const orderTypesDelivery = [1, 7]
  /**
   * Method to get business from API
   */

  const paymethodsWithoutSaveCard = ['credomatic']

  const globalPayIFrameUrl = useMemo(() => `https://globalpay.plugins.orderingplus.com/${ordering.project}/views/card_form/user/${user?.id}/business/${businessDetails?.business?.id}`, [ordering.project, user, businessDetails])

  const cybersourceIFrameUrl = useMemo(() => `https://cybersource.plugins.orderingplus.com/${ordering.project}/views/card_form/user/${user?.id}/business/${businessDetails?.business?.id}`, [ordering.project, user, businessDetails])

  const braintreeIFrameUrl = useMemo(() => `https://paypal-braintree.plugins.orderingplus.com/${ordering.project}/views/card_form/user/${user?.id}/business/${businessDetails?.business?.id}?access_token=${token}&language=${ordering.language}`, [ordering.project, ordering.language, user, businessDetails, token])

  const getBusiness = async () => {
    const request = ++businessRequest.current
    setBusinessDetails(current => ({ ...current, loading: true }))
    refreshConfigs()
    try {
      const parameters = {
        type: orderState.options?.type,
        version: 'v2'
      }
      const { content: { result, error } } = await ordering.businesses(businessId).select(propsToFetch).parameters(parameters).get()
      if (request !== businessRequest.current) return
      if (!error && cartState.cart?.paymethod_id) {
        const paymethodSelected = result?.paymethods?.find(paymethod => paymethod?.paymethod_id === cartState.cart?.paymethod_id)
        if (paymethodSelected?.paymethod?.id) {
          handlePaymethodChange({
            paymethodId: paymethodSelected?.paymethod?.id,
            gateway: paymethodSelected?.paymethod?.gateway,
            paymethod: {
              ...paymethodSelected?.paymethod,
              credentials: {
                ...paymethodSelected?.data
              }
            },
            data: cart?.paymethod_data,
            id: paymethodSelected?.paymethod?.id
          })
        }
      }
      setBusinessDetails({
        loading: false,
        business: error ? null : result,
        error: error ? (result ?? error) : null
      })
    } catch (error) {
      if (request !== businessRequest.current) return
      setBusinessDetails(current => ({
        ...current,
        loading: false,
        error
      }))
    }
  }
  /**
   * Method to handle click on Place order
   */
  const handlerClickPlaceOrder = async (paymentOptions, payloadProps, confirmPayment, dismissPlatformPay, paymethod = null, options = {}) => {
    if (placing) {
      showToast(ToastType.Info, t('CART_IN_PROGRESS', 'Cart in progress'))
      return
    }
    let _cart = businessId && typeof businessId === 'number' ? orderState.carts?.[`businessId:${businessId}`] : orderState.carts?.['businessId:null']
    _cart = await applyStoredReferralCode(_cart)
    const _paymethodSelected = paymethod ?? paymethodSelected
    let paymethodData = _paymethodSelected?.data
    if (_paymethodSelected?.paymethod && ['stripe', 'stripe_connect', 'stripe_connect_v2', 'stripe_direct'].includes(_paymethodSelected?.paymethod?.gateway)) {
      paymethodData = {
        source_id: _paymethodSelected?.data?.id
      }
    }
    let payload = {
      amount: getPlaceAmount(_cart)
    }

    if (_cart?.offer_id) payload.offer_id = _cart?.offer_id

    if (_paymethodSelected?.paymethod) {
      payload = {
        ...payload,
        paymethod_id: _paymethodSelected?.paymethodId,
        paymethod_data: _paymethodSelected?.data
      }
    }

    if (orderTypesDelivery.includes(orderState?.options?.type)) {
      payload = {
        ...payload,
        delivery_zone_id: _cart?.business_id ? _cart.delivery_zone_id : 0
      }
    }

    payload.use_referral_discount = Boolean(_cart?.use_referral_discount)

    if (handleCustomClick) {
      handleCustomClick(payload, _paymethodSelected, _cart)
      return
    }
    if (!_cart) return
    payload = {
      paymethod_id: paymentOptions?.paymethod_id,
      ...payload,
      ...payloadProps,
      paymethod_data: {
        ...paymethodData,
        ...paymentOptions
      }
    }
    // Where a redirect gateway sends the buyer back. Sent on every place, not
    // only through changePaymethod: a retry with the same paymethod skips
    // changePaymethod and the cart then holds the previous attempt's result,
    // so the gateway got no success_url (ORD-3592). Falls back to the screen's
    // returnUrl prop when the caller passes none.
    const returnUrl = options.returnUrl ?? props.returnUrl
    if (returnUrl) {
      payload.paymethod_data.success_url = returnUrl
      payload.paymethod_data.cancel_url = returnUrl
    }
    if (options.urlscheme) {
      payload.paymethod_data.urlscheme = options.urlscheme
    }
    setPlacing(true)
    const spotReady = await onChangeSpot()
    if (!spotReady) {
      setPlacing(false)
      return { error: true }
    }
    if (paymethodsWithoutSaveCard.includes(_paymethodSelected?.paymethod?.gateway)) {
      delete payload.paymethod_data
    }
    const result = await (returnQuoteRefusal
      ? placeCart(_cart.uuid, payload, { returnQuoteRefusal })
      : placeCart(_cart.uuid, payload))

    if (result?.rejection) {
      // the cart of the answer is already applied: reading the order options again would leave its quote pending
      if (dismissPlatformPay && _paymethodSelected?.paymethod?.gateway === 'apple_pay') {
        await dismissPlatformPay()
      }
      setPlacing(false)
      return {
        error: true,
        rejection: {
          ...result.rejection,
          previous: { fee: _cart.delivery_price_with_discount, total: payload.amount }
        }
      }
    }

    if (result?.error || !result) {
      setErrors(result?.result)
      if (dismissPlatformPay && _paymethodSelected?.paymethod?.gateway === 'apple_pay') {
        await dismissPlatformPay()
      }
      refreshOrderOptions()
      setPlacing(false)
      return { error: true, result }
    }

    const cartResult = result?.result

    const parsedPaymethodData = getPaymethodData(cartResult)

    if (parsedPaymethodData?.status === 2 && actionsBeforePlace) {
      const sandbox = businessDetails?.business?.paymethods?.find(paymethod => paymethod?.paymethod?.gateway === _paymethodSelected?.gateway)?.sandbox
      const cartWithParsedPaymethod = parsedPaymethodData ? { ...cartResult, paymethod_data: parsedPaymethodData } : cartResult
      await actionsBeforePlace({ ..._paymethodSelected, sandbox }, cartWithParsedPaymethod)
    }
    if (confirmPayment && parsedPaymethodData?.gateway === 'apple_pay') {
      const { error: confirmApplePayError } = await confirmPayment(parsedPaymethodData?.result?.client_secret)
      if (isBlockingApplePayConfirmError(confirmApplePayError)) {
        setErrors(confirmApplePayError)
        setPlacing(false)
        return { error: true, result: confirmApplePayError }
      }
    }
    if (paymethodsWithoutSaveCard.includes(parsedPaymethodData?.gateway) &&
      parsedPaymethodData?.result?.hash &&
      parsedPaymethodData?.status === 2 &&
      !payloadProps.isNative
    ) {
      handleConfirmCredomaticPage(cartResult, _paymethodSelected)
    }

    if (['computop'].includes(parsedPaymethodData?.gateway) &&
      parsedPaymethodData?.result?.Len &&
      parsedPaymethodData?.status === 2 &&
      !payloadProps.isNative
    ) {
      handleConfirmComputopPage(cartResult, _paymethodSelected)
    }

    setPlacing(false)
    const cartForCallback = parsedPaymethodData
      ? { ...cartResult, paymethod_data: parsedPaymethodData }
      : cartResult
    onPlaceOrderClick && onPlaceOrderClick(payload, _paymethodSelected, cartForCallback, options)
    return { paymethod: _paymethodSelected, cart: cartForCallback }
  }

  const handlePaymethodChange = (paymethod) => {
    setPaymethodSelected(paymethod)
  }

  const handleApplyReferralCode = async (rawCode) => {
    const referralCode = normalizeReferralCode(rawCode)
    if (!referralCode || !cart?.uuid || !token) return { error: true, result: null }
    try {
      const response = await ordering
        .setAccessToken(token)
        .carts(cart.uuid)
        .set({ referral_code: referralCode })
      const content = response?.content
      const result = content?.result
      if (!content?.error && result?.uuid) {
        const key = result.business_id ? `businessId:${result.business_id}` : 'businessId:null'
        setStateValues({
          carts: {
            ...orderState.carts,
            [key]: result
          }
        })
      }
      if (content?.referral_attribution) setReferralAttribution(content.referral_attribution)
      if (referralAttributionSettled(content?.referral_attribution)) await consumeReferralCode()
      return content
    } catch (error) {
      return { error: true, result: [error.message] }
    }
  }

  const handleUseReferralDiscountChange = async (enabled) => {
    if (!cart?.uuid) return { error: true, result: null }
    setUpdatingReferralDiscount(true)
    try {
      const response = await ordering
        .setAccessToken(token)
        .carts(cart.uuid)
        .set({ use_referral_discount: Boolean(enabled) })
      const { error, result } = response.content
      if (!error && result?.business_id) {
        setStateValues({
          carts: {
            ...orderState.carts,
            [`businessId:${result.business_id}`]: result
          }
        })
      }
      return response.content
    } catch (error) {
      return { error: true, result: [error.message] }
    } finally {
      setUpdatingReferralDiscount(false)
    }
  }

  /**
   * Method to release a cart left pending by a redirect gateway
   */
  const handleReleasePendingCart = async () => {
    if (!isPendingCartReleasable || releasingPendingCartRef.current) return
    releasingPendingCartRef.current = true
    setReleasingPendingCart(true)
    try {
      const { error, result, cart: errorCart } = (await confirmCart(cart.uuid, releasePendingCartBody)) ?? {}
      const confirmedCart = error ? errorCart : result
      let outcome = 'error'
      if (!error && (result?.status === 1 || result?.order?.uuid)) {
        outcome = 'order_created'
      } else if (!error && result?.status === 2) {
        outcome = 'still_pending'
      } else if (confirmedCart?.status === 4) {
        outcome = 'released'
      }
      return { outcome, order: confirmedCart?.order, cart: confirmedCart, result }
    } finally {
      releasingPendingCartRef.current = false
      setReleasingPendingCart(false)
    }
  }

  const onRemoveSpotNumber = (businessSlug) => {
    const spotNumberFromStorage = window.localStorage.getItem('table_number')
    if (!spotNumberFromStorage) return
    const slug = JSON.parse(spotNumberFromStorage)?.slug
    if (businessSlug === slug) {
      window.localStorage.removeItem('table_number')
    }
  }

  /**
   * change place spot from checkout
   */
  const handleChangeSpot = async ({ isCheckout = true, bodyToSend }) => {
    try {
      const id = isCheckout ? cart?.uuid : cart?.id
      const endpointToFetch = isCheckout
        ? ordering.setAccessToken(token).carts(id).set(bodyToSend)
        : ordering.setAccessToken(token).orders(id).save(bodyToSend)

      const { content: { error, result } } = await endpointToFetch

      if (!error && !isApp) {
        onRemoveSpotNumber && onRemoveSpotNumber(cart?.business?.slug)
      }

      showToast(
        error ? ToastType.Error : ToastType.Success,
        error
          ? t('ERROR', result[0])
          : t('SPOT_CHANGE_SUCCESS_CONTENT', 'Changes applied correctly')
      )
      return !error
    } catch {
      return false
    }
  }

  const onChangeSpot = async () => {
    if (options.type === 3 && (!cartState?.cart?.spot_number && !cart?.spot_number)) {
      const bodyToSend = {}
      placeSpotNumber && (bodyToSend.spot_number = placeSpotNumber)

      if (Object.keys(bodyToSend).length) {
        return handleChangeSpot({ bodyToSend })
      }
    }
    return true
  }

  /**
   * change comment for cart
   */
  const handleChangeComment = (value) => {
    try {
      if (previousComment !== value) {
        clearTimeout(timeout)
        timeout = setTimeout(async function () {
          setCommentState({ ...commentState, loading: true })
          const uuid = cart?.uuid
          const response = await fetch(`${ordering.root}/carts/${uuid}`, {
            'Content-Type': 'application/json',
            method: 'PUT',
            body: JSON.stringify({
              comment: value
            }),
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
              'X-App-X': ordering.appId,
              'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
              'X-Socket-Id-X': socket?.getId()
            }
          })
          const { result, error } = await response.json()
          if (error) {
            setCommentState({ ...commentState, loading: false, error: true, result })
            showToast(ToastType.Error, result)
            return
          }
          setCommentState({ ...commentState, loading: false, error: null, result })
        }, 750)
      }
      previousComment = value
    } catch (err) {
      setCommentState({ ...commentState, loading: false, error: true, result: err.message })
      showToast(ToastType.Error, err.message)
    }
  }

  const getDeliveryOptions = async () => {
    try {
      const response = await fetch(`${ordering.root}/delivery_options`, {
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

  const handleChangeDeliveryOption = async (value) => {
    try {
      const response = await fetch(`${ordering.root}/carts/${cart?.uuid}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `bearer ${token}`,
          'X-App-X': ordering.appId,
          'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
          'X-Socket-Id-X': socket?.getId()
        },
        body: JSON.stringify({
          delivery_option_id: value
        })
      })
      const { result, error } = await response.json()
      if (error) {
        showToast(ToastType.Error, result)
        return
      }
      const carts = orderState.carts
      carts[`businessId:${result.business_id}`] = result
      setStateValues({ carts })
      setDeliveryOptionSelected(result?.delivery_option_id)
    } catch (err) {
      showToast(ToastType.Error, err.message)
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
        result: error ? [] : result
      })
    } catch (error) {
      setLoyaltyPlansState({
        ...loyaltyPlansState,
        loading: false,
        result: []
      })
    }
  }

  const handleConfirmCredomaticPage = async (cart, paymethodSelected) => {
    const isSandbox = configs?.credomatic_integration_sandbox?.value === '1'
    const keyId = isSandbox ? configs?.credomatic_integration_public_sandbox_key?.value : configs?.credomatic_integration_public_production_key?.value
    const processorId = configs?.credomatic_integration_processor_id?.value
    try {
      const cartUuid = cart?.uuid
      const data = {
        type: 'auth',
        key_id: keyId,
        hash: cart?.paymethod_data?.result?.hash,
        time: cart?.paymethod_data?.result?.time,
        amount: getPlaceAmount(cart),
        orderid: cartUuid,
        ccnumber: paymethodSelected?.data?.ccnumber,
        cvv: paymethodSelected?.data?.cvv,
        ccexp: paymethodSelected?.data?.ccexp,
        redirect: window.location.href.replace(window.location.search, '')
      }
      if (processorId) {
        data.processor_id = processorId
      }
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = 'https://credomatic.compassmerchantsolutions.com/api/transact.php'
      form.style.display = 'none'
      // eslint-disable-next-line no-unused-expressions
      Object.keys(data)?.map(key => {
        const formInputName = document.createElement('input')
        formInputName.name = key
        formInputName.value = data[key]
        form.appendChild(formInputName)
      })
      document.body.appendChild(form)
      const requestOptions = {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          data,
          project_code: ordering.project,
          cart_uuid: cartUuid
        })
      }
      await fetch('https://integrations.ordering.co/credomatic/log_generator.php', requestOptions)
      form.submit()
    } catch (err) {
      showToast(ToastType.Error, err.message)
    }
  }

  const handleConfirmComputopPage = async (cart, paymethodSelected) => {
    try {
      const data = cart?.paymethod_data?.result
      const form = document.createElement('form')
      form.method = 'POST'
      form.action = data?.Url
      form.style.display = 'none'
      // eslint-disable-next-line no-unused-expressions
      Object.keys(data)?.map(key => {
        const formInputName = document.createElement('input')
        formInputName.name = key
        formInputName.value = data[key]
        form.appendChild(formInputName)
      })
      document.body.appendChild(form)
      form.submit()
    } catch (err) {
      showToast(ToastType.Error, err.message)
    }
  }

  const getValidationFieldOrderTypes = async () => {
    const request = ++checkoutFieldsRequest.current
    try {
      setCheckoutFieldsState({
        ...checkoutFieldsState,
        loading: true,
        error: enableCheckoutFieldsRetry ? null : checkoutFieldsState.error
      })

      const requestOptions = {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        }
      }
      const response = await fetch(`${ordering.root}/validation_field_order_types`, requestOptions)
      const content = await response.json()
      if (enableCheckoutFieldsRetry && request !== checkoutFieldsRequest.current) return
      const invalidResponse = enableCheckoutFieldsRetry && (response.ok === false || !Array.isArray(content?.result))
      if (!content?.error && !invalidResponse) {
        setCheckoutFieldsState({ fields: content?.result, loading: false })
      } else {
        setCheckoutFieldsState({
          ...checkoutFieldsState,
          loading: false,
          error: enableCheckoutFieldsRetry ? (content?.result || true) : content?.result
        })
      }
    } catch (err) {
      if (enableCheckoutFieldsRetry && request !== checkoutFieldsRequest.current) return
      setCheckoutFieldsState({ ...checkoutFieldsState, loading: false, error: [err.message] })
    }
  }

  const createBusinessUserPaymethod = async (values = {}, callback = () => {}) => {
    try {
      const paymethodId = paymethodSelected?.id || values?.paymethodId
      const url = paymethodSelected?.gateway === 'braintree'
        ? `${ordering.root}/users/${user?.id}/paymethods/${paymethodId}/paymethods`
        : `${ordering.root}/business/${businessId}/paymethods/${paymethodId}/users/${user?.id}/paymethods`
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-App-X': ordering.appId,
          'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
          'X-Socket-Id-X': socket?.getId()
        },
        body: JSON.stringify(values)
      })
      const { result, error } = await response.json()
      if (error) {
        showToast(ToastType.Error, result)
        return
      }
      callback?.(result)
    } catch (err) {
      showToast(ToastType.Error, err.message)
    }
  }

  const deleteBusinessUserPaymethod = async (cardId, callback = () => {}) => {
    try {
      const paymethodId = paymethodSelected?.id
      if (!paymethodId || !cardId) return
      const url = paymethodSelected?.gateway === 'braintree'
        ? `${ordering.root}/users/${user?.id}/paymethods/${paymethodId}/paymethods/${cardId}`
        : `${ordering.root}/business/${businessId}/paymethods/${paymethodId}/users/${user?.id}/paymethods/${cardId}`
      const response = await fetch(url, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-App-X': ordering.appId,
          'X-INTERNAL-PRODUCT-X': ordering.appInternalName,
          'X-Socket-Id-X': socket?.getId()
        }
      })
      const { result, error } = await response.json()
      if (error) {
        showToast(ToastType.Error, result)
        return
      }
      await changePaymethod(businessId, paymethodId, '{}')
      showToast(ToastType.Success, t('CARD_DELETED_SUCCESS', 'Card deleted successfully'))
      callback?.()
    } catch (err) {
      showToast(ToastType.Error, err.message)
    }
  }

  useEffect(() => {
    if (businessId && typeof businessId === 'number') {
      getBusiness()
    }
    return () => { businessRequest.current++ }
  }, [businessId, orderState.options?.type])

  /**
   * Update carts from sockets
   */
  useEffect(() => {
    if (cart && cart.status === 1) {
      let payload
      const data = {
        paymethod_id: paymethodSelected.paymethodId,
        paymethod_data: paymethodSelected?.data,
        delivery_zone_id: cart.delivery_zone_id,
        amount: cart?.balance ?? cart?.total
      }
      if (cart?.offer_id) payload.offer_id = cart?.offer_id
      onPlaceOrderClick && onPlaceOrderClick(data, paymethodSelected, cart)
    }
  }, [cart])

  useEffect(() => {
    if (deliveryOptionSelected === undefined) {
      setDeliveryOptionSelected(cart?.delivery_option_id)
    }
  }, [cart?.delivery_option_id])

  useEffect(() => {
    if (instructionsOptionsDefault && instructionsOptionsDefault.length > 0 && (deliveryOptionSelected === undefined || deliveryOptionSelected === null) && instructionsOptions?.result && instructionsOptions.result.length > 0) {
      const firstEnabledOption = instructionsOptions.result.find(option => option?.enabled)
      if (firstEnabledOption) {
        setDeliveryOptionSelected(firstEnabledOption.id)
      }
    }
  }, [instructionsOptions?.result, instructionsOptionsDefault])

  useEffect(() => {
    const handleCartUpdate = (cart) => {
      if (cart?.status !== 1 || !cart?.order?.uuid) return
      handleOrderRedirect && handleOrderRedirect(cart?.order?.uuid)
    }
    // Only listen when the OrderContext already does (it joins the carts room). Remember whether
    // this effect registered, so the cleanup removes exactly that and does not depend on the
    // emitter's state at cleanup time.
    let registered = false
    if ((isCustomerMode || isListenOrderUpdate) && socket?.socket?._callbacks?.$carts_update) {
      socket.on('carts_update', handleCartUpdate)
      registered = true
    }
    return () => {
      if (registered) {
        socket.off('carts_update', handleCartUpdate)
      }
    }
  }, [socket, isCustomerMode, isListenOrderUpdate])

  useEffect(() => {
    if (!isKiosk) {
      Promise.all(
        [getDeliveryOptions(), getLoyaltyPlans()].map(promise => {
          return promise.then(
            value => Promise.reject(value),
            error => Promise.resolve(error)
          ).catch((error) => Promise.resolve(error))
        })
      )
    }
    getValidationFieldOrderTypes()
    return () => { checkoutFieldsRequest.current++ }
  }, [])

  return (
    <>
      {UIComponent && (
        <UIComponent
          {...props}
          cart={cart}
          referralLine={cart?.referral ?? null}
          referralNotice={cart?.referral?.notice ?? null}
          referralAttribution={referralAttribution}
          useReferralDiscount={Boolean(cart?.use_referral_discount)}
          updatingReferralDiscount={updatingReferralDiscount}
          businessId={businessId}
          placing={placing}
          errors={errors}
          loyaltyPlansState={loyaltyPlansState}
          orderOptions={orderState.options}
          paymethodSelected={paymethodSelected}
          businessDetails={businessDetails}
          retryBusinessDetails={getBusiness}
          commentState={commentState}
          placeSpotNumber={placeSpotNumber}
          setPlaceSpotNumber={setPlaceSpotNumber}
          instructionsOptions={instructionsOptions}
          deliveryOptionSelected={deliveryOptionSelected}
          handlePaymethodChange={handlePaymethodChange}
          handleUseReferralDiscountChange={handleUseReferralDiscountChange}
          handleApplyReferralCode={handleApplyReferralCode}
          handlerClickPlaceOrder={handlerClickPlaceOrder}
          isPendingCartReleasable={isPendingCartReleasable}
          releasingPendingCart={releasingPendingCart}
          handleReleasePendingCart={handleReleasePendingCart}
          handleChangeComment={handleChangeComment}
          handleChangeSpot={handleChangeSpot}
          onChangeSpot={onChangeSpot}
          handleChangeDeliveryOption={handleChangeDeliveryOption}
          handleConfirmCredomaticPage={handleConfirmCredomaticPage}
          checkoutFieldsState={checkoutFieldsState}
          {...(enableCheckoutFieldsRetry ? { retryCheckoutFields: getValidationFieldOrderTypes } : {})}
          globalPayIFrameUrl={globalPayIFrameUrl}
          cybersourceIFrameUrl={cybersourceIFrameUrl}
          braintreeIFrameUrl={braintreeIFrameUrl}
          createBusinessUserPaymethod={createBusinessUserPaymethod}
          deleteBusinessUserPaymethod={deleteBusinessUserPaymethod}
        />
      )}
    </>
  )
}

Checkout.propTypes = {
  /**
   * UI Component, this must be containt all graphic elements and use parent props
   */
  UIComponent: PropTypes.elementType,
  /**
   * Custom method to receive props from checkout page
   */
  handleCustomClick: PropTypes.func,
  /**
   * Where redirect gateways send the buyer back after paying. Sent as
   * success_url/cancel_url on every place unless handlerClickPlaceOrder gets
   * its own options.returnUrl
   */
  returnUrl: PropTypes.string,
  /**
   * onPlaceOrderClick, function to get click event and return business object after default behavior
   */
  onPlaceOrderClick: PropTypes.func,
  /**
   * Start with checkout fields loading and expose retryCheckoutFields to UIComponent.
   */
  enableCheckoutFieldsRetry: PropTypes.bool,
  /**
   * A place refused because of the delivery quote or a new total shows no alert: handlerClickPlaceOrder
   * resolves to `{ error: true, rejection: { quoteError, message, totalChanged, cart, previous } }`
   * (`previous`: the fee and total the customer had accepted). Off by default.
   */
  returnQuoteRefusal: PropTypes.bool
  // /**
  //  * handler values from other components
  //  */
  // handlerValues: PropTypes.func,
}

const defaultProps = {
  propsToFetch: ['id', 'slug', 'name', 'description', 'email', 'cellphone', 'address', 'address_notes', 'paymethods', 'logo', 'location', 'configs', 'schedule', 'today', 'vertical']
}
