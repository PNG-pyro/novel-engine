import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  css: {
    postcss: {
      plugins: [
        tailwindcss(),
        {
          // Scale both fixed-pixel labels and Tailwind text utilities without
          // changing rem-based spacing. Relative em sizes already inherit it.
          postcssPlugin: 'novel-engine-text-size',
          OnceExit(root) {
            root.walkDecls('font-size', decl => {
              if (/^(?:[\d.]+(?:px|rem)|var\(--text-[\w-]+\))$/.test(decl.value)) {
                decl.value = `calc(${decl.value} * var(--ne-text-scale, 1))`;
              }
            });
          },
        },
      ],
    },
  },
  resolve: {
    alias: {
      '@domain': path.resolve(import.meta.dirname, 'src/domain'),
      '@infra': path.resolve(import.meta.dirname, 'src/infrastructure'),
      '@app': path.resolve(import.meta.dirname, 'src/application'),
    },
  },
});
