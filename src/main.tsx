// Practice mode (SDK 0.274.0+): must run before anything reads storage.
import '@unisim/sdk/practice-boot'
import React from 'react'
import ReactDOM from 'react-dom/client'
import { UniversalProvider, installBoxStyles, installButtonStyles, installTabStyles, type ProductCode } from '@unisim/sdk'
import App from './App'
import './index.css'

// Universal USB Detector has no accounts of its own — everything runs locally.
// We mount UniversalProvider for the shared UniversalAppsNavBar (suite switcher,
// changelog, preferences). The suite user count it once showed was retired in
// SDK 0.187.0.
//
// This bundle only ever ships as the Electron desktop app (see vite.config.ts),
// so the SDK's anonymous daily open count is OFF (`openCount: false`, as well
// as `noAccounts`): the app never reports itself. What it still asks a server
// for is the changelog — which carries nothing about this computer or the
// devices this app lists. The anon key is a publishable
// key that ships in every suite web bundle; RLS is the boundary. `noAccounts`
// hides the profile icon's account rows. Since SDK 0.211.0 it no longer hides
// sign-in entirely: Tune this app offers a discreet Sign in to the suite's
// Universal ID, and a session signed in that way is read and followed (Global
// Tuning comes with it). Nothing in the app needs one. See PRIVACY.md.
const universalConfig = {
  supabaseUrl: import.meta.env.VITE_SUPABASE_URL || 'https://rygfxgalojojppxmhddo.supabase.co',
  supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InJ5Z2Z4Z2Fsb2pvanBweG1oZGRvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzg3NTY4MjUsImV4cCI6MjA5NDMzMjgyNX0.hLy_vt9vY_rdPKF3nL32yAuMCD604E3CH5VM7D7CaNE',
  product: 'usb' as ProductCode,
  // No account of its own, so the navbar drops its account rows (Tune this
  // app still offers a discreet Sign in, SDK 0.211.0). See ARCHITECTURE.md.
  noAccounts: true,
  // The desktop app is not counted. See above.
  openCount: false,
}

// The suite's key buttons and tray tabs, used as class strings (App, CableTester).
installButtonStyles()
installTabStyles()
// The suite's box marks (BRANDING.md → Boxes), used as class strings
// (u-box u-box--key / --frame): the sheet goes in once.
installBoxStyles()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <UniversalProvider config={universalConfig}>
      <App />
    </UniversalProvider>
  </React.StrictMode>
)
