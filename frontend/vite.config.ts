import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Only variables starting with these names reach the browser, and they are public. Never
  // shorten them to 'SUPABASE_', which would let secret keys into the bundle.
  envPrefix: ['API_URL', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'],
  test: {
    environment: 'jsdom',
    setupFiles: './src/test-setup.ts',
    env: {
      API_URL: 'http://api.test',
      SUPABASE_URL: 'http://supabase.test',
      SUPABASE_PUBLISHABLE_KEY: 'test-key',
    },
  },
})
