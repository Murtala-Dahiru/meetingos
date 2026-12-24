/** Puts many screenshots on one picture, to look over a whole review at once: node scripts/e2e/contact-sheet.mjs <out.png> <columns> <cell width> <pictures...> */
import sharp from "sharp";
const [out, columns, width, ...files] = process.argv.slice(2);
const [cols, w] = [Number(columns), Number(width)];
const cells = await Promise.all(files.map(async (file) => {
  const { data, info } = await sharp(file).resize({ width: w }).toBuffer({ resolveWithObject: true });
  const height = Math.min(info.height, Math.round(w * 2.2));
  return { input: await sharp(data).extract({ left: 0, top: 0, width: w, height }).toBuffer(), height };
}));
const rows = [];
for (let at = 0; at < cells.length; at += cols) rows.push(cells.slice(at, at + cols));
let top = 0;
const placed = rows.flatMap((row) => {
  const line = row.map((cell, n) => ({ input: cell.input, left: n * (w + 10), top }));
  top += Math.max(...row.map((cell) => cell.height)) + 10;
  return line;
});
await sharp({ create: { width: cols * (w + 10), height: top, channels: 3, background: "#888" } }).composite(placed).png().toFile(out);
