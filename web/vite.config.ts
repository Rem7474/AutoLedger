import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'

// Stamps dist/sw.js with a hash of dist/index.html + app version so every new
// frontend deployment changes sw.js byte-for-byte and triggers browser SW updates,
// and lists the build files it keeps for offline use.
function stampServiceWorker(): Plugin {
  return {
    name: 'stamp-service-worker',
    closeBundle() {
      const distDir = path.resolve(__dirname, 'dist')
      const swPath = path.join(distDir, 'sw.js')
      const indexPath = path.join(distDir, 'index.html')
      if (!fs.existsSync(swPath) || !fs.existsSync(indexPath)) return
      const indexContent = fs.readFileSync(indexPath, 'utf-8')
      const version = process.env.VITE_APP_VERSION || 'build'
      const hash = crypto.createHash('sha256').update(version).update('\n').update(indexContent).digest('hex').slice(0, 12)
      const sw = fs.readFileSync(swPath, 'utf-8')
      const assets = fs.readdirSync(path.join(distDir, 'assets')).sort().map((name) => `/assets/${name}`).join(' ')
      fs.writeFileSync(swPath, sw.replace(/__AUTOLEDGER_BUILD_ID__/g, `${version}-${hash}`).replace('__AUTOLEDGER_ASSETS__', assets), 'utf-8')
    },
  }
}

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    stampServiceWorker(),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
