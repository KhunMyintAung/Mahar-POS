# Project Structure

Mahar POS က Next.js web application ကို အဓိကထားပြီး Windows Electron client၊ Android TWA၊ public sites နဲ့ shop integration assets တွေကို သက်ဆိုင်ရာ folder အောက် ခွဲထားပါတယ်။ Next.js special files နဲ့ module paths မပြောင်းဘဲ platform helpers/documents ကိုသာ ပြန်စီထားပါတယ်။

```text
mahar-mini-pos/
  src/
    app/                 Next.js pages, layouts, metadata and REST routes
    components/          Shared UI, AppShell, language, print and PWA controls
    lib/                 Auth, dates, money, tenant, plan and utility modules
    services/            POS, stock, wallets, repairs and accounting logic
    device/              Offline/device-shop worker and database adapters
    generated/           Generated Prisma clients (not committed)
  prisma/                Schema, migrations and local-development seed
  public/                Logos, icons, service worker and public assets
    device/              Generated worker/WASM assets (not committed)
  electron/              Windows runtime, preload, assets and builder.cjs
  android/               Android TWA source and current Play Store guide
  scripts/
    desktop/             Windows dev, icon, smoke and package-verification helpers
    deployment/          Verified Linux bundle installer and DB backup helper
    deploy-test.sh       Legacy build-on-VPS entry point
    build-device.mjs     Offline worker build
    prepare-standalone.mjs  Public/static asset assembly for standalone server
    ...                  Existing migration/maintenance utilities
  tests/                 Regression tests
  docs/                  Developer/platform documentation
  sites/                 Public/marketing site source
  apps-script/           Google Apps Script integration source
  marketing/             Marketing assets
  docker/                Docker/Nginx development/deployment examples
  .github/workflows/     GitHub verification and Linux artifact builds
  build/windows/         Generated desktop EXE (not committed)
  .next/                 Generated Next.js output (not committed)
```

## Boundaries

`src/services` က business logic ဖြစ်ပြီး UI styling ပြောင်းရာမှာ မသိမသာ အစားမထိုးပါ။ Date/money logic က shop timezone နဲ့ main currency ကို လိုက်ရပါမယ်။ Offline engine က server routes/services ရဲ့ device-compatible bundle ဖြစ်လို့ web build မတိုင်မီ `build-device.mjs` ကို run ရပါမယ်။

`electron/` က online client ဖြစ်ပြီး web server credentials ကို package ထဲ မထည့်ပါ။ `public/` နဲ့ `.next/static` ကို standalone folder ထဲ သီးခြားကူးရပါတယ်။ Build outputs ကို Linux နဲ့ Windows အကြား တိုက်ရိုက်အစားမထိုးပါ။

## Normal commands

| အလုပ် | Command |
|---|---|
| Web development | `npm run dev` |
| Full web/device production build | `npm run build` |
| Regression tests | `npm test` |
| Lint | `npm run lint` |
| Windows portable EXE | `npm run electron:build` |
| Windows installer | `npm run electron:installer` |
| Desktop smoke tests | `npm run electron:smoke` |
| Desktop package verification | `npm run electron:verify` |

`.env*`၊ private keys၊ keystores၊ `node_modules/`၊ `.next/`၊ `build/` နဲ့ `.desktop-check/` ကို GitHub မတင်ပါ။ မူလ source/history ကို မဖျက်ဘဲ historical plans ကို `docs/archive/` မှာ ထားပါတယ်။
