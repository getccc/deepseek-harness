/** Loading, retry and request lifetime for knowledge listings. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './panels.module.css'

/**
 * Present one listing request, ignoring late answers after navigation.
 * @param props - The read, its feedback labels and the view for an authorized answer.
 * @returns The list, its loading rows or a retry control.
 */
export function ListRead<T>({ load, loading, failed, retry, pending, children }: {
  readonly load: () => Promise<T>
  readonly loading: string
  readonly failed: string
  readonly retry: string
  /** Previously retrieved content to keep visible while loading or after a failed read. */
  readonly pending?: () => ReactNode
  readonly children: (value: T) => ReactNode
}) {
  const [attempt, setAttempt] = useState(0)
  const retryRead = useCallback(() => { setAttempt(value => value + 1) }, [])
  const [result, setResult] = useState<{ value: T } | 'failed' | 'loading'>('loading')
  useEffect(() => {
    let live = true
    setResult('loading')
    load().then((value) => {
      if (live) setResult({ value })
    }, () => {
      if (live) setResult('failed')
    })
    return () => { live = false }
  }, [load, attempt])

  if (result === 'loading') return pending?.() ?? (
    <div className={css.skeleton} role="status" aria-label={loading}>
      <i /><i /><i />
    </div>
  )
  if (result === 'failed') return (<>
    {pending?.()}
    <div className={css.empty}>
      <span role="alert">{failed}</span>
      <Button variant="outline" size="sm" onClick={retryRead}>{retry}</Button>
    </div>
  </>)
  return children(result.value)
}
