import next from '@next/eslint-plugin-next';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/**
 * Web kod denetimi (denetim 24.12.2026, web-kod-23). `pnpm lint` ile çalışır; CI'da hata (error) varsa durur.
 * Proje kuralları (CLAUDE.md) burada kural olarak durur:
 * - Yön bağımsız CSS: ml-/mr-/pl-/pr-/left-/right- yerine ms-/me-/ps-/pe-/start-/end-.
 * - Gömülü metin yok: ekranda görünen her yazı çeviri dosyasından gelir.
 * - Yeni sekme: ana ekran uygulamasında geri dönüşü olmayan sayfa açar; bilerek kullanılan yerde satır açıklamasıyla kapatılır.
 */
/** Proje kuralı: bağlantı yeni sekme açmasın (ana ekran uygulamasında geri dönülemeyen sayfa açar; bkz. web-kod-13). */
const artlift = {
  rules: {
    'no-new-tab': {
      meta: { type: 'suggestion', schema: [], messages: { newTab: 'Yeni sekme açan bağlantı: ana ekran uygulamasında geri dönülemez. Site içi sayfa/PDF için görüntüleyiciyi kullanın.' } },
      create(context) {
        return {
          JSXAttribute(node) {
            if (node.name.name === 'target' && node.value?.type === 'Literal' && node.value.value === '_blank') context.report({ node, messageId: 'newTab' });
          },
        };
      },
    },
  },
};

const PHYSICAL = '/(^|[\\s:!])-?(ml|mr|pl|pr|left|right|rounded-[lr]|rounded-[tb][lr]|border-[lr]|scroll-m[lr]|scroll-p[lr])-|(^|[\\s:])(text-left|text-right|float-left|float-right)(\\s|$)/';

export default tseslint.config(
  { ignores: ['.next/**', 'node_modules/**', 'next-env.d.ts', 'public/**', 'test-results/**', 'playwright-report/**'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks, '@next/next': next, 'jsx-a11y': jsxA11y, artlift },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      '@next/next/no-img-element': 'warn',
      '@next/next/no-html-link-for-pages': 'off',
      'jsx-a11y/media-has-caption': 'warn',
      'jsx-a11y/alt-text': 'error',
      'jsx-a11y/aria-props': 'error',
      'jsx-a11y/aria-role': 'error',
      'jsx-a11y/role-has-required-aria-props': 'error',
      // Uyarı: harita/yol tarifi gibi dış bağlantılar bilerek yeni sekmede açılır; yeni eklenen her biri gözden geçirilsin.
      'artlift/no-new-tab': 'warn',
      'no-restricted-syntax': [
        'error',
        {
          selector: `JSXAttribute[name.name='className'] Literal[value=${PHYSICAL}]`,
          message: 'Yön bağımsız sınıf kullanın: ms-/me-/ps-/pe-/start-/end-/text-start/text-end.',
        },
        {
          selector: `JSXAttribute[name.name='className'] TemplateElement[value.raw=${PHYSICAL}]`,
          message: 'Yön bağımsız sınıf kullanın: ms-/me-/ps-/pe-/start-/end-/text-start/text-end.',
        },
        {
          // Klavye tuşu adları (<kbd>), dosya uzantısı ve IBAN çevrilmez.
          selector: "JSXElement:not([openingElement.name.name='kbd']) > JSXText[value=/[A-Za-zÇĞİÖŞÜçğıöşü]{3,}/]:not([value=/^\\s*(\\.xlsx · \\.csv|IBAN)\\s*$/])",
          message: 'Ekranda görünen metin çeviri dosyasından gelmeli (packages/i18n/messages).',
        },
      ],
    },
  },
  {
    // Mevcut kodda yaygın, davranışı etkilemeyen kalıplar: uyarı olarak görünür, CI'ı durdurmaz.
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
    },
  },
);
