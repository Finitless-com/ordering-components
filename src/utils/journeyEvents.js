import { JOURNEY_BUS_EVENTS } from './journeyBusEvents'

export { JOURNEY_BUS_EVENTS }

export const ORDER_TYPE_KEYS = { 1: 'delivery', 2: 'pickup', 3: 'eat_in', 4: 'curbside', 5: 'drive_thru', 6: 'seat_delivery', 7: 'catering_delivery', 8: 'catering_pickup', 9: 'reservation' }

const clean = (properties) => Object.keys(properties).reduce((acc, key) => {
  const value = properties[key]
  if (value !== undefined && value !== null && value !== '') acc[key] = value
  return acc
}, {})

const productsCount = (products) => Array.isArray(products) && products.length > 0
  ? products.reduce((sum, product) => sum + (Number(product?.quantity) || 0), 0)
  : undefined

const placedOrderId = (order) => {
  if (order?.order_number !== undefined && order.order_number !== null) return order.order_number
  if (order?.order_id !== undefined && order.order_id !== null) return order.order_id
  if (order?.order_uuid !== undefined && order.order_uuid !== null) return order.order_uuid
  const id = order?.id
  if (id !== undefined && id !== null && id !== order?.cart_id) return id
  return undefined
}

const productValue = (product) => {
  if (product?.total != null) return product.total
  if (product?.price != null && product?.quantity != null) return product.price * product.quantity
  return undefined
}

const cartLine = (product, cart, storeNames) => {
  const storeId = cart?.business_id ?? product?.business_id ?? product?.businessId
  return {
    product_id: product?.id,
    product_name: product?.name,
    price: product?.price,
    quantity: product?.quantity,
    value: productValue(product),
    store_id: storeId,
    store_name: cart?.business?.name ?? storeNames?.[storeId]
  }
}

const builders = {
  store_list_viewed: ([data]) => ({
    name: 'Store List Viewed',
    properties: { stores_count: data?.stores_count }
  }),
  store_viewed: ([business]) => ({
    name: 'Store Viewed',
    properties: { store_id: business?.id, store_name: business?.name, store_slug: business?.slug }
  }),
  product_viewed: ([product, extra], context) => {
    const storeId = extra?.business?.id ?? product?.business_id ?? product?.businessId
    return {
      name: 'Product Viewed',
      properties: {
        product_id: product?.id,
        product_name: product?.name,
        price: product?.price,
        store_id: storeId,
        store_name: extra?.business?.name ?? context.storeNames?.[storeId]
      }
    }
  },
  product_added: ([product, cart], context) => ({
    name: 'Product Added',
    properties: cartLine(product, cart, context.storeNames)
  }),
  cart_product_removed: ([product, cart], context) => ({
    name: 'Product Removed',
    properties: cartLine(product, cart, context.storeNames)
  }),
  checkout_started: ([cart], context) => ({
    name: 'Checkout Started',
    properties: {
      cart_id: cart?.uuid,
      store_id: cart?.business_id,
      store_name: cart?.business?.name ?? context.storeNames?.[cart?.business_id],
      total: cart?.total,
      products_count: productsCount(cart?.products)
    }
  }),
  order_placed: ([order]) => ({
    name: 'Order Placed',
    properties: {
      order_id: placedOrderId(order),
      store_id: order?.business_id,
      store_name: order?.business?.name,
      total: order?.total,
      tax: order?.tax_total,
      delivery_fee: order?.delivery_zone_price,
      payment_method: order?.paymethod,
      products_count: order?.products_count
    }
  }),
  singup_user: () => ({ name: 'Signed Up', properties: {} }),
  user_logged_in: () => ({ name: 'Logged In', properties: {} })
}

const ownOrderType = (busName, args) => busName === 'order_placed' ? args[0]?.delivery_type : undefined

export const toJourneyEvent = (busName, args, context) => {
  if (!JOURNEY_BUS_EVENTS.includes(busName)) return null
  const list = Array.isArray(args) ? args : []
  const ctx = context || {}
  const event = builders[busName](list, ctx)
  const orderType = ownOrderType(busName, list) ?? ctx.orderType
  return {
    name: event.name,
    properties: clean({
      ...event.properties,
      order_type: ORDER_TYPE_KEYS[orderType],
      currency: ctx.currency
    })
  }
}
