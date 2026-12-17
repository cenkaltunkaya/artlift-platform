import { defineConfig } from 'vitest/config';

// Mobil birim testleri: saf mantık (kuyruk, oturum, konum, sürüm). Yerel modüller testte sahte bağımlılıkla verilir.
export default defineConfig({
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
