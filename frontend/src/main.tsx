import { StrictMode, Suspense, lazy } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
// Explicit extension: a legacy src/i18n.js stub would otherwise win module resolution
// and i18next would never be initialized.
import './i18n.ts'
import './lib/posthog'
import App from './App'

// Public seedless-wallet prototype for reviewers (/passkey), loaded on demand so it
// stays out of the main dashboard bundle.
const PasskeyLab = lazy(() => import('./components/PasskeyLab'))
// Public record of alerts, holds and payouts (/transparency). Needs no wallet.
const TransparencyPage = lazy(() => import('./components/TransparencyPage'))
// Co-op console (/console): farmers waiting to be verified.
const VerificationQueue = lazy(() => import('./components/VerificationQueue'))
const path = window.location.pathname.replace(/\/+$/, '')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {path === '/transparency' ? (
      <Suspense fallback={null}>
        <TransparencyPage />
      </Suspense>
    ) : path === '/console' ? (
      <Suspense fallback={null}>
        <VerificationQueue />
      </Suspense>
    ) : path === '/passkey' ? (
      <Suspense fallback={null}>
        <PasskeyLab />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
)
