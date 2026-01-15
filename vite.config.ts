import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [
    react({
      jsxRuntime: 'automatic',
    }),
  ],
  base: './',
  define: {
    // Polyfill for Node.js 'process' object in browser
    // Simple values only - functions are handled by HTML polyfill
    'process.env': '{}',
    'process.platform': JSON.stringify('browser'),
    'process.version': JSON.stringify(''),
    'process.browser': JSON.stringify(true),
    'process.argv': '[]',
    'process.pid': JSON.stringify('1'),
    'global': 'globalThis',
  },
  build: {
    lib: {
      entry: {
        'transaction-widget': resolve(__dirname, 'src/widgets/transaction-widget.tsx'),
        'balance-widget': resolve(__dirname, 'src/widgets/balance-widget.tsx'),
        'market-movers-widget': resolve(__dirname, 'src/widgets/market-movers-widget.tsx'),
        'portfolio-widget': resolve(__dirname, 'src/widgets/portfolio-widget.tsx'),
        'chat-widget': resolve(__dirname, 'src/widgets/chat-widget.tsx'),
        'auth-widget': resolve(__dirname, 'src/widgets/auth-widget.tsx'),
        'transak-widget': resolve(__dirname, 'src/widgets/transak-widget.tsx'),
      },
      formats: ['es'],
      fileName: (format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      output: {
        // Deterministic entry file names (no hashing)
        entryFileNames: '[name].js',
        // Chunks can be hashed
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        // Put all vendor code into a single shared chunk
        manualChunks: (id) => {
          if (id.includes('node_modules')) {
            // All node_modules go into vendor chunk
            return 'vendor';
          }
        },
      },
      // Bundle all dependencies
      external: (id) => false,
    },
    // Disable manifest to avoid extra files
    manifest: false,
    outDir: 'assets',
    emptyOutDir: true,
    commonjsOptions: {
      include: [/node_modules/],
      transformMixedEsModules: true,
    },
    chunkSizeWarningLimit: 2000,
  },
  resolve: {
    // Ensure proper resolution of dependencies
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 5173,
    cors: true,
  },
});

