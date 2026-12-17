import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // App máy tính tải file từ ổ đĩa nên file lớn không thành vấn đề
    chunkSizeWarningLimit: 2000,
  },
});
