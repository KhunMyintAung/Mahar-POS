const sharp = require('sharp');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const posts = [
  { src: 'gemini-notebook-phone.webp', out: 'post6-notebook-phone.png', head: 'စာအုပ်မှ ဖုန်းသို့', sub: 'ဖုန်းတစ်လုံးထဲ စာရင်းအကုန်' },
  { src: 'gemini-customer-counter.webp', out: 'post7-customer-counter.png', head: 'ဖောက်သည် ပြန်လာစေ', sub: 'ပြင်ပြီးမှတ်တမ်း ရှင်းလင်းစွာ' },
  { src: 'gemini-street-sign.webp', out: 'post8-street-sign.png', head: 'ဖုန်းဆိုင်အတွက် POS', sub: 'အရောင်၊ ဖုန်းပြင်၊ Stock၊ အကြွေး' },
  { src: 'gemini-woman-receipt.webp', out: 'post9-receipt-woman.png', head: 'ဘောက်ချာ QR နဲ့', sub: 'လက်ခံကနေ အပ်တဲ့အထိ' },
  { src: 'gemini-family-shop.webp', out: 'post10-family-shop.png', head: 'မိသားစု ဆိုင်', sub: 'ရိုးရှင်းတဲ့ POS ဆိုင်ငယ်အတွက်' },
  { src: 'gemini-shop-group.webp', out: 'post11-shop-group.png', head: 'ဆိုင်ငယ်တွေ အတူ', sub: 'ကြီးထွားကြပါစို့' },
];
const svg = (p) => `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080">
  <defs>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.5" stop-color="#0F1215" stop-opacity="0"/>
      <stop offset="0.78" stop-color="#0F1215" stop-opacity="0.92"/>
      <stop offset="1" stop-color="#0F1215" stop-opacity="1"/>
    </linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1D966D"/><stop offset="0.5" stop-color="#F7931E"/><stop offset="1" stop-color="#ECE423"/></linearGradient>
  </defs>
  <rect width="1080" height="1080" fill="url(#fade)"/>
  <rect x="0" y="1048" width="1080" height="32" fill="url(#bar)"/>
  <g font-family="Myanmar Text" fill="#FFFFFF">
    <text x="70" y="700" font-size="30" fill="#F7931E" font-weight="bold">Mahar POS</text>
    <text x="70" y="770" font-size="64" font-weight="bold">${esc(p.head)}</text>
    <text x="70" y="840" font-size="42" fill="#ECE423">${esc(p.sub)}</text>
    <rect x="70" y="895" width="520" height="80" rx="40" fill="#1D966D"/>
    <text x="105" y="950" font-size="38" font-weight="bold">app.maharpos.shop · အခမဲ့</text>
  </g>
</svg>`;
(async () => {
  for (const p of posts) {
    const base = await sharp(p.src).resize(1080, 1080, { fit: 'cover' }).png().toBuffer();
    await sharp(base).composite([{ input: Buffer.from(svg(p)) }]).png().toFile(p.out);
    console.log('ok', p.out);
  }
})();
