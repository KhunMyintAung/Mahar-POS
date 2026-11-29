const fs = require('node:fs');
const path = require('node:path');
// Next.js already installs sharp; use it when Pillow is unavailable on this Windows host.
const sharp = require('sharp');

async function main() {
  const root = path.resolve(__dirname, '..', '..');
  const source = path.join(root, 'public', 'mahar-icon-512.png');
  const out = path.join(root, 'electron', 'assets');
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(source, path.join(out, 'icon.png'));
  const sizes = [16, 32, 48, 64, 128, 256];
  const images = await Promise.all(sizes.map((size) => sharp(source).resize(size, size, { fit: 'contain' }).png().toBuffer()));
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2); // ICO type
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  images.forEach((image, i) => {
    const entry = 6 + i * 16;
    header[entry] = sizes[i] === 256 ? 0 : sizes[i];
    header[entry + 1] = header[entry];
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  fs.writeFileSync(path.join(out, 'icon.ico'), Buffer.concat([header, ...images]));
  console.log('Desktop logo: electron/assets/icon.png and icon.ico (16–256 px).');
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
