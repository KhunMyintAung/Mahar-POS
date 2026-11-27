
// ---------- hybrid: my slides inside PowerPoint's own blank package ----------
if (process.env.HYBRID) {
  if (process.env.ONLY) slides.splice(0, slides.length, slides[+process.env.ONLY - 1]);
  const path = require("path");
  const base = path.join(__dirname, "base-blank"), dst = process.env.HYBRID;
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(base, dst, { recursive: true });
  fs.rmSync(path.join(dst, "ppt/slides"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dst, "ppt/slides/_rels"), { recursive: true });
  slides.forEach((x, i) => {
    fs.writeFileSync(path.join(dst, `ppt/slides/slide${i + 1}.xml`), x);
    fs.writeFileSync(path.join(dst, `ppt/slides/_rels/slide${i + 1}.xml.rels`), rels([["rId1", "slideLayout", "../slideLayouts/slideLayout7.xml"]]));
  });
  const pres = path.join(dst, "ppt/presentation.xml");
  fs.writeFileSync(pres, fs.readFileSync(pres, "utf8").replace(/<p:sldIdLst>.*<\/p:sldIdLst>/, `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join("")}</p:sldIdLst>`));
  const pr = path.join(dst, "ppt/_rels/presentation.xml.rels");
  fs.writeFileSync(pr, fs.readFileSync(pr, "utf8").replace(/<Relationship Id="rId2" [^>]*slides\/slide1.xml"\/>/, slides.map((_, i) => `<Relationship Id="rIdS${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join("")));
  const ct = path.join(dst, "[Content_Types].xml");
  fs.writeFileSync(ct, fs.readFileSync(ct, "utf8").replace(/<Override PartName="\/ppt\/slides\/slide1.xml"[^>]*\/>/, slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join("")));
  console.log("hybrid dir", dst);
}
