const countProducts = (products) => {
  if (!Array.isArray(products) || products.length === 0) return undefined
  return products.reduce((sum, product) => sum + (Number(product?.quantity) || 0), 0)
}

export const toPlacedOrder = (cart) => ({
  id: cart.order?.uuid ?? cart.uuid,
  cart_id: cart.uuid,
  order_id: cart.order?.id,
  order_number: cart.order?.id ?? cart.order_id ?? undefined,
  order_uuid: cart.order?.uuid,
  business: { name: cart.business?.name },
  total: cart.total,
  tax_total: cart.tax,
  delivery_zone_price: cart.delivery_price,
  business_id: cart.business_id,
  paymethod: cart.paymethod_data?.gateway,
  delivery_type: cart.order?.delivery_type ?? cart.delivery_type,
  products_count: countProducts(cart.products)
})
