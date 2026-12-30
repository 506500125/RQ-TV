// cheerio 打包入口：esbuild 打成 Resources/cheerio.bundle.js 后，
// 在 JavaScriptCore 里加载即设置 globalThis.createCheerio，
// 每个 XPTV 源文件开头 `const cheerio = createCheerio()` 拿到的就是它。
// 用 cheerio 的 browser 构建（package.json exports 的 "browser" 条件），
// 不含 Node 版的 loadBuffer/encoding-sniffer/iconv-lite，无 fs/stream 等依赖。
//
// 注意顺序：必须先补 atob 再 require('cheerio')，所以这里用 CommonJS
// 的 require 而不是 ESM import（import 会被提升到文件顶部先执行）。
// 原因：cheerio 依赖的 entities 包在加载时就解码实体表，代码是
//   typeof atob === 'function' ? atob(...) : typeof Buffer.from === ...
// JSC 裸环境没有 atob，而 `typeof Buffer.from` 在 Buffer 未定义时
// 直接抛 ReferenceError（typeof 只对裸标识符安全），bundle 会加载失败。
// 本机 vm 沙箱验证已复现。xptv-shim.js 里也有一份 atob，但加载顺序
// 不该成为前提，所以 bundle 自带这一份垫底。
if (typeof globalThis.atob !== 'function') {
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  globalThis.atob = function atob(input) {
    var clean = String(input).replace(/[^A-Za-z0-9+/=]/g, '');
    var out = '';
    for (var i = 0; i < clean.length; i += 4) {
      var a = B64.indexOf(clean[i]);
      var b = B64.indexOf(clean[i + 1] || '=');
      var c = clean[i + 2] === '=' || clean[i + 2] === undefined ? -1 : B64.indexOf(clean[i + 2]);
      var d = clean[i + 3] === '=' || clean[i + 3] === undefined ? -1 : B64.indexOf(clean[i + 3]);
      if (a < 0 || b < 0) break;
      out += String.fromCharCode((a << 2) | (b >> 4));
      if (c >= 0) out += String.fromCharCode(((b & 0x0f) << 4) | (c >> 2));
      if (d >= 0) out += String.fromCharCode(((c & 0x03) << 6) | d);
    }
    return out;
  };
}

var cheerio = require('cheerio');

globalThis.createCheerio = function createCheerio() {
  return cheerio;
};
