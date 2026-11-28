// 把 spine-viewer 打包成「双击即可打开」的单文件 HTML（资源全部内联为 data URI）
// 用法（在本仓库根目录）: npm run build:spine
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

// 本仓库结构：源码在 spine-viewer/，产物直接写进 renderer 的 public 目录（随构建复制到 out/renderer）
const root = resolve(process.argv[2] ?? ".");
const appDir = join(root, "spine-viewer");
const outPath = join(root, "src", "renderer", "public", "spine", "SpineViewer.html");

const read = (p) => readFile(join(appDir, p), "utf8");
const readBuf = (p) => readFile(join(appDir, p));

const html = await read("index.html");
const atlasText = await read("assets/Character.atlas");
const jsonText = await read("assets/Character.json");

// 图集里列出的所有贴图页
const pages = atlasText
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => /\.(png|jpe?g|webp)$/i.test(l));

const images = {};
let imageBytes = 0;
for (const name of pages) {
  const buf = await readBuf("assets/" + name);
  imageBytes += buf.length;
  const mime = name.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
  images[name] = `data:${mime};base64,${buf.toString("base64")}`;
}

const assetsObj = { atlas: atlasText, json: jsonText, images };
// 内联到 <script> 里，需要把 "</" 转义，避免提前闭合脚本标签
const assetsScript =
  "window.__BUNDLED_ASSETS = " + JSON.stringify(assetsObj).replace(/<\//g, "<\\/") + ";";

const scripts = [
  "vendor/spine-webgl-4.2.js",
  "js/catalog.js",
  "js/loader.js",
  "js/viewer.js",
  "js/ui.js",
];

let out = html;

// 1) 内联 CSS
const cssText = await read("css/app.css");
out = out.replace(
  /<link rel="stylesheet" href="css\/app\.css" \/>/,
  `<style>\n${cssText}\n</style>`
);

// 2) 内联脚本（保留原顺序）
for (const rel of scripts) {
  const code = await read(rel);
  const tag = `<script src="${rel}"></script>`;
  if (!out.includes(tag)) throw new Error("找不到脚本标签: " + tag);
  out = out.replace(tag, `<script>/* ${rel} */\n${code.replace(/<\/script>/g, "<\\/script>")}\n</script>`);
}

// 3) 资源放最前面（在其它脚本之前定义 window.__BUNDLED_ASSETS）
out = out.replace(
  '<script>/* vendor/spine-webgl-4.2.js */',
  `<script>${assetsScript}</script>\n<script>/* vendor/spine-webgl-4.2.js */`
);

// 4) 顶部加一行构建说明
out = out.replace(
  "<!DOCTYPE html>",
  `<!DOCTYPE html>\n<!-- 单文件版：由 tools/build-single.mjs 生成，资源已内联，双击即可打开 -->`
);

await mkdir(join(root, "dist"), { recursive: true });
await writeFile(outPath, out, "utf8");

const info = await stat(outPath);
console.log(`写入 ${outPath}`);
console.log(`  大小: ${(info.size / 1024 / 1024).toFixed(2)} MB`);
console.log(`  内联脚本: ${scripts.length} 个，贴图页: ${pages.length} 张（原始 ${(imageBytes / 1024 / 1024).toFixed(2)} MB）`);

