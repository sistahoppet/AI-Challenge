// Lint each module in isolation so dependencies must be imported where they are used.
const fs = require('node:fs');
const { Linter } = require('eslint');

const browserNames =
  'document getComputedStyle localStorage sessionStorage setTimeout clearTimeout FileReader AbortController fetch URLSearchParams location maplibregl performance requestAnimationFrame cancelAnimationFrame console navigator matchMedia window Blob URL Image innerWidth innerHeight addEventListener NodeFilter MutationObserver Event';
const options = {
  files: ['js/**/*.js'],
  languageOptions: {
    sourceType: 'module',
    ecmaVersion: 2023,
    globals: Object.fromEntries(browserNames.split(' ').map((name) => [name, 'readonly']))
  },
  rules: {
    'no-undef': 'error',
    'no-redeclare': 'error',
    'no-var': 'error',
    'prefer-const': 'error',
    eqeqeq: ['error', 'always', { null: 'ignore' }],
    'no-dupe-keys': 'error',
    'no-unreachable': 'error',
    'no-const-assign': 'error',
    'no-import-assign': 'error',
    'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }],
    'no-func-assign': 'error',
    'valid-typeof': 'error'
  }
};
const modules = fs
  .readdirSync('js', { recursive: true })
  .filter((file) => file.endsWith('.js'))
  .sort();
const linter = new Linter();
const foundational =
  /^(js\/(?:config|shared)\/|js\/simulation\/(?:drill-timeline|exposure|flood-timing|forecast-model|routing|shelter-candidates|weather-alerts)\.js$)/;
const layerRules = {
  ...options.rules,
  'no-restricted-imports': [
    'error',
    {
      patterns: [
        {
          group: ['../app/**', '../ui/**', '../map/**', '../reports/**', '../services/**'],
          message:
            'Keep configuration, utilities and model calculations independent of browser presentation.'
        }
      ]
    }
  ]
};
let total = 0;
for (const file of modules) {
  const filename = 'js/' + file.replaceAll('\\', '/');
  const rules = foundational.test(filename) ? layerRules : options.rules;
  const messages = linter.verify(
    fs.readFileSync(filename, 'utf8'),
    { ...options, rules },
    { filename }
  );
  total += messages.length;
  for (const message of messages)
    console.error(`${filename}:${message.line}:${message.column} ${message.message}`);
}
console.log(`${modules.length} browser modules checked, ${total} lint findings`);
process.exitCode = Number(total > 0);
