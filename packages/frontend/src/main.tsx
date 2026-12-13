import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ClerkProvider } from '@clerk/react'
import './index.css'
import App from './App.tsx'

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {publishableKey ? (
      <ClerkProvider publishableKey={publishableKey}>
        <App />
      </ClerkProvider>
    ) : (
      <p className="p-6">
        Missing VITE_CLERK_PUBLISHABLE_KEY. Copy packages/frontend/.env.example to
        packages/frontend/.env.local and fill it in.
      </p>
    )}
  </StrictMode>,
)
