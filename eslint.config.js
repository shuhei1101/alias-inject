import eslintComments from '@eslint-community/eslint-plugin-eslint-comments/configs'
import { defineConfig } from 'eslint/config'
import sonarjs from 'eslint-plugin-sonarjs'
import tseslint from 'typescript-eslint'

const restrictedSyntax = [
  { selector: 'ExportDefaultDeclaration', message: 'export default を使用せず、名前つきの export にする' },
  { selector: 'TSEnumDeclaration', message: 'enum を使用せず、文字列のリテラルの union にする' },
]

export default defineConfig([
  { ignores: ['hooks/vendor/**', 'eslint.config.js', 'scripts/**', 'node_modules/**', '.claude/**', '.claude-plugin/**'] },
  {
    files: ['hooks/**/*.{ts,tsx}', 'tests/**/*.{ts,tsx}'],
    extends: [tseslint.configs.strictTypeChecked, eslintComments.recommended],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { sonarjs },
    rules: {
      'func-style': ['error', 'expression'],
      'no-console': 'error',
      'no-restricted-syntax': ['error', ...restrictedSyntax],
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/consistent-type-imports': 'error',
      'sonarjs/cognitive-complexity': ['error', 15],
      '@eslint-community/eslint-comments/require-description': [
        'error',
        { ignore: ['eslint-enable', 'eslint-env', 'exported', 'global', 'globals'] },
      ],
    },
  },
  {
    // hooks モジュールの読み込みは、ファイルをまたいで $ を受ける関数を function 宣言に限る
    files: ['hooks/**/*.{ts,tsx}'],
    rules: {
      'func-style': 'off',
      'no-restricted-syntax': [
        'error',
        ...restrictedSyntax,
        {
          selector: "FunctionDeclaration:not([params.0.name='$'])",
          message: 'function 宣言を使用せず、const とアロー関数にする（$ を最初の引数に受ける関数は除く）',
        },
        {
          selector: "VariableDeclarator > :matches(ArrowFunctionExpression, FunctionExpression)[params.0.name='$']",
          message: '$ を最初の引数に受ける関数は function 宣言にする',
        },
      ],
    },
  },
])
