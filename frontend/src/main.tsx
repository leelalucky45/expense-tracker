import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import { ApiError } from './lib/api-error'

const root = createRoot(document.getElementById('root') as HTMLElement)
const missing = (
  ['VITE_API_URL', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'] as const
).filter((name) => !import.meta.env[name])

if (missing.length > 0) {
  root.render(
    <main className="mx-auto max-w-lg p-8">
      <h1 className="text-xl font-semibold">Setup is incomplete</h1>
      <p className="mt-2">Set these environment variables, then rebuild: {missing.join(', ')}</p>
    </main>,
  )
} else {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Retrying cannot fix a 4xx response.
        retry: (failures, error) =>
          failures < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      },
    },
  })
  // Loaded here because the Supabase client throws if its settings are missing.
  const { App } = await import('./App')
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <App />
        </BrowserRouter>
      </QueryClientProvider>
    </StrictMode>,
  )
}
