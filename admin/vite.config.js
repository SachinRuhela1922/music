import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The admin app is served under /admin.
export default defineConfig({
  base: '/admin/',
  plugins: [react(), tailwindcss()],
  // On Vercel the site root serves dist/, so the app is built into dist/admin to match base /admin/.
  build: { outDir: process.env.VERCEL ? 'dist/admin' : 'dist' },
  server: {
    port: Number(process.env.ADMIN_PORT) || 5174,
    strictPort: true,
    // In development the API is proxied, so the admin refresh cookie is same-site.
    proxy: { '/api': { target: process.env.API_PROXY_TARGET || 'http://localhost:4000', changeOrigin: false } },
  },
});
