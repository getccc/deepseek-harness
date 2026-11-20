import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  base: '/chatbox/', plugins: [react()], resolve: { dedupe: ['react', 'react-dom'] },
  build: { target: 'es2022', sourcemap: true },
})
