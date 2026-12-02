import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    minify: 'esbuild',
    cssMinify: true,
    assetsInlineLimit: 4096,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('src/games/')) {
            const match = id.match(/src\/games\/([^/]+)\//);
            if (match) return `game-${match[1]}`;
          }
          if (id.includes('src/core/codex-data') || id.includes('src/ui/codex-modal')) {
            return 'codex';
          }
          return undefined;
        },
      },
    },
  },
});
