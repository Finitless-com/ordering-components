import React, { useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { useSession } from '../../../contexts/SessionContext'
import { useApi } from '../../../contexts/ApiContext'
import { useEvent } from '../../../contexts/EventContext'
import { useWebsocket } from '../../../contexts/WebsocketContext'

const DEFAULT_PAGE_SIZE = 10

const toPagination = (pagination, pageSize) => ({
  currentPage: pagination?.current_page ?? 1,
  pageSize: pagination?.page_size ? pagination.page_size : pageSize,
  totalPages: pagination?.total_pages ?? 1,
  totalItems: pagination?.total ?? null,
  from: pagination?.from ?? null,
  to: pagination?.to ?? null
})

/**
 * Component to list what the customer redeemed and what was given to them (newest first),
 * without UI component. Rows are passed as the API presents them (`role`, `points`, `coupon`,
 * `gift_card`...), reloaded when `platform_product_redeemed` is emitted.
 */
export const RedemptionsList = (props) => {
  const { UIComponent, paginationSettings } = props
  const pageSize = paginationSettings?.pageSize ?? DEFAULT_PAGE_SIZE

  const [{ token, user, auth }] = useSession()
  const [ordering] = useApi()
  const socket = useWebsocket()
  const [events] = useEvent()

  const [state, setState] = useState({ loading: true, loadingMore: false, redemptions: [], error: null })
  const [pagination, setPagination] = useState({ currentPage: 0, pageSize, totalPages: null, totalItems: null, from: null, to: null })
  const requestRef = useRef(0)

  const fetchPage = async (page) => {
    const response = await fetch(
      `${ordering.root}/users/${user.id}/redemptions?orderBy=-id&page=${page}&page_size=${pageSize}`,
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
    return response.json()
  }

  /**
   * First page again: the list is replaced when the answer arrives (it does not blink empty)
   */
  const reload = async () => {
    const requestId = ++requestRef.current
    try {
      setState(prev => ({ ...prev, loading: true, loadingMore: false, error: null }))
      const { error, result, pagination: page } = await fetchPage(1)
      if (requestId !== requestRef.current) return
      if (error) {
        setState(prev => ({ ...prev, loading: false, error: result }))
        return
      }
      setPagination(toPagination(page, pageSize))
      setState({ loading: false, loadingMore: false, redemptions: result, error: null })
    } catch (err) {
      if (requestId !== requestRef.current) return
      setState(prev => ({ ...prev, loading: false, error: [err.message] }))
    }
  }

  const hasMore = pagination.totalPages !== null && pagination.currentPage < pagination.totalPages

  const loadMore = async () => {
    if (state.loading || state.loadingMore || !hasMore) return
    const requestId = ++requestRef.current
    try {
      setState(prev => ({ ...prev, loadingMore: true, error: null }))
      const { error, result, pagination: page } = await fetchPage(pagination.currentPage + 1)
      if (requestId !== requestRef.current) return
      if (error) {
        setState(prev => ({ ...prev, loadingMore: false, error: result }))
        return
      }
      setPagination(toPagination(page, pageSize))
      setState(prev => ({ ...prev, loadingMore: false, redemptions: prev.redemptions.concat(result) }))
    } catch (err) {
      if (requestId !== requestRef.current) return
      setState(prev => ({ ...prev, loadingMore: false, error: [err.message] }))
    }
  }

  const reloadRef = useRef(reload)
  reloadRef.current = reload

  useEffect(() => {
    if (!auth || !user?.id) return
    reload()
  }, [auth, user?.id])

  useEffect(() => {
    const handleRedeemed = () => reloadRef.current()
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
          redemptions={state.redemptions}
          loading={state.loading}
          loadingMore={state.loadingMore}
          error={state.error}
          pagination={pagination}
          hasMore={hasMore}
          loadMore={loadMore}
          reload={reload}
        />
      )}
    </>
  )
}

RedemptionsList.propTypes = {
  /**
   * UI Component, this must be containt all graphic elements and use parent props
   */
  UIComponent: PropTypes.elementType,
  /**
   * Page size of the list (default 10)
   */
  paginationSettings: PropTypes.shape({
    pageSize: PropTypes.number
  })
}
