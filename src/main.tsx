import { StrictMode, createElement } from 'react'
import { createRoot } from 'react-dom/client'
// Geist is registered for the share cards only; the page keeps its own font.
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './index.css'
import App from './App.tsx'
import { DisclaimerPage } from './components/DisclaimerPage.tsx'

const page = window.location.pathname.startsWith('/disclaimer') ? DisclaimerPage : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {createElement(page)}
  </StrictMode>,
)
