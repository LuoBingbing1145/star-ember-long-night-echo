import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 输出：dist/index.html 单文件（脚本、样式全部内联），可直接以 file:// 双击运行。
export default defineConfig({
  base: './',
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
  build: {
    target: 'es2022',
    cssCodeSplit: false,
    assetsInlineLimit: 100000000,
    chunkSizeWarningLimit: 4000,
    reportCompressedSize: false,
    sourcemap: false,
  },
});
