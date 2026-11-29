# Linux / VPS Deployment

Production app က `https://app.maharpos.shop`၊ approved VPS က `157.245.61.106`၊ app root က `/var/www/maharpos` ဖြစ်ပါတယ်။ Node/PM2 runtime က Linux ဖြစ်လို့ Windows `.next/standalone` ကို တိုက်ရိုက် မပို့ပါ။ Existing GitHub Actions ရဲ့ Ubuntu 22.04 / Node 20 build ကို သုံးပါ; VPS runtime က Node 22 ဖြစ်ပါတယ်။

## Release flow

Tests/lint/full build အောင်မြင်ပြီး source ကို `main` ထဲ ပေါင်းပါ။ Workflows write permission မရှိသဖြင့် owner ရွေးထားသော existing manual workflow ကို ထိန်းထားပါတယ်။ `.github/workflows/build-standalone.yml` ကို updated main အတွက် manual dispatch လုပ်ပြီး run ရဲ့ full `headSha` တူကြောင်း အရင်စစ်ပါ။ ၎င်း artifact သည် `standalone/` root ပါပြီး device build၊ migration folder နှင့် RELEASE SHA မပါသေးနိုင်ပါ။

Download ပြီး native Linux standalone ကိုသာ `app/` အဖြစ် normalize လုပ်ပါ။ Same source commit မှ browser-only device JS/WASM assets နှင့် `prisma/` migrations ဖြည့်၍ `app/RELEASE` ကို `commit <FULL_GIT_SHA>` အဖြစ် ရေးပါ။ Logo၊ CSS/JS/fonts၊ device manifest/worker၊ native Linux Prisma engine၊ no-env-file နှင့် SHA256 ကို စစ်ပြီး `app/` + `prisma/` bundle ပြန်ထုတ်ပါ။ Browser JS/WASM သည် OS-independent ဖြစ်သော်လည်း Windows Node modules/server runtime ကို မကူးပါ။ Actions သည် production install မလုပ်ပါ။

Download bundle ကို approved server ရဲ့ incoming folder ထဲတင်ပြီး checksum ကို စစ်ပါ။ Install မလုပ်မီ current release နဲ့ database backup ကို server ပေါ်မှာ private permissions ဖြင့် ထားပါ။ Production `.env`၊ keys နဲ့ dump files ကို GitHub/CI artifact ထဲ မထည့်ပါ။

`prisma migrate deploy` မအောင်မြင်လျှင် deployment ကို ရပ်ပါ။ Migration error ကို `|| true` နဲ့ မဖုံးကွယ်ပါနှင့်။ Schema changes က additive/backward-compatible ဖြစ်ရပါမယ်။ Old live repair-cost migration နဲ့ data ကို မဖျက်ပါ။

`scripts/deployment/install-linux-bundle.sh` နဲ့ `production-db.cjs` ကို Linux server ရဲ့ သီးသန့် incoming folder ထဲ တူညီသောနေရာမှာ ထားပါ။ GitHub artifact checksum နဲ့ full commit SHA ကို ပေးပြီး run ပါ။

```bash
bash install-linux-bundle.sh /var/www/maharpos/incoming/release.tar.gz <SHA256> <FULL_GIT_SHA>
```

Installer က `backups/<UTC-time>-<SHA>/` အောက်တွင် private database dump နဲ့ app recovery copies ထိန်းထားပါတယ်။ Migration အောင်မြင်မှ service ကို ခဏရပ်၍ directory swap လုပ်ပြီး `pm2 startOrReload ecosystem.config.cjs --update-env` ဖြင့် ပြန်ဖွင့်ပါတယ်။ `/api/health` နဲ့ `app/RELEASE` စစ်ပြီး SHA မှန်၊ database up ဖြစ်မှ done လို့ သတ်မှတ်ပါတယ်။ Health မအောင်မြင်လျှင် previous app ကို ပြန်ဖွင့်ပါတယ်။ Database rollback ကို အလိုအလျောက် destructive restore မလုပ်ပါ; dump ကို ပြန်ထည့်မည်ဆိုပါက သီးခြား owner approval လိုပါတယ်။

Mock-only Linux safety tests (`node scripts/deployment/test-installer.mjs`) က healthy install၊ checksum/SHA mismatch၊ env-file rejection၊ migration failure နဲ့ app rollback cases ကို စမ်းပါတယ်။ Real production database ကို မထိပါ။

## Existing script

GitHub App တွင် Actions dispatch permission မရှိလျှင် owner ကို manual build စခိုင်းနိုင်ပါတယ်။ Approved VPS ပေါ် native build ဆက်လုပ်ရန် ရွေးထားလျှင် `scripts/deployment/build-linux-bundle.sh SOURCE_TAR_GZ SOURCE_SHA256 FULL_GIT_SHA OUTPUT_DIR` ကို fresh private incoming folder တွင် သုံးပါ။ ၎င်းသည် exact `git archive` SHA/checksum စစ်၍ Node 22/Linux၊ low CPU/disk priority၊ tests/lint/mock-installer/full build ကို ပြေးပြီး verified `app/` + `prisma/` bundle ထုတ်သည်။ Production env မဖတ်၊ database မပြောင်း၊ PM2 မရပ်ပါ။ Build အောင်မြင်ပြီးမှ အပေါ်က safe installer ကို သီးခြား run ပါ။ Resource နည်းသည့် VPS ပေါ် build ကာလတွင် live app နှေးနိုင်ပါတယ်။

`scripts/deploy-test.sh` က မူလ build-on-VPS workflow ဖြစ်ပါတယ်။ Resource နည်းသော server မှာ build လုပ်တာက live shops ကို နှေးစေနိုင်လို့ ပုံမှန် release အတွက် GitHub-built Linux bundle ကို ပိုနှစ်သက်ပါ။ Type-check ကို local/CI မှာ အောင်မြင်စေပြီး production build/runtime ကို မသိမသာ bypass မလုပ်ပါ။

## Verify

```bash
cat /var/www/maharpos/app/RELEASE
curl -fsS http://127.0.0.1:3020/api/health
pm2 status maharpos
```

Browser က old UI ကို ဆက်ပြလျှင် deployed SHA ကို အရင်စစ်ပါ။ GitHub PR OPEN ဖြစ်နေခြင်း၊ build artifact ရခြင်း၊ Windows EXE ပြောင်းထားခြင်းသည် live web UI update မဟုတ်ပါ။ Current logo/CSS endpoints နဲ့ PWA worker version ကို စစ်ပြီးမှ cache issue လို့ သတ်မှတ်ပါ။
