// ESLint flat config (eslint >= 9), matching maths-suite's rule set.
// Goal: catch real bugs (unused vars, undefined refs, broken control flow)
// without fighting style. The rule set is deliberately small.
import globals from 'globals';

const rules = {
    'no-undef':                    'error',
    'no-unused-vars': ['warn', {
        args: 'none', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_',
    }],
    'no-redeclare':                'error',
    'no-unreachable':              'error',
    'no-const-assign':             'error',
    'no-dupe-keys':                'error',
    'no-dupe-args':                'error',
    'no-dupe-else-if':             'error',
    'no-self-assign':              'error',
    'no-empty':         ['error', { allowEmptyCatch: true }],
    'no-cond-assign':              'error',
    'no-constant-condition': ['error', { checkLoops: false }],
    'use-isnan':                   'error',
    'valid-typeof':                'error',
    'no-invalid-regexp':           'error',
    'no-irregular-whitespace': ['error', { skipStrings: true, skipTemplates: true }],
    'no-misleading-character-class': 'error',
    'no-control-regex':            'off',
    'no-prototype-builtins':       'off',
};

export default [
    { ignores: ['bundle.js', 'dist/**', 'node_modules/**', 'server/node_modules/**', 'stripe-worker/node_modules/**', 'tests/__out__/**'] },
    // The app: browser ES modules bundled by esbuild.
    {
        files: ['**/*.js', '**/*.mjs'],
        languageOptions: {
            ecmaVersion: 'latest',
            sourceType:  'module',
            globals: {
                ...globals.browser,
                jspdf: 'readonly',   // jsPDF UMD global from the CDN
            },
        },
        rules,
    },
    // Payment server: CommonJS on Node.
    {
        files: ['server/**/*.js'],
        languageOptions: {
            sourceType: 'commonjs',
            globals: { ...globals.node },
        },
    },
    // Stripe Worker runs in the Cloudflare Workers runtime, not the browser.
    {
        files: ['stripe-worker/**/*.js'],
        languageOptions: {
            globals: { ...globals.worker },
        },
    },
    // Test harness and build tools run on Node.
    {
        files: ['tests/**/*.mjs', 'tools/**/*.mjs', 'eslint.config.mjs'],
        languageOptions: {
            globals: { ...globals.node },
        },
    },
];
