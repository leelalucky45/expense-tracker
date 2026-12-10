import { type FormEvent, useState } from 'react'
import { Link } from 'react-router'
import { FormError } from '../components/Feedback'
import { ThemeToggle } from '../components/ThemeToggle'
import { supabase } from '../lib/supabase'

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)
  const [confirmEmail, setConfirmEmail] = useState<string>()
  const signingUp = mode === 'signup'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const data = new FormData(event.currentTarget)
    const email = String(data.get('email')).trim()
    const password = String(data.get('password'))

    setPending(true)
    setError(undefined)
    // On success, the auth listener in App swaps this page for the dashboard.
    const result = signingUp
      ? await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: window.location.origin },
        })
      : await supabase.auth.signInWithPassword({ email, password })
    setPending(false)

    if (result.error) {
      setError(
        result.error.name === 'AuthRetryableFetchError'
          ? 'Could not reach the login service. Check your connection and try again.'
          : result.error.message,
      )
    } else if (!result.data.session) {
      setConfirmEmail(email)
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-16">
      <div className="absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <div className="mb-8 flex items-center gap-3">
        <img src="/favicon.svg" alt="" className="size-9" />
        <p className="text-lg font-semibold">Expense Tracker</p>
      </div>

      {confirmEmail ? (
        <div role="status">
          <h1 className="text-2xl font-semibold tracking-tight">Check your email</h1>
          <p className="mt-2 text-muted wrap-anywhere">
            If {confirmEmail} can be registered, a confirmation link is on its way. Open it to finish
            signing up.
          </p>
          <Link to="/login" className="btn btn-secondary mt-6">
            Back to log in
          </Link>
        </div>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">
            {signingUp ? 'Create your account' : 'Log in'}
          </h1>
          <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-medium">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                className="field"
              />
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete={signingUp ? 'new-password' : 'current-password'}
                minLength={signingUp ? 8 : undefined}
                aria-describedby={signingUp ? 'password-hint' : undefined}
                required
                className="field"
              />
              {signingUp && (
                <p id="password-hint" className="mt-1.5 text-sm text-muted">
                  At least 8 characters
                </p>
              )}
            </div>
            <FormError message={error} />
            <button type="submit" className="btn btn-primary w-full" aria-disabled={pending}>
              {pending ? 'One moment…' : signingUp ? 'Sign up' : 'Log in'}
            </button>
          </form>
          <p className="mt-6 text-sm text-muted">
            {signingUp ? 'Already have an account? ' : 'New here? '}
            <Link
              to={signingUp ? '/login' : '/signup'}
              className="font-semibold text-accent underline underline-offset-4"
            >
              {signingUp ? 'Log in' : 'Create an account'}
            </Link>
          </p>
        </>
      )}
    </main>
  )
}
