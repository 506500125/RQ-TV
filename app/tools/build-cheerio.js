'use strict';
// 把 cheerio 1.2.0 打包成单个 JSC 可运行文件 Resources/cheerio.bundle.js。
// 用法：npm run build:cheerio
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const outfile = path.join(root, 'Resources', 'cheerio.bundle.js');

async function main() {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, 'cheerio-entry.js')],
    bundle: true,
    platform: 'browser', // 走 cheerio exports 的 browser 条件，排除 Node 内置依赖
    format: 'iife',
    target: 'es2020', // iOS/tvOS 15+ 的 JavaScriptCore 均支持
    minify: true,
    charset: 'utf8',
    legalComments: 'none',
    banner: {
      js:
        '// cheerio 1.2.0（browser 构建）单文件打包，供 JavaScriptCore 加载。\n' +
        '// 加载后设置 globalThis.createCheerio = () => cheerio 模块。\n' +
        '// 由 tools/build-cheerio.js 用 esbuild 生成，勿手改；重打：npm run build:cheerio',
    },
    metafile: true,
    outfile,
  });

  const buf = fs.readFileSync(outfile);
  const code = buf.toString('utf8');
  // 自检：在无任何 Node 全局的 vm 沙箱（模拟 JSC 裸环境）里真加载一遍。
  // entities 包加载时就要 atob、且 typeof Buffer.from 会抛错，靠入口垫底；
  // 这一步能拦住以后升级 cheerio 引入的同类问题。
  const vm = require('vm');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'cheerio.bundle.js' });
  const probe = vm.runInContext(
    "createCheerio().load('<ul><li><a href=\"/v/1\">甲</a></li></ul>')('li a').attr('href')",
    sandbox
  );
  if (probe !== '/v/1') {
    console.error('打包失败：裸沙箱加载自检不过，probe=' + probe);
    process.exit(1);
  }
  // 自检：不许残留 Node 内置模块引用
  const bad = code.match(/require\(["'](node:)?(fs|path|stream|util|events|buffer|os|http|https|net|tls|zlib)["']\)|from\s*["']node:/g);
  if (bad) {
    console.error('打包失败：残留 Node 内置引用', bad);
    process.exit(1);
  }
  const inputs = Object.keys(result.metafile.inputs).length;
  console.log(
    'cheerio.bundle.js: ' +
      (buf.length / 1024).toFixed(1) + ' KB（' + buf.length + ' 字节），gzip ' +
      (zlib.gzipSync(buf).length / 1024).toFixed(1) + ' KB，合并 ' + inputs + ' 个模块，无 Node 内置引用'
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
