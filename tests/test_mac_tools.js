'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'macbook.json'), 'utf8'));

// 1. Cú pháp mọi thẻ <script> trong index.html và sw.js
const scriptMatches = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
assert.ok(scriptMatches.length >= 2, 'Phải có ít nhất 2 khối <script> trong index.html');
scriptMatches.forEach((m, idx) => {
  new vm.Script(m[1], { filename: `index.html#script-${idx}` });
});
new vm.Script(sw, { filename: 'sw.js' });

// 2. Kiểm tra bảo mật & HTML structure tĩnh
assert.ok(!/<a\b[^>]*>(?:(?!<\/a>)[\s\S])*?<button\b/i.test(html), 'Không được lồng <button> bên trong <a>');
assert.ok(!/target="_blank"\s+rel="noopener"(?!\s+noreferrer)/i.test(html), 'Mọi target="_blank" phải có rel="noopener noreferrer"');
assert.ok(/macprice-app-v3/.test(sw) && /macprice-data-v3/.test(sw), 'sw.js phải bump cache lên v3');

// 3. Nạp khối hàm thuần giữa /* <mac-tools> */ và /* </mac-tools> */ (không phụ thuộc DOM)
const markerMatch = html.match(/\/\*\s*<mac-tools>\s*\*\/([\s\S]*?)\/\*\s*<\/mac-tools>\s*\*\//);
assert.ok(markerMatch, 'Thiếu khối /* <mac-tools> */ ... /* </mac-tools> */ trong index.html');
const ctx = vm.createContext({ URL, Date, Math, Number, String, Array, Object, Set, Map, RegExp, JSON });
vm.runInContext(markerMatch[1], ctx, { filename: 'mac-tools.js' });

const {
  normVi,
  safeHttpUrl,
  parseVndInput,
  sanitizeCustomCaps,
  sanitizeSavedIds,
  effectiveCap,
  parseIsoDayUtc,
  shiftIsoDay,
  filterAndSortListings,
  computeMacChartDomain,
  buildCompareItems,
  listingsToCsv,
} = ctx;

// Test normVi
assert.equal(normVi('Chợ Tốt · Đẹp 99%'), 'cho tot · dep 99%');
assert.equal(normVi('  ĐÃ ĐẶT CỌC  '), 'da dat coc');
assert.equal(normVi(null), '');

// Test safeHttpUrl
assert.equal(safeHttpUrl('https://example.com/mac?a=1'), 'https://example.com/mac?a=1');
assert.equal(safeHttpUrl('http://shop.vn/item'), 'http://shop.vn/item');
assert.equal(safeHttpUrl('javascript:alert(1)'), '');
assert.equal(safeHttpUrl('data:text/html,<script>'), '');
assert.equal(safeHttpUrl('https://example.com/\r\nX-Injected: 1'), '');
assert.equal(safeHttpUrl('https://example.com/\0bad'), '');
assert.equal(safeHttpUrl('not a url'), '');
assert.equal(safeHttpUrl(''), '');
assert.equal(safeHttpUrl(123), '');

// Test parseVndInput
assert.equal(parseVndInput('26,5 triệu'), 26500000);
assert.equal(parseVndInput('26.5tr'), 26500000);
assert.equal(parseVndInput('26tr5'), 26500000);
assert.equal(parseVndInput('500k'), 500000);
assert.equal(parseVndInput('12.500k'), 12500000);
assert.equal(parseVndInput('26.500.000đ'), 26500000);
assert.equal(parseVndInput('26 500 000 vnd'), 26500000);
assert.equal(parseVndInput('32000000'), 32000000);
assert.equal(parseVndInput('26.5'), null, 'Số thập phân thiếu đơn vị phải bị từ chối');
assert.equal(parseVndInput('26,5'), null, 'Số thập phân thiếu đơn vị phải bị từ chối');
assert.equal(parseVndInput('-25tr'), null);
assert.equal(parseVndInput('50k'), null, 'Dưới ngưỡng 100k phải bị từ chối');
assert.equal(parseVndInput('999tr'), null, 'Trên ngưỡng 500tr phải bị từ chối');
assert.equal(parseVndInput(''), null);

// Test sanitizeCustomCaps & prototype safety
const caps = sanitizeCustomCaps(JSON.parse('{"M1P-16-512":28000000,"__proto__":20000000,"constructor":20000000,"bad":-5,"small":500}'));
assert.equal(Object.getPrototypeOf(caps), null);
assert.equal(caps['M1P-16-512'], 28000000);
assert.equal(Object.prototype.hasOwnProperty.call(caps, 'bad'), false);
assert.equal(Object.prototype.hasOwnProperty.call(caps, 'small'), false);
assert.equal(Object.prototype.hasOwnProperty.call(caps, '__proto__'), false);
assert.equal(Object.prototype.hasOwnProperty.call(caps, 'constructor'), false);

// Test sanitizeSavedIds
assert.deepEqual(Array.from(sanitizeSavedIds(['a', 'b', 'a', '', '  c  ', 123, null], 2)), ['a', 'b']);
assert.deepEqual(Array.from(sanitizeSavedIds('not-array')), []);

// Test effectiveCap
assert.equal(effectiveCap({ code: 'M1P', cap: 30000000 }, caps), 30000000);
assert.equal(effectiveCap({ code: 'M1P-16-512', cap: 30000000 }, caps), 28000000);
assert.equal(effectiveCap({ code: 'toString', cap: 25000000 }, {}), 25000000);
assert.equal(effectiveCap({ code: 'ZERO', cap: 0 }, {}), null);
assert.equal(effectiveCap(null, caps), null);

// Test parseIsoDayUtc & shiftIsoDay
assert.equal(parseIsoDayUtc('2026-02-31'), null);
assert.equal(parseIsoDayUtc('bad'), null);
assert.equal(shiftIsoDay('2026-12-24', -14), '2026-12-10');
assert.equal(shiftIsoDay('2026-01-05', -10), '2025-12-26');
assert.equal(shiftIsoDay('2026-02-31', 1), '');

// Test filterAndSortListings (unit + dữ liệu thật macbook.json)
const sampleListings = [
  { id: '1', code: 'M1P-16-512', chip: 'M1 Pro', source: 'Chợ Tốt', cond: 'Đẹp 99%', cpugpu: '16GPU', screen: 14, price: 27000000, last: '2026-12-20' },
  { id: '2', code: 'M1P-16-1TB', chip: 'M1 Pro', source: 'MacShop24h', cond: 'Cũ', cpugpu: '16GPU', screen: 16, price: 25000000, last: '2026-12-23' },
  { id: '3', code: 'ZERO-CAP', chip: 'M2', source: 'MacVN', cond: 'Mới', cpugpu: '10GPU', screen: 15, price: 20000000, last: '2026-12-24' },
];
const sampleByCode = {
  'M1P-16-512': { code: 'M1P-16-512', cap: 30000000 },
  'M1P-16-1TB': { code: 'M1P-16-1TB', cap: 35000000 },
  'ZERO-CAP': { code: 'ZERO-CAP', cap: 0 },
};

// Tìm kiếm không dấu
assert.deepEqual(Array.from(filterAndSortListings(sampleListings, { q: 'cho tot dep' }).map(x => x.id)), ['1']);
// Số đứng riêng "16" không được khớp "16GPU" (chỉ khớp mã/màn hình có số 16 đứng riêng)
assert.deepEqual(Array.from(filterAndSortListings(sampleListings, { q: '16' }).map(x => x.id)), ['2', '1']);
assert.deepEqual(Array.from(filterAndSortListings([
  { id: 'gpu-only', code: 'M3-24-512', chip: 'M3', source: 'MacVN', cond: 'Cũ', cpugpu: '16GPU', screen: 14, price: 29000000, last: '2026-12-23' },
], { q: '16' })), []);
// Lọc shop
assert.deepEqual(Array.from(filterAndSortListings(sampleListings, { source: 'MacShop24h' }).map(x => x.id)), ['2']);
// Sắp xếp discount an toàn với cap=0 (không NaN/Infinity phá thứ tự)
assert.deepEqual(Array.from(filterAndSortListings(sampleListings, { sort: 'discount', byCode: sampleByCode }).map(x => x.id)), ['2', '1', '3']);
// onlyUnderCap bỏ qua cap=0
assert.deepEqual(Array.from(filterAndSortListings(sampleListings, { onlyUnderCap: true, sort: 'discount', byCode: sampleByCode }).map(x => x.id)), ['2', '1']);
// Sắp xếp newest
assert.deepEqual(Array.from(filterAndSortListings(sampleListings, { sort: 'newest' }).map(x => x.id)), ['3', '2', '1']);

// Kiểm thử trên dữ liệu thật data/macbook.json
const realByCode = Object.fromEntries((data.targets || []).map(t => [t.code, t]));
const realHits = filterAndSortListings(data.listings || [], { q: 'cho tot', byCode: realByCode });
assert.ok((data.listings || []).length > 0, 'data/macbook.json phải có listings');
assert.ok(realHits.every(l => normVi([l.code, l.chip, l.source, l.cond, l.cpugpu, l.screen && l.screen + '"', l.seller, l.flag, l.note].join(' ')).includes('cho tot')));
const realDiscounts = filterAndSortListings(data.listings || [], { onlyUnderCap: true, sort: 'discount', byCode: realByCode });
for (let i = 1; i < realDiscounts.length; i++) {
  const prevR = realDiscounts[i - 1].price / realByCode[realDiscounts[i - 1].code].cap;
  const curR = realDiscounts[i].price / realByCode[realDiscounts[i].code].cap;
  assert.ok(prevR <= curR + 1e-12, 'Sort discount trên dữ liệu thật phải tăng dần theo tỷ lệ price/cap');
}

// Test computeMacChartDomain
const domFlat = computeMacChartDomain([25000000, 25000000], 25000000);
assert.ok(domFlat.hi > domFlat.lo && domFlat.capPos === 'in');
const domAbove = computeMacChartDomain([20000000, 22000000], 60000000);
assert.equal(domAbove.capPos, 'above');
assert.ok(domAbove.hi < 30000000, 'cap quá cao không được bóp méo trục Y');
const domBelow = computeMacChartDomain([30000000, 32000000], 10000000);
assert.equal(domBelow.capPos, 'below');
assert.ok(domBelow.lo > 20000000, 'cap quá thấp không được bóp méo trục Y');
assert.equal(computeMacChartDomain([], 30000000), null);

// Test buildCompareItems
const cmp = buildCompareItems(sampleListings, ['1', '2', '3', '999'], sampleByCode, null, 3);
assert.equal(cmp.length, 3);
assert.equal(cmp[0].diff, -3000000);
assert.equal(cmp[0].pct, 10);
assert.equal(cmp[2].cap, null);
assert.equal(cmp[2].diff, null);
assert.equal(buildCompareItems(sampleListings, ['1', '2', '3'], sampleByCode, null, 2).length, 2);
// Tin đã ghim nhưng biến mất không được làm kẹt slot so sánh
assert.deepEqual(
  Array.from(buildCompareItems(sampleListings, ['gone1', 'gone2', 'gone3', '1', '2'], sampleByCode, null, 3).map(x => x.id)),
  ['1', '2']
);
// Static regression guards cho 3 lỗi review PR #1
const renderSearchBlock = html.slice(html.indexOf('function renderSearch('), html.indexOf('// Biểu đồ lịch sử giá'));
assert.ok(!/source\s*:\s*S\.source/.test(renderSearchBlock), 'Tab Tìm kiếm không được âm thầm lọc theo S.source của tab Deal');
const openCompareBlock = html.slice(html.indexOf('function openCompare('), html.indexOf('function openSettings('));
assert.ok(openCompareBlock.includes('S.saved.length > 0') && openCompareBlock.includes('data-cmp-clear'), 'openCompare phải luôn hiện nút xoá khi S.saved.length > 0');
const dlgBmBlock = html.slice(html.indexOf("const bm = e.target.closest('[data-bm]');"), html.indexOf("if (e.target.closest('[data-cap-save]'))"));
assert.ok(!dlgBmBlock.includes('openCfg('), 'Bấm ghim trong dialog không được dựng lại toàn bộ dialog (giữ scrollTop & #capInput)');

// Test listingsToCsv (BOM, CRLF, RFC 4180, formula injection, giữ số âm)
const csv = listingsToCsv([
  {
    code: '=CMD()',
    source: 'Shop "A", B',
    cond: '\t+malicious',
    price: 25000000,
    list: 28000000,
    screen: 14,
    cpugpu: '16GPU',
    battery: 95,
    cycle: 20,
    warranty: 6,
    flag: '@warn',
    last: '2026-12-24',
    url: 'javascript:alert(1)',
  },
], { byCode: { '=CMD()': { code: '=CMD()', cap: 24000000 } } });
assert.ok(csv.startsWith('\uFEFF'), 'CSV phải có BOM UTF-8');
assert.ok(csv.includes('\r\n'), 'CSV phải dùng CRLF');
assert.ok(csv.includes("'=CMD()"), 'Phải chặn formula injection với =');
assert.ok(csv.includes('"Shop ""A"", B"'), 'Phải escape dấu ngoặc kép theo RFC 4180');
assert.ok(csv.includes("'\t+malicious"), 'Phải chặn tab đứng đầu');
assert.ok(csv.includes("'@warn"), 'Phải chặn @ đứng đầu');
assert.ok(csv.includes(',1000000,'), 'Chênh lệch dương phải là số');
assert.ok(!csv.includes('javascript:'), 'URL độc hại phải bị loại khỏi CSV');

const csvNeg = listingsToCsv([
  { code: 'NEG', source: 'S', price: 20000000, last: '2026-12-24', url: 'https://ok.vn/x' },
], { byCode: { NEG: { code: 'NEG', cap: 25000000 } } });
assert.ok(csvNeg.includes(',-5000000,'), 'Chênh lệch âm phải giữ nguyên là số âm, không bị prefix dấu nháy');
assert.ok(csvNeg.includes('https://ok.vn/x'));

console.log(`test_mac_tools.js OK (${data.listings.length} real listings, ${realDiscounts.length} deals)`);
