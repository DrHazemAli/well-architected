---
schema: "1.0"
name: internationalization
version: "1.0.0"
description: "Internationalization and localization development: i18n/l10n architecture design, translation management, best practices for multilingual applications"
domain: software-engineering
triggers:
  keywords:
    primary: [i18n, l10n, internationalization, localization, internationalization, localization, multilingual]
    secondary: [translation, translation, locale, language, intl, formatjs, react-intl]
  context_boost: [multilingual, global, region, currency, date format]
  context_penalty: [backend, database, devops]
  priority: medium
---

# Internationalization & Localization

> Take your application to the whole world

## Core Concepts

```
┌─────────────────────────────────────────────────────────────────┐
│  i18n vs l10n                                                    │
│                                                                 │
│  Internationalization (Internationalization - i18n)             │
│  ├─ Design an architecture that supports multiple languages     │
│  ├─ Extract translatable strings                                │
│  ├─ Handle date, number, and currency formats                   │
│  └─ One-time engineering work                                   │
│                                                                 │
│  Localization (Localization - l10n)                             │
│  ├─ Translation for a specific language/region                  │
│  ├─ Cultural adaptation (images, colors, symbols)               │
│  ├─ Regulatory compliance (privacy, content)                    │
│  └─ Ongoing work                                                │
│                                                                 │
│  i18n = makes the app "able" to support multiple languages      │
│  l10n = makes the app "actually" support a given language       │
└─────────────────────────────────────────────────────────────────┘
```

## When to Use

- Multilingual architecture design for new projects
- Adding multilingual support to existing projects
- Optimizing the translation workflow
- RTL (right-to-left) language support
- Date/number/currency formatting

## i18n Architecture Design

### Translation File Structure

```
Recommended structure: organized by language
locales/
├── en/
│   ├── common.json      # Shared vocabulary
│   ├── home.json        # Home page
│   └── settings.json    # Settings page
├── zh-TW/
│   ├── common.json
│   ├── home.json
│   └── settings.json
└── ja/
    ├── common.json
    ├── home.json
    └── settings.json

Alternative structure: organized by feature
locales/
├── common/
│   ├── en.json
│   ├── zh-TW.json
│   └── ja.json
└── settings/
    ├── en.json
    ├── zh-TW.json
    └── ja.json
```

### Translation Key Naming Conventions

```markdown
## Naming Principles

1. **Hierarchical naming**
   ✅ `settings.notifications.email.title`
   ❌ `settingsNotificationsEmailTitle`

2. **Semantics over position**
   ✅ `action.save`, `action.cancel`
   ❌ `button1`, `button2`

3. **Avoid abbreviations**
   ✅ `error.network.timeout`
   ❌ `err.net.to`

4. **Use lowercase English**
   ✅ `user.profile.avatar`
   ❌ `User.Profile.Avatar`

## Common Prefixes

| Prefix | Purpose | Example |
|------|------|------|
| `action.` | Action buttons | `action.submit`, `action.delete` |
| `label.` | Form labels | `label.email`, `label.password` |
| `error.` | Error messages | `error.required`, `error.invalid` |
| `message.` | General messages | `message.success`, `message.loading` |
| `title.` | Page titles | `title.home`, `title.settings` |
| `hint.` | Hint text | `hint.password_format` |
```

## Implementation in Popular Frameworks

### React (react-i18next)

```typescript
// i18n.ts - configuration
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    fallbackLng: 'en',
    supportedLngs: ['en', 'zh-TW', 'ja'],
    ns: ['common', 'home', 'settings'],
    defaultNS: 'common',
    interpolation: {
      escapeValue: false,
    },
    detection: {
      order: ['querystring', 'cookie', 'localStorage', 'navigator'],
      caches: ['localStorage', 'cookie'],
    },
  });

// Usage
import { useTranslation } from 'react-i18next';

function MyComponent() {
  const { t, i18n } = useTranslation();

  return (
    <div>
      <h1>{t('title.welcome')}</h1>
      <p>{t('message.greeting', { name: 'John' })}</p>
      <button onClick={() => i18n.changeLanguage('zh-TW')}>
        中文
      </button>
    </div>
  );
}
```

### Vue (vue-i18n)

```typescript
// i18n.ts
import { createI18n } from 'vue-i18n';

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  messages: {
    en: { /* ... */ },
    'zh-TW': { /* ... */ },
  },
});

// Usage
<template>
  <h1>{{ $t('title.welcome') }}</h1>
  <p>{{ $t('message.greeting', { name: 'John' }) }}</p>
</template>

<script setup>
import { useI18n } from 'vue-i18n';
const { t, locale } = useI18n();
</script>
```

### Next.js (next-intl)

```typescript
// middleware.ts
import createMiddleware from 'next-intl/middleware';

export default createMiddleware({
  locales: ['en', 'zh-TW', 'ja'],
  defaultLocale: 'en',
  localePrefix: 'as-needed',
});

// app/[locale]/layout.tsx
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';

export default async function LocaleLayout({
  children,
  params: { locale }
}) {
  const messages = await getMessages();

  return (
    <NextIntlClientProvider messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}

// Usage
import { useTranslations } from 'next-intl';

function Page() {
  const t = useTranslations('home');
  return <h1>{t('title')}</h1>;
}
```

## Handling Complex Translations

### Plural Forms (Pluralization)

```json
// en.json
{
  "items": {
    "zero": "No items",
    "one": "{{count}} item",
    "other": "{{count}} items"
  }
}

// zh-TW.json (Chinese has no plural inflection)
{
  "items": "{{count}} 個項目"
}

// Usage
t('items', { count: 5 }) // "5 items" / "5 個項目"
```

### Interpolation and Formatting

```json
{
  "greeting": "Hello, {{name}}!",
  "date": "Today is {{date, datetime}}",
  "price": "Price: {{amount, currency}}",
  "percent": "{{value, percent}} complete"
}
```

```typescript
// Use the Intl API
t('date', { date: new Date() });
t('price', { amount: 99.99 });
t('percent', { value: 0.85 });
```

### Nesting and References

```json
{
  "common": {
    "app_name": "MyApp"
  },
  "welcome": "Welcome to $t(common.app_name)!",
  "footer": "© 2024 $t(common.app_name). All rights reserved."
}
```

## Date and Time Handling

```typescript
// Use Intl.DateTimeFormat
const formatDate = (date: Date, locale: string) => {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(date);
};

formatDate(new Date(), 'en-US');    // "January 7, 2024"
formatDate(new Date(), 'zh-TW');    // "2024年1月7日"
formatDate(new Date(), 'ja-JP');    // "2024年1月7日"

// Relative time
const formatRelative = (date: Date, locale: string) => {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const diff = Math.round((date.getTime() - Date.now()) / 86400000);
  return rtf.format(diff, 'day');
};

formatRelative(yesterday, 'en');    // "yesterday"
formatRelative(yesterday, 'zh-TW'); // "昨天"
```

## Numbers and Currency

```typescript
// Number formatting
const formatNumber = (num: number, locale: string) => {
  return new Intl.NumberFormat(locale).format(num);
};

formatNumber(1234567.89, 'en-US');  // "1,234,567.89"
formatNumber(1234567.89, 'de-DE');  // "1.234.567,89"
formatNumber(1234567.89, 'zh-TW');  // "1,234,567.89"

// Currency formatting
const formatCurrency = (amount: number, currency: string, locale: string) => {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
  }).format(amount);
};

formatCurrency(99.99, 'USD', 'en-US');  // "$99.99"
formatCurrency(99.99, 'TWD', 'zh-TW');  // "NT$99.99"
formatCurrency(99.99, 'JPY', 'ja-JP');  // "￥100"
```

## RTL Language Support

```
┌─────────────────────────────────────────────────────────────────┐
│  RTL (Right-to-Left) Support                                     │
│                                                                 │
│  RTL languages: Arabic, Hebrew, Persian, Urdu                  │
│                                                                 │
│  HTML settings                                                  │
│  <html lang="ar" dir="rtl">                                     │
│                                                                 │
│  CSS logical properties                                         │
│  ┌─────────────────────────────────────────────────────────┐   │
│  │  LTR property    →  Logical property                    │   │
│  │  margin-left     →  margin-inline-start                 │   │
│  │  margin-right    →  margin-inline-end                   │   │
│  │  padding-left    →  padding-inline-start                │   │
│  │  text-align:left →  text-align: start                   │   │
│  │  float: left     →  float: inline-start                 │   │
│  └─────────────────────────────────────────────────────────┘   │
│                                                                 │
│  Automatic flipping                                             │
│  • Icon direction (arrows, navigation)                          │
│  • Form field order                                             │
│  • Scroll direction                                             │
└─────────────────────────────────────────────────────────────────┘
```

### RTL CSS Example

```css
/* Use CSS logical properties */
.card {
  margin-inline-start: 1rem;
  padding-inline-end: 2rem;
  border-inline-start: 3px solid blue;
}

/* Adjustments for RTL */
[dir="rtl"] .icon-arrow {
  transform: scaleX(-1);
}

/* Use the :dir() pseudo-class */
.nav:dir(rtl) {
  flex-direction: row-reverse;
}
```

## Translation Workflow

```
┌─────────────────────────────────────────────────────────────────┐
│  Translation Workflow                                            │
│                                                                 │
│  Developer                      Translator                      │
│     │                              │                            │
│     │  1. Add key + default text  │                            │
│     ├─────────────────────────────→│                            │
│     │                              │                            │
│     │  2. Sync to l10n platform   │                            │
│     ├─────────────────────────────→│                            │
│     │                              │                            │
│     │  3. Translate + review      │                            │
│     │←─────────────────────────────┤                            │
│     │                              │                            │
│     │  4. Pull translation files  │                            │
│     ├─────────────────────────────→│                            │
│     │                              │                            │
│     │  5. Test + release          │                            │
│     ▼                              │                            │
│                                                                 │
│  Recommended tools:                                             │
│  • Lokalise, Crowdin, Phrase                                   │
│  • Weblate (open source)                                       │
│  • POEditor                                                     │
└─────────────────────────────────────────────────────────────────┘
```

## Translation Quality Assurance

```markdown
## Translation Checklist

### Technical Checks
- [ ] Every key has a translation
- [ ] Interpolation variables are correct
- [ ] Plural forms are complete
- [ ] Special characters are escaped correctly
- [ ] HTML tags are intact

### Content Checks
- [ ] Translation is accurate
- [ ] Tone is consistent
- [ ] Proper nouns are consistent
- [ ] Length is appropriate (UI does not overflow)
- [ ] Culturally appropriate

### Automated Testing
```typescript
// Check for missing translations
function checkMissingTranslations(
  defaultLocale: object,
  targetLocale: object,
  path: string = ''
) {
  const missing: string[] = [];

  for (const key in defaultLocale) {
    const currentPath = path ? `${path}.${key}` : key;

    if (!(key in targetLocale)) {
      missing.push(currentPath);
    } else if (typeof defaultLocale[key] === 'object') {
      missing.push(...checkMissingTranslations(
        defaultLocale[key],
        targetLocale[key],
        currentPath
      ));
    }
  }

  return missing;
}
```

## Common Problems and Solutions

| Problem | Solution |
|------|----------|
| Text too long after translation | Reserve space, use abbreviations, adjust the UI |
| Inconsistent proper nouns | Create a glossary (Glossary) |
| Missing translations | Automatic CI checks |
| Unclear context | Provide translators with screenshots and explanations |
| Hardcoded strings | ESLint rule checks |
| Translating dynamic content | Use interpolation; avoid string concatenation |

## Performance Optimization

```markdown
## Translation Loading Strategies

### 1. Load on Demand
Load only the current language; load others when switching
```typescript
const loadLocale = async (locale: string) => {
  const messages = await import(`./locales/${locale}.json`);
  i18n.addResourceBundle(locale, 'translation', messages);
};
```

### 2. Namespace Splitting
Split translation files by page/feature
```typescript
// Load only the translations the home page needs
await i18n.loadNamespaces(['common', 'home']);
```

### 3. Preload Common Languages
```typescript
// Preload languages likely to be used
const preloadLocales = ['en', 'zh-TW'];
preloadLocales.forEach(locale => {
  i18n.loadLanguages(locale);
});
```

### 4. Caching Strategy
Use a Service Worker to cache translation files
```

## Recommended Tools

### Translation Management Platforms
- **Lokalise** - Developer-friendly, supports many formats
- **Crowdin** - Community translation, free for open source projects
- **Phrase** - Enterprise-grade, powerful workflows

### Development Tools
- **i18n Ally** - VS Code extension, live preview
- **eslint-plugin-i18n** - Checks for hardcoded strings
- **FormatJS** - Powerful formatting toolkit

### Testing Tools
- **pseudolocalization** - Pseudo-localization testing
- **i18next-parser** - Automatically extracts keys

## Best Practices Summary

```markdown
## DO ✅

1. Consider i18n from the start of the project
2. Use semantic key names
3. Avoid string concatenation; use interpolation
4. Provide context for translators
5. Automate translation checks
6. Test all supported languages

## DON'T ❌

1. Hardcode any user-visible text
2. Assume all languages have the same length
3. Use default text in keys
4. Ignore plural and gender variations
5. Manage translation sync manually
6. Ignore the needs of RTL languages
```
