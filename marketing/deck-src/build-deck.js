// Builds marketing/mahar-pos-slides.pptx: a 7-slide Myanmar ad deck for phone shops and
// repair shops, with entrance animations (one after another, no clicks) and slide
// transitions. Plain Node, no packages: the zip is written by hand.
const fs = require("fs");
const zlib = require("zlib");

const OUT = process.argv[2];
const EMU = 914400;
const e = (inch) => Math.round(inch * EMU);
const C = { green: "12A150", dark: "0C7A3B", deep: "062E1A", ink: "041D11", orange: "F7941D", orangeSoft: "FFB861", mint: "8AD9AE", cream: "FFF8EC", white: "FFFFFF", muted: "B7D8C6", card: "0E3D25", line: "1F5A3A" };
const MM = /[က-႟]/;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------- shapes ----------
let nextId;
// Google Slides has Noto Sans Myanmar and Poppins; PREVIEW swaps in fonts this PC has, for a local look only.
const FONT_MM = process.env.PREVIEW ? "Myanmar Text" : "Noto Sans Myanmar", FONT_LATIN = process.env.PREVIEW ? "Segoe UI" : "Poppins";
// Myanmar and Latin parts of one run get their own fonts, so "IMEI နဲ့" doesn't draw IMEI in the Myanmar font.
function run(r) {
  const parts = r.t.match(/[က-႟][က-႟\s]*|[^က-႟]+/g) || [""];
  if (parts.length > 1) return parts.map((t) => run1({ ...r, t })).join("");
  return run1(r);
}
function run1(r) {
  const font = MM.test(r.t) ? FONT_MM : (r.mono ? "Courier New" : FONT_LATIN);
  return `<a:r><a:rPr lang="${MM.test(r.t) ? "my-MM" : "en-US"}" sz="${Math.round((r.sz || 12) * 100)}" b="${r.b ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${r.c || C.white}"/></a:solidFill><a:latin typeface="${font}"/><a:ea typeface="${font}"/><a:cs typeface="${font}"/></a:rPr><a:t>${esc(r.t)}</a:t></a:r>`;
}
function body(paras, o) {
  const ps = (paras || [[{ t: "" }]]).map((p) => {
    const runs = Array.isArray(p) ? p : p.runs;
    const algn = (!Array.isArray(p) && p.align) || o.align || "l";
    const sp = (!Array.isArray(p) && p.before) ? `<a:spcBef><a:spcPts val="${p.before * 100}"/></a:spcBef>` : "";
    return `<a:p><a:pPr algn="${algn}"><a:lnSpc><a:spcPct val="${(o.lh || 100) * 1000}"/></a:lnSpc>${sp}</a:pPr>${runs.map(run).join("")}</a:p>`;
  }).join("");
  const ins = e(o.pad ?? 0.12);
  return `<p:txBody><a:bodyPr wrap="square" lIns="${ins}" rIns="${ins}" tIns="${e(o.padY ?? 0.06)}" bIns="${e(o.padY ?? 0.06)}" anchor="${o.anchor || "t"}" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${ps}</p:txBody>`;
}
/** A shape. Returns its id so it can be animated. */
function shape(list, o) {
  const id = nextId++;
  const geom = o.geom || (o.radius ? "roundRect" : "rect");
  const adj = o.radius ? `<a:avLst><a:gd name="adj" fmla="val ${o.radius}"/></a:avLst>` : "<a:avLst/>";
  const fill = o.fill ? `<a:solidFill><a:srgbClr val="${o.fill}">${o.alpha ? `<a:alpha val="${o.alpha * 1000}"/>` : ""}</a:srgbClr></a:solidFill>` : "<a:noFill/>";
  const ln = o.line ? `<a:ln w="${Math.round((o.lw || 1.5) * 12700)}"${o.dash ? "" : ""}><a:solidFill><a:srgbClr val="${o.line}">${o.lineAlpha ? `<a:alpha val="${o.lineAlpha * 1000}"/>` : ""}</a:srgbClr></a:solidFill>${o.dash ? '<a:prstDash val="dash"/>' : ""}</a:ln>` : "<a:ln><a:noFill/></a:ln>";
  const rot = o.rot ? ` rot="${Math.round(o.rot * 60000)}"` : "";
  list.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${o.name || "Shape " + id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm${rot}><a:off x="${e(o.x)}" y="${e(o.y)}"/><a:ext cx="${e(o.w)}" cy="${e(o.h)}"/></a:xfrm><a:prstGeom prst="${geom}">${adj}</a:prstGeom>${fill}${ln}</p:spPr>${body(o.text, o)}</p:sp>`);
  return id;
}
const text = (list, o) => shape(list, { ...o, fill: o.fill });

/** The Mahar POS logo, from shapes: a white tile, the green leg, the orange chevron, the bars and the receipt card. */
function logo(list, x, y, s) {
  const u = s / 128; // logo units → inches
  const tile = shape(list, { name: "Logo tile", x, y, w: s, h: s, fill: C.white, radius: 22000 });
  const r = (lx, ly, lw, lh, fill, extra = {}) => shape(list, { x: x + lx * u, y: y + ly * u, w: lw * u, h: lh * u, fill, ...extra });
  r(18, 28, 18, 68, C.green, { radius: 50000 });
  r(37, 40, 34, 16, C.orange, { radius: 50000, rot: 56 });
  r(52, 40, 34, 16, C.orange, { radius: 50000, rot: -56 });
  r(46, 94, 7, 10, C.mint); r(56, 86, 7, 18, C.green); r(66, 78, 7, 26, C.dark);
  r(76, 20, 36, 64, C.white, { radius: 25000, line: C.orange, lw: 4 * u * 72 });
  r(84, 42, 9, 9, C.green); r(97, 42, 9, 9, C.orange); r(84, 55, 9, 9, C.orange); r(97, 55, 9, 9, C.green);
  return tile;
}

function background(list, variant) {
  // Decorative rings, the deck's one motif.
  if (variant === "right") {
    shape(list, { name: "Ring", geom: "ellipse", x: 8.4, y: -2.2, w: 7.4, h: 7.4, line: C.orange, lineAlpha: 35, lw: 2.5 });
    shape(list, { name: "Ring", geom: "ellipse", x: 9.4, y: -1.2, w: 5.4, h: 5.4, line: C.white, lineAlpha: 10, lw: 1.5 });
    shape(list, { name: "Glow", geom: "ellipse", x: -2.5, y: 4.6, w: 6, h: 6, fill: C.green, alpha: 22 });
  } else {
    shape(list, { name: "Ring", geom: "ellipse", x: -2.6, y: 3.4, w: 6.4, h: 6.4, line: C.orange, lineAlpha: 30, lw: 2.5 });
    shape(list, { name: "Glow", geom: "ellipse", x: 10.2, y: -2.4, w: 5.4, h: 5.4, fill: C.orange, alpha: 14 });
  }
}

/** A slide title with a small orange kicker above it. */
function heading(list, kicker, title, y = 0.55) {
  const k = text(list, { x: 0.8, y, w: 8, h: 0.42, text: [[{ t: kicker, sz: 14, b: true, c: C.orangeSoft }]], pad: 0 });
  const t = text(list, { x: 0.8, y: y + 0.42, w: 11.6, h: 1.0, text: [[{ t: title, sz: 34, b: true }]], pad: 0, lh: 110 });
  return [k, t];
}

// ---------- animation ----------
/** Entrance effects, one after another from when the slide opens. kind: fade | up | zoom. */
function timing(anims) {
  if (!anims.length || process.env.NO_TIMING) return "";
  let id = 3, at = 0;
  const steps = anims.map(([spid, kind, gap = 350, dur = 500]) => {
    const start = at; at += gap;
    const set = `<p:set><p:cBhvr><p:cTn id="${id++}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>`;
    let fx, preset, sub = 0;
    if (kind === "up") {
      preset = 2; sub = 4;
      const a = (attr, from, to) => `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="${id++}" dur="${dur}" fill="hold"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`;
      fx = a("ppt_x", "#ppt_x", "#ppt_x") + a("ppt_y", "#ppt_y+0.08", "#ppt_y") +
        `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id++}" dur="${dur}"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect>`;
    } else if (kind === "zoom") {
      preset = 53; sub = 16;
      const a = (attr) => `<p:anim calcmode="lin" valueType="num"><p:cBhvr><p:cTn id="${id++}" dur="${dur}" fill="hold"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:fltVal val="0"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="#${attr}"/></p:val></p:tav></p:tavLst></p:anim>`;
      fx = a("ppt_w") + a("ppt_h") + `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id++}" dur="${dur}"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect>`;
    } else {
      preset = 10;
      fx = `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${id++}" dur="${dur}"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect>`;
    }
    const outer = id++, inner = id++;
    return `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="${start}"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="${inner}" presetID="${preset}" presetClass="entr" presetSubtype="${sub}" fill="hold" nodeType="${start === 0 ? "withEffect" : "afterEffect"}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${set}${fx}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
  });
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="${id++}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst>${steps.join("")}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
}

function slideXml(shapes, anims, transition) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${C.deep}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes.join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr><p:transition spd="slow">${transition}</p:transition>${timing(anims)}</p:sld>`;
}

// ---------- the slides ----------
const slides = [];
function slide(build, transition = "<p:fade/>") {
  nextId = 2;
  const s = [], a = [];
  build(s, a);
  slides.push(slideXml(s, a, transition));
}

// 1. Cover
slide((s, a) => {
  background(s, "right");
  logo(s, 0.85, 1.35, 1.45);
  a.push([text(s, { x: 0.8, y: 3.0, w: 8, h: 1.25, text: [[{ t: "Mahar ", sz: 66, b: true }, { t: "POS", sz: 66, b: true, c: C.orange }]], pad: 0, anchor: "ctr" }), "up", 450, 600]);
  a.push([shape(s, { x: 0.8, y: 4.35, w: 5.6, h: 0.62, fill: C.mint, radius: 50000, anchor: "ctr", align: "ctr", text: [[{ t: "ဖုန်းဆိုင် · ဖုန်းပြင်ဆိုင် အတွက်", sz: 20, b: true, c: C.deep }]] }), "up"]);
  a.push([text(s, { x: 0.8, y: 5.15, w: 8.5, h: 0.6, text: [[{ t: "အရောင်း · ဖုန်းပြင် · Stock · အကြွေး — ", sz: 18, c: C.muted }, { t: "ဖုန်းတလုံးထဲမှာ", sz: 18, b: true, c: C.orangeSoft }]], pad: 0 }), "fade"]);
  a.push([shape(s, { x: 0.8, y: 6.0, w: 3.6, h: 0.66, fill: C.orange, radius: 50000, anchor: "ctr", align: "ctr", text: [[{ t: "app.maharpos.shop", sz: 20, b: true, c: C.deep }]] }), "zoom"]);
  // A phone with a repair voucher on it, on the right.
  const px = 9.15, py = 1.15;
  const phone = shape(s, { name: "Phone", x: px, y: py, w: 2.9, h: 5.5, fill: "0D1D15", radius: 14000, line: "2B4A39", lw: 3 });
  const scr = shape(s, { name: "Screen", x: px + 0.17, y: py + 0.2, w: 2.56, h: 5.1, fill: C.cream, radius: 9000 });
  const v1 = text(s, { x: px + 0.3, y: py + 0.45, w: 2.3, h: 1.3, text: [[{ t: "RPR-000128", sz: 10, c: "8A7A5C", mono: true }], [{ t: "iPhone 13 Pro", sz: 17, b: true, c: "0F2A1C" }], [{ t: "မျက်နှာပြင် ကွဲ", sz: 12, c: "4B5A51" }]], pad: 0 });
  const steps = [["လက်ခံ", C.green], ["ပြင်နေ", C.green], ["ပြင်ပြီး", C.orange], ["အပ်ပြီး", "D9D2C2"]].map(([t, col], i) =>
    shape(s, { x: px + 0.3, y: py + 1.95 + i * 0.6, w: 2.3, h: 0.48, fill: col, radius: 30000, anchor: "ctr", pad: 0.15, text: [[{ t: (i < 2 ? "✓  " : i === 2 ? "●  " : "○  ") + t, sz: 13, b: true, c: i === 3 ? "8A8577" : C.white }]] }));
  const foot = text(s, { x: px + 0.3, y: py + 4.45, w: 2.3, h: 0.5, text: [[{ t: "ကျန်ငွေ  ", sz: 12, c: "4B5A51" }, { t: "65,000", sz: 15, b: true, c: "0F2A1C" }]], pad: 0, anchor: "ctr" });
  a.push([phone, "up", 0], [scr, "fade", 0], [v1, "fade", 300]);
  steps.forEach((id) => a.push([id, "up", 280, 400]));
  a.push([foot, "fade"]);
}, "<p:fade/>");

// 2. Problems
slide((s, a) => {
  background(s, "left");
  heading(s, "ဆိုင်ရှင်တွေရဲ့ ခေါင်းကိုက်စရာ", "ဆိုင်မှာ ဒါတွေ ကြုံဖူးလား?").forEach((id) => a.push([id, "fade", 250]));
  const items = [
    ["📒", "ပြင်ပြီးသား ဖုန်း", "ဘယ်သူ့ဟာလဲ ရှာမတွေ့"],
    ["💸", "အကြွေး", "ဘယ်နေ့ ဘာယူသွားလဲ မမှတ်မိ"],
    ["📦", "Stock", "ဘယ်လောက် ကျန်လဲ မသိ"],
    ["🕘", "ညတိုင်း", "စာရင်းပိတ်ရတာ အချိန်ကုန်"],
  ];
  items.forEach(([ic, t1, t2], i) => {
    const x = 0.8 + (i % 2) * 5.95, y = 2.3 + Math.floor(i / 2) * 1.75;
    const card = shape(s, { x, y, w: 5.65, h: 1.5, fill: C.card, radius: 12000, line: C.line, lw: 1.25, anchor: "ctr", pad: 0.3,
      text: [[{ t: ic + "  ", sz: 30 }, { t: t1, sz: 22, b: true }], [{ t: t2, sz: 17, c: C.muted }]] });
    a.push([card, "up", 330]);
  });
  a.push([text(s, { x: 0.8, y: 6.05, w: 11.7, h: 0.7, text: [[{ t: "Mahar POS ", sz: 22, b: true, c: C.orange }, { t: "နဲ့ အကုန် ဖြေရှင်းပြီးသား →", sz: 22, b: true }]], pad: 0, anchor: "ctr" }), "up", 0]);
}, '<p:push dir="u"/>');

// 3. Repair flow
slide((s, a) => {
  background(s, "right");
  heading(s, "ဖုန်းပြင် စနစ်", "လက်ခံကနေ အပ်တဲ့အထိ ဘောက်ချာ တစောင်တည်း").forEach((id) => a.push([id, "fade", 250]));
  const steps = [
    ["1", "လက်ခံ", "ဘောက်ချာ + QR ထုတ်\nစရံ ယူ"],
    ["2", "ပြင်နေ", "အပိုပစ္စည်း\nStock ထဲက နုတ်"],
    ["3", "ပြင်ပြီး", "Telegram နဲ့\nဆိုင်ရှင် သိ"],
    ["4", "အပ်ပြီး", "QR စကင်\nကျန်ငွေ ရ"],
  ];
  steps.forEach(([n, t, d], i) => {
    const x = 0.8 + i * 3.05;
    const card = shape(s, { x, y: 2.55, w: 2.6, h: 3.1, fill: C.card, radius: 9000, line: i === 3 ? C.orange : C.line, lw: 1.5 });
    const num = shape(s, { geom: "ellipse", x: x + 0.85, y: 2.85, w: 0.9, h: 0.9, fill: i === 3 ? C.orange : C.green, anchor: "ctr", align: "ctr", pad: 0, text: [[{ t: n, sz: 26, b: true, c: i === 3 ? C.deep : C.white }]] });
    const tt = text(s, { x, y: 3.9, w: 2.6, h: 0.6, align: "ctr", text: [[{ t, sz: 22, b: true }]], pad: 0.1 });
    const dd = text(s, { x, y: 4.5, w: 2.6, h: 1.0, align: "ctr", lh: 105, text: d.split("\n").map((line) => [{ t: line, sz: 15, c: C.muted }]), pad: 0.1 });
    a.push([card, "up", 0, 450], [num, "zoom", 0, 450], [tt, "fade", 0], [dd, "fade", 420]);
    if (i < 3) a.push([text(s, { x: x + 2.6, y: 3.7, w: 0.45, h: 0.6, align: "ctr", anchor: "ctr", pad: 0, text: [[{ t: "›", sz: 30, b: true, c: C.orangeSoft }]] }), "fade", 150, 300]);
  });
  a.push([shape(s, { x: 0.8, y: 6.05, w: 11.75, h: 0.65, fill: C.ink, radius: 50000, anchor: "ctr", align: "ctr",
    text: [[{ t: "ပြင်ပြီး မအပ်ရသေးတဲ့ ဖုန်း · ကျန်ငွေ · အပိုပစ္စည်း ကုန်ကျစရိတ် — တချက်ကြည့် သိ", sz: 16, c: C.mint }]] }), "fade", 0]);
}, "<p:fade/>");

// 4. Phone sales
slide((s, a) => {
  background(s, "left");
  heading(s, "ဖုန်းအရောင်း", "IMEI နဲ့ ဖုန်းတလုံးချင်း ရောင်း").forEach((id) => a.push([id, "fade", 250]));
  const pts = [
    ["📱", "IMEI နဲ့ Stock", "ဘယ်ဖုန်း ဘယ်သူ့ဆီ ရောက်လဲ သိ"],
    ["🛡", "Warranty ကတ်", "ရက်ကုန်ဆုံးနဲ့ ထုတ်ပေး"],
    ["🧾", "ဘောက်ချာ Print", "ပျောက်ရင် ပြန်ထုတ်"],
    ["💳", "ငွေ ခွဲပေး", "KPay + Cash · အကြွေး"],
  ];
  pts.forEach(([ic, t1, t2], i) => {
    const row = shape(s, { x: 0.8, y: 2.25 + i * 1.08, w: 6.4, h: 0.92, fill: C.card, radius: 14000, line: C.line, lw: 1, anchor: "ctr", pad: 0.25,
      text: [[{ t: ic + "  ", sz: 22 }, { t: t1, sz: 19, b: true }, { t: "   " + t2, sz: 14, c: C.muted }]] });
    a.push([row, "up", 300]);
  });
  // The receipt.
  const rx = 8.1, ry = 1.55;
  const paper = shape(s, { name: "Receipt", x: rx, y: ry, w: 4.4, h: 5.3, fill: C.cream, radius: 5000 });
  const lines = text(s, { x: rx + 0.3, y: ry + 0.25, w: 3.8, h: 4.8, pad: 0, lh: 108, text: [
    { runs: [{ t: "Your Phone Shop", sz: 16, b: true, c: "0F2A1C" }], align: "ctr" },
    { runs: [{ t: "SAL-000245", sz: 11, c: "8A7A5C", mono: true }], align: "ctr" },
    { runs: [{ t: "Redmi Note 13            480,000", sz: 12, b: true, c: "0F2A1C", mono: true }], before: 14 },
    { runs: [{ t: "IMEI 356982104471230", sz: 11, c: C.dark, mono: true }] },
    { runs: [{ t: "Case + Glass              15,000", sz: 12, c: "0F2A1C", mono: true }], before: 8 },
    { runs: [{ t: "🛡 Warranty 6 months", sz: 12, b: true, c: C.dark }], before: 10 },
    { runs: [{ t: "--------------------------------", sz: 11, c: "C9BFA9", mono: true }], before: 6 },
    { runs: [{ t: "TOTAL                    495,000", sz: 14, b: true, c: "0F2A1C", mono: true }] },
    { runs: [{ t: "KPay 300,000 · Cash 195,000", sz: 11, c: "4B5A51" }], before: 6 },
    { runs: [{ t: "ဝယ်ယူအားပေးမှုအတွက် ကျေးဇူးတင်ပါတယ်", sz: 11, c: "4B5A51" }], align: "ctr", before: 14 },
  ] });
  a.push([paper, "up", 0, 600], [lines, "fade", 400]);
}, '<p:push dir="u"/>');

// 5. Money
slide((s, a) => {
  background(s, "right");
  heading(s, "ငွေစာရင်း", "ငွေ အဝင်အထွက် အကုန် တနေရာထဲ").forEach((id) => a.push([id, "fade", 250]));
  const cols = [
    ["💳", "Wallet", ["KPay · Wave · Cash", "တခုချင်း လက်ကျန်", "ငွေလွှဲ မှတ်တမ်း"]],
    ["📶", "ဘေလ် · ငွေဖြည့်", ["ATOM · MPT · Mytel · U9", "Float လက်ကျန်", "ဘေလ် အမြတ်"]],
    ["🧾", "အကြွေး", ["ဘယ်နေ့ ဘာယူလဲ", "ဘောက်ချာ ပြန်ထုတ်", "ငွေ ပြန်ရ မှတ်"]],
  ];
  cols.forEach(([ic, t, ls], i) => {
    const x = 0.8 + i * 4.0;
    const card = shape(s, { x, y: 2.35, w: 3.7, h: 3.35, fill: C.card, radius: 8000, line: i === 1 ? C.orange : C.line, lw: 1.5, pad: 0.35, padY: 0.3, lh: 115,
      text: [[{ t: ic, sz: 34 }], { runs: [{ t, sz: 22, b: true }], before: 6 }, ...ls.map((l, j) => ({ runs: [{ t: "•  " + l, sz: 15, c: C.muted }], before: j ? 2 : 10 }))] });
    a.push([card, "up", 380, 550]);
  });
  a.push([shape(s, { x: 0.8, y: 6.0, w: 11.7, h: 0.7, fill: C.orange, radius: 50000, anchor: "ctr", align: "ctr",
    text: [[{ t: "📊 Report — အရောင်း · အမြတ် · ထွက်ငွေ  (နေ့ · လ · နှစ်)", sz: 18, b: true, c: C.deep }]] }), "zoom", 0]);
}, "<p:fade/>");

// 6. Telegram + AI
slide((s, a) => {
  background(s, "left");
  heading(s, "Telegram Bot", "ဆိုင်မှာ မရှိလည်း သိနေမယ်").forEach((id) => a.push([id, "fade", 250]));
  const px = 0.9, py = 2.2;
  const chat = shape(s, { name: "Chat", x: px, y: py, w: 5.6, h: 4.6, fill: "0B2417", radius: 6000, line: C.line, lw: 1.25 });
  a.push([chat, "fade", 200]);
  const msgs = [
    "🧾 အရောင်း SAL-000245 · 495,000 ကျပ်",
    "🔧 RPR-000128 iPhone 13 Pro — ပြင်ပြီး",
    "📦 Screen iPhone 11 — လက်ကျန် ၂ ခုပဲ ကျန်",
    "📊 ဒီနေ့ အမြတ် 185,000 ကျပ်",
  ];
  msgs.forEach((m, i) => a.push([shape(s, { x: px + 0.3, y: py + 0.3 + i * 1.05, w: 5.0, h: 0.82, fill: i === 3 ? C.green : C.card, radius: 22000, anchor: "ctr", pad: 0.22,
    text: [[{ t: m, sz: 15, b: i === 3, c: C.white }]] }), "up", 450, 400]));
  const right = [
    ["🔔", "အသိပေး မြန်မာလို", "အရောင်း · ဖုန်းပြင် · Stock · ငွေလွှဲ"],
    ["📅", "နေ့စဉ် Report", "ညတိုင်း ဖုန်းထဲ အလိုလို ရောက်"],
    ["🤖", "AI ကို မေးပါ", "“ဒီလ အမြတ် ဘယ်လောက်လဲ?”"],
  ];
  right.forEach(([ic, t1, t2], i) => a.push([text(s, { x: 7.0, y: 2.35 + i * 1.45, w: 5.5, h: 1.25, pad: 0, lh: 110,
    text: [[{ t: ic + "  ", sz: 24 }, { t: t1, sz: 21, b: true }], { runs: [{ t: t2, sz: 15, c: i === 2 ? C.orangeSoft : C.muted }], before: 4 }] }), "fade", 350]));
}, '<p:push dir="u"/>');

// 7. Call to action
slide((s, a) => {
  background(s, "right");
  const l = logo(s, 5.94, 0.85, 1.45);
  a.push([text(s, { x: 0.5, y: 2.55, w: 12.33, h: 1.2, align: "ctr", anchor: "ctr", pad: 0, text: [[{ t: "အခုပဲ စမ်းသုံးကြည့်ပါ", sz: 44, b: true }]] }), "up", 450, 600]);
  a.push([text(s, { x: 0.5, y: 3.75, w: 12.33, h: 0.6, align: "ctr", pad: 0, text: [[{ t: "ဖုန်းဆိုင် · ဖုန်းပြင်ဆိုင် · Mini Mart", sz: 20, c: C.muted }]] }), "fade"]);
  a.push([shape(s, { x: 3.67, y: 4.6, w: 6.0, h: 1.0, fill: C.orange, radius: 50000, anchor: "ctr", align: "ctr", text: [[{ t: "app.maharpos.shop", sz: 32, b: true, c: C.deep }]] }), "zoom", 450, 600]);
  ["📱 ဖုန်း · Tablet · ကွန်ပျူတာ", "🇲🇲 မြန်မာ / English"].forEach((t, i) => a.push([shape(s, { x: 2.75 + i * 4.1, y: 6.05, w: 3.75, h: 0.6, fill: C.card, radius: 50000, line: C.line, lw: 1, anchor: "ctr", align: "ctr", text: [[{ t, sz: 15, c: C.white }]] }), "up", 300]));
  void l;
}, "<p:fade/>");

// ---------- package parts ----------
const NS_P = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const rels = (list) => XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`).join("")}</Relationships>`;
const emptyTree = `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>`;
const font = (f) => `<a:latin typeface="${f}"/><a:ea typeface="${f}"/><a:cs typeface="${f}"/>`;
const theme = XML + `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Mahar"><a:themeElements><a:clrScheme name="Mahar"><a:dk1><a:srgbClr val="${C.deep}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="${C.ink}"/></a:dk2><a:lt2><a:srgbClr val="${C.cream}"/></a:lt2><a:accent1><a:srgbClr val="${C.green}"/></a:accent1><a:accent2><a:srgbClr val="${C.orange}"/></a:accent2><a:accent3><a:srgbClr val="${C.dark}"/></a:accent3><a:accent4><a:srgbClr val="${C.mint}"/></a:accent4><a:accent5><a:srgbClr val="${C.orangeSoft}"/></a:accent5><a:accent6><a:srgbClr val="${C.card}"/></a:accent6><a:hlink><a:srgbClr val="${C.orange}"/></a:hlink><a:folHlink><a:srgbClr val="${C.mint}"/></a:folHlink></a:clrScheme><a:fontScheme name="Mahar"><a:majorFont>${font("Poppins")}</a:majorFont><a:minorFont>${font("Poppins")}</a:minorFont></a:fontScheme><a:fmtScheme name="Mahar"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
const master = XML + `<p:sldMaster ${NS_P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${C.deep}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${emptyTree}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="3200"/></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`;
const layout = XML + `<p:sldLayout ${NS_P} type="blank" preserve="1"><p:cSld name="Blank">${emptyTree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const presentation = XML + `<p:presentation ${NS_P} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
const types = XML + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
const core = XML + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Mahar POS</dc:title><dc:creator>Mahar POS</dc:creator></cp:coreProperties>`;

const files = [
  ["[Content_Types].xml", types],
  ["_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "../package/2006/relationships/metadata/core-properties".replace("../", ""), "docProps/core.xml"]]).replace("officeDocument/2006/relationships/package/2006/relationships/metadata/core-properties", "package/2006/relationships/metadata/core-properties")],
  ["docProps/core.xml", core],
  ["ppt/presentation.xml", presentation],
  ["ppt/_rels/presentation.xml.rels", rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ...slides.map((_, i) => [`rId${i + 3}`, "slide", `slides/slide${i + 1}.xml`])])],
  ["ppt/slideMasters/slideMaster1.xml", master],
  ["ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]])],
  ["ppt/slideLayouts/slideLayout1.xml", layout],
  ["ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]])],
  ["ppt/theme/theme1.xml", theme],
  ...slides.flatMap((x, i) => [[`ppt/slides/slide${i + 1}.xml`, x], [`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"]])]]),
];

// ---------- zip ----------
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xFFFFFFFF; for (const b of buf) c = crcTable[(c ^ b) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
// 2026-11-02 12:00 in DOS form; a zero date (month 0) makes PowerPoint call the file corrupt.
const DOS_TIME = ((((2026 - 1980) << 9) | (11 << 5) | 2) << 16 | (12 << 11)) >>> 0;
const locals = [], centrals = [];
let offset = 0;
for (const [name, content] of files) {
  const data = Buffer.from(content, "utf8"), comp = zlib.deflateRawSync(data, { level: 9 }), nameBuf = Buffer.from(name, "utf8"), crc = crc32(data);
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(8, 8);
  lh.writeUInt32LE(DOS_TIME, 10); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
  locals.push(lh, nameBuf, comp);
  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(8, 10);
  ch.writeUInt32LE(DOS_TIME, 12); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
  ch.writeUInt32LE(offset, 42);
  centrals.push(ch, nameBuf);
  offset += 30 + nameBuf.length + comp.length;
}
const cd = Buffer.concat(centrals);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
fs.writeFileSync(OUT, Buffer.concat([...locals, cd, end]));
console.log(`${OUT}: ${slides.length} slides, ${fs.statSync(OUT).size} bytes`);
