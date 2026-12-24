import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Web birim testleri (denetim test-26): arayüzdeki saf hesap ve biçimlendirme işlevleri. Ekran davranışı e2e'de sınanır.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Kapsam ölçümü yalnız rapordur (sınır yok): `pnpm --filter @artlift/web test:coverage`.
    coverage: { provider: 'v8', reporter: ['text-summary'], include: ['src/lib/**/*.ts'] },
  },
});
