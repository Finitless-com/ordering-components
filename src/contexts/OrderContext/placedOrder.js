export const toPlacedOrder = (cart) => ({
  id: cart.order?.uuid,
  order_id: cart.order?.id,
  business: { name: cart.business?.name },
  total: cart.total,
  tax_total: cart.tax,
  delivery_zone_price: cart.delivery_price,
  business_id: cart.business_id,
  paymethod: cart.paymethod_data?.gateway
})
