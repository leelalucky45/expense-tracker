import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { type CategorySuggestion, suggestCategory } from './ai'

const WAIT_MS = 700

/**
 * A category suggestion for what the user is typing.
 *
 * Debouncing: the request waits until typing pauses for 0.7 s, so "Swiggy lunch" is one request,
 * not twelve. TanStack Query cancels a request whose text is out of date (via its AbortSignal)
 * and caches answers, so the same text is never asked twice. Saving an expense invalidates
 * every query, so suggestions then reflect the new history.
 */
export function useCategorySuggestion(description: string, enabled: boolean) {
  const text = description.trim()
  const [settled, setSettled] = useState(text)

  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), WAIT_MS)
    return () => clearTimeout(timer)
  }, [text])

  const query = useQuery({
    queryKey: ['category-suggestion', settled],
    queryFn: ({ signal }) => suggestCategory(settled, signal),
    enabled: enabled && settled.length >= 2,
    staleTime: Infinity,
    retry: false, // a suggestion is optional: on any error, show nothing
  })

  // Ignore an answer for older text while the user is still typing.
  const suggestion: CategorySuggestion | undefined = query.data
  return enabled && settled === text && suggestion?.category ? suggestion : null
}
