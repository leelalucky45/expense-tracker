import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Variables with these prefixes are public. Never shorten this to 'SUPABASE_', which would
  // let secret keys into the browser bundle.
  envPrefix: ['VITE_', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'],
  test: {
    environment: 'jsdom',
    setupFiles: './src/test-setup.ts',
    env: {
      VITE_API_URL: 'http://api.test',
      SUPABASE_URL: 'http://supabase.test',
      SUPABASE_PUBLISHABLE_KEY: 'test-key',
    },
  },
})
