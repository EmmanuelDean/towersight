import { defineConfig } from 'vite';
// "npm run dev" (hot reload) proxies API calls to the backend started with "npm run server".
export default defineConfig({ base: './', server: { proxy: { '/api': 'http://localhost:3000' } } });
