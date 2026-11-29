# GitHub and Branch Workflow

အဓိက repository က **[KhunMyintAung/Mahar-POS](https://github.com/KhunMyintAung/Mahar-POS)** ဖြစ်ပါတယ်။ `main` ကို production အတွက် source of truth အဖြစ် သုံးပြီး feature/Cursor branches တွေကို မသိမသာ deploy မလုပ်ပါ။ မူလ `maharshwemobile-lgtm/mahar-mini-pos` remote ကို history/reference အဖြစ်သာ ထိန်းထားပါတယ်။

## ပုံမှန်လုပ်ဆောင်ပုံ

Feature branch ပေါ်မှာ ပြင်ပြီး `npm test`၊ `npm run lint`၊ `npm run build` စစ်ပါ။ Cursor PR တစ်ခု OPEN ဖြစ်နေခြင်းသည် `main` သို့မဟုတ် live app ထဲ ပါပြီးသားဟု မဆိုလိုပါ။ Updated `main` နဲ့ conflict ဖြေရှင်းပြီး UI changes ကို ထည့်ရာမှာ timezone/currency၊ offline/device mode နဲ့ shop modules မပျောက်အောင် စစ်ပါ။

```powershell
git fetch origin
git switch -c feature/your-change origin/main
# edit and verify
git add <intended-files>
git commit -m "Describe the change"
git push -u origin feature/your-change
```

GitHub PR ထဲ checks အောင်မြင်မှ `main` ကို ပေါင်းပါ။ Direct release integration ကို repo owner အတည်ပြုထားမှ လုပ်ပါ။ History rewrite၊ force push၊ မူလ Cursor branches ဖျက်ခြင်း မလုပ်ပါ။

## Build မတူခြင်းနှင့် Deploy မတူခြင်း

GitHub connector တွင် Workflows write permission မရှိသောကြောင့် owner ရွေးထားသည့်အတိုင်း `.github/workflows/build-standalone.yml` အဟောင်းကို မပြောင်းပါ။ လက်ရှိ workflow သည် **manual dispatch only**၊ Ubuntu 22.04 / Node 20 ဖြင့် `npx next build` လုပ်၍ `standalone/` artifact ထုတ်ပေးပြီး **production auto-deploy မလုပ်ပါ**။ Main push/PR တိုင်း CI checks အလိုအလျောက် ပြေးသည်ဟု မယူဆပါနှင့်။

Tests/lint/full build ကို release မတိုင်မီ သီးခြားစစ်ပါ။ Manual Linux artifact ကို install မလုပ်မီ portable browser-only `public/device/` assets၊ `prisma/` migrations နှင့် exact verified run SHA ကို ဖြည့်ပြီး installer အသုံးပြုသော `app/` + `prisma/` format၊ SHA256 checksum ထုတ်ရပါမယ်။ Windows server runtime ကို မသုံးပါ။ Improved workflow patch နှင့် original integration history ကို local recovery branch တွင် ထိန်းထားပြီး Workflows write access ရမှ သီးခြားတင်နိုင်ပါတယ်။

Live server မှာ install ပြီး `app/RELEASE` သို့မဟုတ် deployment verification က SHA ကို စစ်ပြီးမှ "deployed" လို့ သတ်မှတ်ပါ။ Windows `.exe` ကို build ပြီးခြင်း၊ GitHub push ပြီးခြင်း၊ Actions artifact ရရှိခြင်းတို့သည် web UI live deploy ပြီးခြင်း မဟုတ်ပါ။

## 2026-11-29 integration

Local Windows/build fixes နဲ့ money-service updates ကို recovery commit ထဲ သိမ်းပြီး GitHub main ရဲ့ Electron commits ကို ပေါင်းထားပါတယ်။ Cursor **PR #5 / `b45b32d`** UI polish ကို လက်ရှိ features မပျောက်အောင် conflict ဖြေရှင်း၍ ထည့်ထားပါတယ်။ PR #1–#4 သို့မဟုတ် အခြား branches များကို အလိုအလျောက် ပိတ်/ဖျက်မထားပါ။ Main integration ထဲ PR #5 ရဲ့ intent ကို နောက်ဆုံး commit နဲ့ deployment report မှာ ဖော်ပြပါမယ်။

Live release မှာ main ထက် ရှေ့ရောက်နေသော repair-cost/phone-printing၊ About နဲ့ RawBT/icon fixes များကို PR #2 (`53f0829`, `9f0e139`)၊ #3 (`ef8ea96`)၊ #4 (`be3ef2e`) မှ intent အတိုင်း adapt လုပ်၍ ထိန်းထားပါတယ်။ Already-applied repair-cost migration ရဲ့ SQL/checksum ကို မပြောင်းပါ။ Legacy SVG assets ကို compatibility အတွက် ထားထားပြီး current UI က official PNG icons ကို သုံးပါတယ်။

Thai exact-text dictionary ကို Myanmar UI labels နှင့် တိုက်စစ်ပြီး new UI/repair/printing labels၊ dynamic count subtitles နဲ့ printer manual steps ဖြည့်ထားပါတယ်။ `tests/thaiLanguage.test.ts` သည် missing Thai labels နှင့် Bangkok/THB regressions ကို release checks ထဲတွင် ဖမ်းပါတယ်။

Build directories၊ local profiles၊ backup folders၊ `.env` နဲ့ key files များကို GitHub မတင်ပါ။ Clone လုပ်သူတစ်ဦးက source + lockfile ကနေ tests/build ပြန်လုပ်နိုင်ရပါမယ်။
