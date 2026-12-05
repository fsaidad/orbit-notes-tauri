import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// Small, dependency-free rasterizer for the geometric Orbit mark.
const directory = new URL('../src-tauri/icons/', import.meta.url);
mkdirSync(directory, { recursive: true });
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(name, body) {
  const type = Buffer.from(name);
  const header = Buffer.alloc(4);
  header.writeUInt32BE(body.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([type, body])));
  return Buffer.concat([header, type, body, checksum]);
}
function png(size) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  const angle = -Math.PI * 42 / 180;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sums = [0, 0, 0, 0];
      for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
        const px = (x + (sx + .5) / 3) / size * 64 - 32;
        const py = (y + (sy + .5) / 3) / size * 64 - 32;
        const cornerDistance = Math.hypot(Math.max(Math.abs(px) - 19, 0), Math.max(Math.abs(py) - 19, 0));
        if (cornerDistance > 13) continue;
        const ex = px * Math.cos(angle) + py * Math.sin(angle);
        const ey = -px * Math.sin(angle) + py * Math.cos(angle);
        const ring = Math.abs(Math.hypot(px, py) - 17.5) < 1.8;
        const ellipse = Math.abs(Math.hypot(ex / 26, ey / 10) - 1) < .09;
        const color = ring || ellipse ? [255, 255, 255] : [53, 101, 244];
        for (let c = 0; c < 3; c++) sums[c] += color[c];
        sums[3] += 255;
      }
      const offset = y * (size * 4 + 1) + 1 + x * 4;
      for (let c = 0; c < 4; c++) rows[offset + c] = Math.round(sums[c] / 9);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
for (const [size, name] of [[32, '32x32.png'], [128, '128x128.png'], [256, '128x128@2x.png']]) writeFileSync(new URL(name, directory), png(size));
const windowsPng = png(256);
const ico = Buffer.alloc(22);
ico.writeUInt16LE(1, 2); ico.writeUInt16LE(1, 4); ico.writeUInt16LE(1, 10); ico.writeUInt16LE(32, 12);
ico.writeUInt32LE(windowsPng.length, 14); ico.writeUInt32LE(22, 18);
writeFileSync(new URL('icon.ico', directory), Buffer.concat([ico, windowsPng]));
const macPng = png(512);
const icnsHeader = Buffer.alloc(16);
icnsHeader.write('icns'); icnsHeader.writeUInt32BE(macPng.length + 16, 4);
icnsHeader.write('ic09', 8); icnsHeader.writeUInt32BE(macPng.length + 8, 12);
writeFileSync(new URL('icon.icns', directory), Buffer.concat([icnsHeader, macPng]));
console.log('Generated PNG, ICO and ICNS application icons.');
