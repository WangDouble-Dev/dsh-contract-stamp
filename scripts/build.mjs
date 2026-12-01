import { build } from 'esbuild';
import { mkdir, copyFile, cp, writeFile } from 'node:fs/promises';
await mkdir('lib/assets', { recursive: true });
await build({ entryPoints: ['src/index.mjs'], bundle: true, platform: 'node', format: 'esm', outfile: 'lib/index.js' });
const client = await build({ entryPoints: ['src/client.jsx'], bundle: true, platform: 'browser', format: 'cjs', external: ['react'], minify: true, write: false });
await writeFile('lib/client.js', `window.__ModuleLoader__.load({id:"dsh-contract-stamp",factory:(require)=>{var module={exports:{}};var exports=module.exports;\n${client.outputFiles[0].text}\nreturn module.exports;}});`);
await build({ entryPoints: ['src/app.mjs'], bundle: true, platform: 'browser', format: 'esm', target: 'es2022', minify: true, outfile: 'lib/assets/app.js' });
await copyFile('src/index.html', 'lib/assets/index.html');
await copyFile('src/style.css', 'lib/assets/style.css');
await copyFile('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'lib/assets/pdf.worker.mjs');
for (const folder of ['cmaps', 'standard_fonts', 'wasm']) await cp(`node_modules/pdfjs-dist/${folder}`, `lib/assets/${folder}`, { recursive: true });
await mkdir('lib/licenses', { recursive: true });
for (const [pkg, license] of [['pdfjs-dist', 'LICENSE'], ['pdf-lib', 'LICENSE.md'], ['jszip', 'LICENSE.markdown'], ['@xmldom/xmldom', 'LICENSE'], ['ssf', 'LICENSE'], ['frac', 'LICENSE']]) {
  await copyFile(`node_modules/${pkg}/${license}`, `lib/licenses/${pkg.replaceAll('/', '-')}.txt`);
}
await writeFile('lib/licenses/NOTICE.txt', 'PDF.js © Mozilla Foundation, Apache-2.0. pdf-lib © Andrew Dillon, MIT.\n字体与 WASM 第三方许可随 standard_fonts 和 wasm 目录附带。\n');
console.log('已构建 Host、Client 和本地盖章工作台。');
