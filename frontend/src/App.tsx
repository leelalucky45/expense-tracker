import { Navigate, Route, Routes } from 'react-router'
import { Spinner } from './components/Feedback'
import { useSession } from './lib/auth'
import { AuthPage } from './pages/AuthPage'
import { Dashboard } from './pages/Dashboard'

export function App() {
  const session = useSession()

  if (session === undefined) {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner label="Loading" />
      </main>
    )
  }
  if (session === null) {
    return (
      <Routes>
        <Route path="/login" element={<AuthPage key="login" mode="login" />} />
        <Route path="/signup" element={<AuthPage key="signup" mode="signup" />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }
  return (
    <Routes>
      <Route
        path="/"
        element={
          <Dashboard
            key={session.user.id}
            userId={session.user.id}
            email={session.user.email ?? ''}
          />
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
