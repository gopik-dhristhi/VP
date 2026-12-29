import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type OrderSummary } from './api'

export function useOrders(path: string, token: string | null) {
  const [orders, setOrders] = useState<OrderSummary[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const latest = useRef(0)

  const reload = useCallback(() => {
    if (!token) return
    const request = ++latest.current
    void api<OrderSummary[]>(path, token)
      .then((loaded) => {
        if (request !== latest.current) return
        setOrders(loaded)
        setLoadError('')
      })
      .catch((reason: unknown) => {
        if (request !== latest.current) return
        setLoadError(reason instanceof Error ? reason.message : 'Unable to load orders')
      })
  }, [path, token])

  useEffect(() => {
    reload()
    return () => {
      latest.current += 1
    }
  }, [reload])

  return { orders, loadError, reload }
}
