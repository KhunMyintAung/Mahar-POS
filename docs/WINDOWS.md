# Mahar Mini POS — Windows Desktop App

## ဒီ build ရဲ့ပုံစံ

လက်ရှိ Windows app က `https://app.maharpos.shop` ကို ဖွင့်သော **online Electron client** ဖြစ်ပါတယ်။ App UI နဲ့ app ထဲက logo ကို live website ကနေ load လုပ်ပါတယ်။ Windows executable/window icon နဲ့ connection-error page logo ကိုတော့ package ထဲ တိုက်ရိုက်ထည့်ထားပါတယ်။ ဒီ build က Next.js server၊ database သို့မဟုတ် offline UI အပြည့်အစုံကို package ထဲ ထည့်ထားတာမဟုတ်ပါ။ Windows build နဲ့ live web deployment က သီးခြားဖြစ်ပါတယ်; [Deployment Guide](DEPLOYMENT.md) ကို ကြည့်ပါ။

## Windows portable EXE ထုတ်ရန်

Project root မှာ PowerShell ဖွင့်ပြီး:

```powershell
npm.cmd install
npm.cmd run electron:build
```

Output: `build/windows/Mahar-Mini-POS-0.1.0-x64.exe`။ Portable EXE ကို double-click နှိပ်၍ သုံးနိုင်ပါတယ်။ Node.js ကို end user's computer မှာ တပ်ထားစရာ မလိုပါ။ Internet လိုပါတယ်။

Setup installer နဲ့ desktop/start-menu shortcut လိုလျှင်:

```powershell
npm.cmd run electron:installer
```

Output: `build/windows/Mahar-Mini-POS-Setup-0.1.0-x64.exe`။ Build လုပ်ပေးခြင်းသာ ဖြစ်ပြီး installer ကို အလိုအလျောက် run မလုပ်ပါ။ Signing certificate မသတ်မှတ်ထားလျှင် unsigned EXE ဖြစ်သဖြင့် Windows SmartScreen warning ပေါ်နိုင်ပါတယ်။

## Source မှ run ရန်

```powershell
npm.cmd run electron
```

Local Next.js development UI ကို စမ်းရန်:

```powershell
npm.cmd run electron:dev
```

Runner က Next.js ကို `127.0.0.1:3000` မှာ စတင်ပြီး server port ready ဖြစ်မှ Electron ကို ဖွင့်ပါတယ်။ Electron ပိတ်လျှင် runner က သူဖွင့်ထားသော processes တွေကို ပိတ်ပေးပါတယ်။ Port သုံးထားပြီးသားဖြစ်လျှင်:

```powershell
$env:MAHAR_DEV_PORT = "3100"
npm.cmd run electron:dev
```

ရှိပြီးသား local/HTTPS server ကို သုံးရန်:

```powershell
$env:MAHAR_APP_URL = "http://127.0.0.1:3000"
npm.cmd run electron
Remove-Item Env:MAHAR_APP_URL
```

Remote URL အတွက် HTTPS လိုပါတယ်။ Plain HTTP ကို loopback/local development အတွက်သာ လက်ခံပါတယ်။

## ပြင်ဆင်ထားသော အချက်များ

- `serialport` ကို startup မှာ မခေါ်တော့ပါ။ Driver မရှိလည်း UI/window ဖွင့်နိုင်ပါတယ်။
- Existing `public/mahar-icon-512.png` ကနေ Windows ICO (16–256 px) ထုတ်ပြီး executable/window logo ကို package ထဲ ထည့်ပါတယ်။
- Main page ချိတ်ဆက်မရလျှင် blank window အစား logo နဲ့ Retry page ပြပါတယ်။
- Local/live URL ကို configuration နဲ့ ရွေးနိုင်ပါတယ်။ မူလ Windows-incompatible `next dev & electron ...` command ကို runner နဲ့ အစားထိုးထားပါတယ်။
- Web dependencies/device build script မူလအတိုင်း ပြန်ထည့်ထားပါတယ်။
- `npm run build` ပြီးတိုင်း `public` နဲ့ `.next/static` ကို `.next/standalone` ထဲ ကူးပါတယ်။ Next.js standalone output က အဲဒီဖိုင်တွေကို default အနေနဲ့ မကူးလို့ CSS/JS/fonts နဲ့ logo ပျောက်နိုင်ပါတယ်။
- Electron package ထဲမှာ desktop files နဲ့ desktop runtime dependencies သာ ပါပါတယ်။ Web `.env`၊ database credentials နဲ့ web source မထည့်ပါ။
- Native device IPC ကို main window ရဲ့ trusted app origin မှသာ အသုံးပြုနိုင်ပါတယ်။ Receipt preview popup ကို ဆက်လက်အသုံးပြုနိုင်ပါတယ်။
- Windows output ကို `build/windows` မှာ ထားပါတယ်။ `release` folder က Windows မှာ server ရဲ့ optional `RELEASE` version file နဲ့ case-insensitive collision ဖြစ်ပြီး Next.js tracing error ဖြစ်နိုင်လို့ပါ။
- Next.js special files ထဲ invalid exports ကို ပြင်ထားပါတယ်။ `SITE_URL` ကို `src/lib/site.ts` သို့ ရွှေ့ပြီး အသုံးမပြုသော API route export ကို ဖယ်ထားပါတယ်။ Business logic မပြောင်းပါ။

## Logo / CSS ပျောက်လျှင်

Online client မှာ `app.maharpos.shop` ရဲ့ deployed assets ကို စစ်ပါ။ Local code ပြင်ထားတာက live website ကို မပြောင်းပါ။ Live deployment နဲ့ local source version မတူနိုင်ပါတယ်။

Standalone server ကို local run မည်ဆိုပါက:

```powershell
npm.cmd run build
$env:HOSTNAME = "127.0.0.1"
$env:PORT = "3000"
node .next/standalone/server.js
```

Standalone folder ကို `.exe` အဖြစ် double-click ဖြင့် run မရပါ။ Server runtime နဲ့ သင့်လျော်သော backend configuration လိုပါတယ်။ `.next/standalone` ထဲ Next.js က `.env` ကို trace/copy လုပ်ထားနိုင်သဖြင့် အဲဒီ folder ကို public download သို့မဟုတ် desktop package အဖြစ် မဖြန့်ပါနှင့်။

Windows Turbopack build မှာ `failed to create junction point / Access is denied` ဖြစ်လျှင် Next.js 16.4.2 က support လုပ်သော Webpack option ကို သီးခြားစမ်းနိုင်ပါတယ်:

```powershell
node node_modules/next/dist/bin/next build --webpack
npm.cmd run build:standalone-assets
```

## Hardware နဲ့ Logs

Keyboard/HID barcode scanner က ပုံမှန် keyboard input အတိုင်း အသုံးပြုနိုင်ပါတယ်။ Serial barcode detection က optional `serialport` driver လိုပါတယ်။ ဒီ build မှာ serialport ကို default မထည့်ထားပါ။ Driver မရှိလျှင် `detectDevices()` က `scannerAvailable: false` ပြန်ပေးပါတယ်။ Serial driver ထည့်မည်ဆိုပါက Electron-compatible native binaries/build toolchain လိုနိုင်ပါတယ်။

USB thermal printing က printer model/driver/interface support အပေါ် မူတည်ပါတယ်။ လက်ရှိ hardware ချိတ်ဆက်၍ printing စမ်းသပ်ထားခြင်း မရှိပါ။ Printer မတွေ့လျှင် error ပြန်ပေးပြီး app UI ကို crash မဖြစ်စေပါ။

Connection/startup errors ကို Electron user-data folder ထဲ `desktop.log` မှာ ရေးပါတယ်။ ပုံမှန် installed app အတွက် `%APPDATA%/Mahar Mini POS/desktop.log` ဖြစ်ပါတယ်။

## Checks

```powershell
npm.cmd run electron:smoke
node node_modules/vitest/vitest.mjs run tests/electron.test.ts tests/standaloneAssets.test.ts
node node_modules/typescript/bin/tsc --noEmit
```

Smoke test က `.desktop-check/profile` သီးသန့် test profile သုံးပြီး login page နဲ့ offline error page ကို စစ်ပါတယ်။ Login ဝင်ခြင်း၊ receipt print ခြင်း၊ လက်ရှိ POS session/data ပြောင်းခြင်း မလုပ်ပါ။ Screenshots နဲ့ results ကို `.desktop-check` ထဲ သိမ်းပါတယ်။

## စစ်ဆေးအတည်ပြုရလဒ် — 2026-11-29

- Windows x64 portable EXE build အောင်မြင်: `build/windows/Mahar-Mini-POS-0.1.0-x64.exe` (80,523,223 bytes)။
- Executable ထဲ Windows icon resources 7 ခု၊ bundled logo/error page ရှိပြီး `.env` မပါကြောင်း စစ်ပြီးပါပြီ။
- Actual Electron runtime ထဲ live login CSS/logo/preload bridge နဲ့ connection-error page smoke tests pass ဖြစ်ပါတယ်။ Login ဝင်ပြီး dashboard သို့မဟုတ် hardware printing ကို မစမ်းထားပါ။
- ပုံမှန် `npm run build` (Next.js 16.4.2 Turbopack) နဲ့ TypeScript အောင်မြင်ပြီး standalone public/static assets copy လည်း ပြီးပါတယ်။
- Desktop/asset regression tests: 8/8 pass။
- Full suite စမ်းချိန်မှာ 482 tests pass၊ 1 test fail ဖြစ်ပါတယ်။ ကျန်တစ်ခုက desktop issue မဟုတ်သော `supportScreens.json` out-of-date check ဖြစ်ပြီး မူလ screen ပြောင်းလဲမှုမှ generated reference ကို regenerate လုပ်ရန် လိုပါတယ်။ ဒီဖိုင်နဲ့ မူလ money-service ပြင်ဆင်မှုတွေကို မပြောင်းထားပါ။
