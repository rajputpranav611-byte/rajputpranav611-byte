import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const config = JSON.parse(await fs.readFile('profile/config.json', 'utf8'));

// Load GitHub data or deterministic sample data
let ghData = null;
let isSample = false;
try {
  ghData = JSON.parse(await fs.readFile('profile/data/github.json', 'utf8'));
} catch {
  isSample = true;
  ghData = buildSampleData();
}

function buildSampleData() {
  const weeks = [];
  const start = new Date('2026-01-04T00:00:00Z');
  for (let w = 0; w < 52; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start.getTime() + (w * 7 + d) * 86400000);
      const seed = (w * 7 + d) * 2654435761;
      const val = ((seed >>> 0) % 100);
      // Create a nice 18-day streak around weeks 34-36
      const inStreak = w >= 34 && w <= 36 && !(w === 34 && d < 2) && !(w === 36 && d > 5);
      const count = inStreak ? (val % 6) + 3 : val < 35 ? 0 : val < 65 ? 1 : val < 85 ? 3 : 6;
      days.push({
        date: dt.toISOString().slice(0, 10),
        contributionCount: count
      });
    }
    weeks.push({ contributionDays: days });
  }
  return {
    stats: { commits: 312, prs: 14, issues: 9, stars: 7, repos: 27, followers: 1 },
    languages: [
      { name: 'JavaScript', size: 42000 },
      { name: 'Python', size: 28000 },
      { name: 'TypeScript', size: 17000 },
      { name: 'HTML', size: 8000 },
      { name: 'CSS', size: 5000 }
    ],
    calendar: { totalContributions: 486, weeks }
  };
}

// Load JetBrains Mono WOFF2 from @fontsource/jetbrains-mono
const fontRegularBuf = await fs.readFile(
  'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2'
);
const fontBoldBuf = await fs.readFile(
  'node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff2'
);

async function embedFonts(text) {
  const uniqueChars = [...new Set([...text, ' ', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '-', ':'])].join('');
  const [subReg, subBold] = await Promise.all([
    subsetFont(fontRegularBuf, uniqueChars, { targetFormat: 'woff2' }),
    subsetFont(fontBoldBuf, uniqueChars, { targetFormat: 'woff2' })
  ]);
  return `
    @font-face {
      font-family: 'JBMono';
      font-style: normal;
      font-weight: 400;
      src: url(data:font/woff2;base64,${subReg.toString('base64')}) format('woff2');
    }
    @font-face {
      font-family: 'JBMono';
      font-style: normal;
      font-weight: 700;
      src: url(data:font/woff2;base64,${subBold.toString('base64')}) format('woff2');
    }
  `;
}

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Color interpolation helper for 7-shade face grid
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function lerpColor(a, b, t) {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const r = Math.round(r1 + (r2 - r1) * t);
  const g = Math.round(g1 + (g2 - g1) * t);
  const bl = Math.round(b1 + (b2 - b1) * t);
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}
function build7Shades(palette) {
  // 0 = empty/bg, 1..7 = light to deep accent
  const s = palette.squares;
  return [
    s[0], // empty
    s[1],
    lerpColor(s[1], s[2], 0.5),
    s[2],
    lerpColor(s[2], s[3], 0.5),
    s[3],
    lerpColor(s[3], s[4], 0.5),
    s[4]
  ];
}

// Read & quantize avatar photo into 40x40 grid (0 = background, 1..7 = face shades)
async function loadFaceGrid() {
  try {
    const meta = await sharp(config.photo).metadata();
    const { leftRatio = 0.34, topRatio = 0.27, sizeRatio = 0.38 } = config.photoCrop || {};
    const cropSize = Math.round(Math.min(meta.width, meta.height) * (sizeRatio * 1.15));
    const left = Math.max(0, Math.min(meta.width - cropSize, Math.round(meta.width * leftRatio)));
    const top = Math.max(0, Math.min(meta.height - cropSize, Math.round(meta.height * topRatio)));

    const { data } = await sharp(config.photo)
      .extract({ left, top, width: cropSize, height: cropSize })
      .resize(40, 40, { fit: 'cover' })
      .grayscale()
      .normalize()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Sample top-left & top-right corners to detect plain wall brightness
    const corners = [data[0], data[1], data[38], data[39], data[40], data[79]];
    const wallAvg = corners.reduce((a, b) => a + b, 0) / corners.length;

    const grid = [];
    for (let y = 0; y < 40; y++) {
      const row = [];
      for (let x = 0; x < 40; x++) {
        const lum = data[y * 40 + x];
        // Treat plain bright background near wall luminance as empty square (0)
        if (lum >= Math.max(175, wallAvg - 22) && (y < 14 || x < 8 || x > 31)) {
          row.push(0);
        } else {
          // Map darkness (255-lum) to 1..7
          const darkness = Math.max(0, Math.min(1, (220 - lum) / 205));
          const shade = Math.max(1, Math.min(7, Math.round(darkness * 6) + 1));
          row.push(shade);
        }
      }
      grid.push(row);
    }
    return grid;
  } catch (err) {
    console.warn(`Could not read ${config.photo} (${err.message}). Using fallback avatar grid.`);
    const grid = [];
    for (let y = 0; y < 40; y++) {
      const row = [];
      for (let x = 0; x < 40; x++) {
        const dx = (x - 19.5) / 13;
        const dy = (y - 19.5) / 15;
        const d = dx * dx + dy * dy;
        row.push(d < 0.85 ? (d < 0.25 ? 6 : 3) : 0);
      }
      grid.push(row);
    }
    return grid;
  }
}

// 5x7 Pixel Font for Header Name
const PIXEL_FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
};

// Simple-icons lookup + clean custom line/glyph fallbacks
const CUSTOM_ICONS = {
  java: 'M8 17c0 1.5 3.5 2 6 2s6-.5 6-2M9 13c0 1.2 2.7 1.8 5 1.8s5-.6 5-1.8M7 9h10l-1 8H8L7 9zm10 1h2a2 2 0 0 1 0 4h-1.5M11 4c0 1.5 2 2 2 3.5M14.5 3.5c0 1.5 2 2 2 3.5',
  langgraph: 'M5 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M15 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M10 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0M9 6h6M7.5 7.8l3.5 7.4M16.5 7.8L13 15.2',
  mcp: 'M4 12a4 4 0 0 1 4-4h2v2H8a2 2 0 0 0 0 4h2v2H8a4 4 0 0 1-4-4zm10-4h2a4 4 0 0 1 0 8h-2v-2h2a2 2 0 0 0 0-4h-2V8zm-5 3h6v2H9v-2z',
  xgboost: 'M4 4l8 8-8 8h3.5l6.2-6.2L19.9 20H20l-8-8 8-8h-3.5l-6.2 6.2L4.1 4H4z',
  linkedin: 'M6.5 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM5 10h3v9H5v-9zm5.5 0h2.8v1.3h.1c.4-.8 1.4-1.5 2.9-1.5 3.1 0 3.7 2 3.7 4.7V19h-3v-4c0-1 0-2.2-1.4-2.2s-1.6 1.1-1.6 2.1V19h-3v-9z',
  gmail: 'M3 6.5A1.5 1.5 0 0 1 4.5 5h15A1.5 1.5 0 0 1 21 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-11zm1.8.5L12 12.2 19.2 7H4.8zm14.7 1.8l-7.5 5.4-7.5-5.4v8.7h15V8.8z',
  vercel: 'M12 4l9.5 16.5h-19L12 4z'
};

function getIconPath(slug) {
  const key = 'si' + slug.charAt(0).toUpperCase() + slug.slice(1);
  if (simpleIcons[key]?.path) return { d: simpleIcons[key].path, stroke: false };
  if (CUSTOM_ICONS[slug]) return { d: CUSTOM_ICONS[slug], stroke: slug === 'java' || slug === 'langgraph' };
  return { d: 'M4 4h16v16H4V4zm3 4h10v2H7V8zm0 4h7v2H7v-2z', stroke: false };
}

function wrapSvg({ width, height, palette, fontCss, extraCss, body, title }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
  <style>
    ${fontCss}
    svg { font-family: 'JBMono', monospace; }
    .card-bg { fill: ${palette.card}; stroke: ${palette.border}; stroke-width: 2; }
    .txt { fill: ${palette.text}; }
    .sec { fill: ${palette.secondary}; }
    ${extraCss}
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after {
        animation: none !important;
        transition: none !important;
        opacity: 1 !important;
        transform: none !important;
      }
    }
  </style>
  <rect class="card-bg" x="1" y="1" width="${width - 2}" height="${height - 2}" rx="16" />
  ${body}
</svg>`;
}

// 1. HEADER CARD (1280x420)
async function renderHeader(mode, faceGrid) {
  const palette = config.colors[mode];
  const shades = build7Shades(palette);
  const w = 1280;
  const h = 420;

  // Left: 40x40 face grid
  const cell = 8;
  const gap = 1.2;
  const faceOriginX = 48;
  const faceOriginY = 30;
  let faceRects = '';

  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      let shadeIdx = faceGrid[y][x];
      // Flip shades between light and dark mode so face contrast stays clear
      if (mode === 'dark' && shadeIdx > 0) {
        shadeIdx = 8 - shadeIdx;
      }
      const fill = shades[shadeIdx];
      const delay = ((x + y) * 0.014).toFixed(3);
      const rx = faceOriginX + x * (cell + gap);
      const ry = faceOriginY + y * (cell + gap);
      faceRects += `<rect class="sq" style="animation-delay:${delay}s" x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${cell}" height="${cell}" rx="2" fill="${fill}" />\n`;
    }
  }

  // Right: 5x7 Pixel font name on contribution grid
  const nameUpper = config.name.toUpperCase().slice(0, 8);
  const cols = nameUpper.length * 6 - 1;
  const rows = 9;
  const nCell = 15;
  const nGap = 4;
  const gridX = 470;
  const gridY = 66;
  let nameSquares = '';

  const nameMask = new Set();
  for (let ci = 0; ci < nameUpper.length; ci++) {
    const glyph = PIXEL_FONT[nameUpper[ci]] || PIXEL_FONT[' '];
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 5; c++) {
        if (glyph[r][c] === '1') {
          nameMask.add(`${ci * 6 + c},${r + 1}`);
        }
      }
    }
  }

  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const x = gridX + c * (nCell + nGap);
      const y = gridY + r * (nCell + nGap);
      const isName = nameMask.has(`${c},${r}`);
      const randShade = palette.squares[((c * 13 + r * 7) % 3)];
      if (isName) {
        const delay = (0.3 + c * 0.035).toFixed(3);
        nameSquares += `<rect class="name-sq" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${nCell}" height="${nCell}" rx="3" fill="${palette.squares[3]}" />\n`;
      } else {
        nameSquares += `<rect class="bg-sq" x="${x}" y="${y}" width="${nCell}" height="${nCell}" rx="3" fill="${randShade}" opacity="0.55" />\n`;
      }
    }
  }

  const text = `${config.name} ${config.role} ${config.location}`;
  const fontCss = await embedFonts(text);
  const extraCss = `
    .sq { animation: popLoop 12s infinite both; transform-box: fill-box; transform-origin: center; }
    .name-sq { animation: nameSweep 12s infinite both; transform-box: fill-box; transform-origin: center; }
    @keyframes popLoop {
      0% { opacity: 0.15; transform: scale(0.6); }
      14%, 85% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0.15; transform: scale(0.6); }
    }
    @keyframes nameSweep {
      0% { opacity: 0.25; fill: ${palette.squares[1]}; transform: scale(0.8); }
      18% { opacity: 1; fill: ${palette.squares[4]}; transform: scale(1.06); }
      28%, 85% { opacity: 1; fill: ${palette.squares[3]}; transform: scale(1); }
      94%, 100% { opacity: 0.25; fill: ${palette.squares[1]}; transform: scale(0.8); }
    }
  `;

  const roleWords = config.role.split(' ');
  let roleLine1 = '';
  let roleLine2 = '';
  for (const w of roleWords) {
    if ((roleLine1 + ' ' + w).trim().length <= 54) {
      roleLine1 = (roleLine1 + ' ' + w).trim();
    } else {
      roleLine2 = (roleLine2 + ' ' + w).trim();
    }
  }

  const body = `
    ${faceRects}
    ${nameSquares}
    <text class="txt" x="${gridX}" y="276" font-size="20" font-weight="700">${esc(roleLine1)}</text>
    ${roleLine2 ? `<text class="txt" x="${gridX}" y="304" font-size="20" font-weight="700">${esc(roleLine2)}</text>` : ''}
    <text class="sec" x="${gridX}" y="338" font-size="17">📍 ${esc(config.location)}  ·  @${esc(config.username)}</text>
    <rect x="${gridX}" y="360" width="760" height="2" fill="${palette.border}" />
    <text class="sec" x="${gridX}" y="388" font-size="15">github.com/${esc(config.username)}  ·  AI &amp; Full-Stack Builder</text>
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: `${config.name} Header` });
}

// 2. ABOUT CARD (git log --graph)
async function renderAbout(mode) {
  const palette = config.colors[mode];
  const w = 1280;
  const h = 320;
  const rows = config.about;

  let textAll = 'git log --graph --oneline (HEAD -> main) ';
  let linesSvg = '';

  rows.forEach((item, i) => {
    const hash = crypto.createHash('sha1').update(item.message).digest('hex').slice(0, 7);
    const y = 105 + i * 52;
    const delay = (0.2 + i * 0.35).toFixed(2);
    const headTag = i === 0 ? ' (HEAD -> main)' : '';
    textAll += `${hash} ${item.message} ${item.date}${headTag} `;

    linesSvg += `
      <g class="commit" style="animation-delay:${delay}s">
        <rect x="64" y="${y - 14}" width="16" height="16" rx="3" fill="${i === 0 ? palette.squares[3] : palette.squares[2]}" />
        <text x="100" y="${y}" font-size="16" font-weight="700" fill="${palette.squares[3]}">${hash}</text>
        ${i === 0 ? `<text x="182" y="${y}" font-size="15" font-weight="700" fill="${palette.squares[4]}">(HEAD -&gt; main)</text>` : ''}
        <text class="txt" x="${i === 0 ? 345 : 185}" y="${y}" font-size="16">${esc(item.message)}</text>
        <text class="sec" x="1220" y="${y}" font-size="14" text-anchor="end">${esc(item.date)}</text>
      </g>
    `;
  });

  const fontCss = await embedFonts(textAll);
  const extraCss = `
    .branch-line {
      stroke-dasharray: 220;
      animation: drawLine 12s infinite both;
    }
    .commit { animation: fadeRow 12s infinite both; }
    @keyframes drawLine {
      0% { stroke-dashoffset: 220; }
      20%, 86% { stroke-dashoffset: 0; }
      95%, 100% { stroke-dashoffset: 220; }
    }
    @keyframes fadeRow {
      0% { opacity: 0; transform: translateX(-8px); }
      15%, 86% { opacity: 1; transform: translateX(0); }
      94%, 100% { opacity: 0; transform: translateX(-8px); }
    }
  `;

  const body = `
    <text class="sec" x="48" y="48" font-size="16" font-weight="700">$ git log --graph --oneline -n 4</text>
    <line class="branch-line" x1="72" y1="98" x2="72" y2="262" stroke="${palette.squares[2]}" stroke-width="3" />
    ${linesSvg}
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'About git log' });
}

// 3. STACK CARD (8 square tiles per row)
async function renderStack(mode) {
  const palette = config.colors[mode];
  const w = 1280;
  const h = 360;
  const tileW = 136;
  const tileH = 112;
  const gap = 14;
  const startX = 48;
  const startY = 82;

  let textAll = 'TECH STACK ';
  let tilesSvg = '';

  config.stack.slice(0, 16).forEach((tool, i) => {
    const col = i % 8;
    const row = Math.floor(i / 8);
    const x = startX + col * (tileW + gap);
    const y = startY + row * (tileH + gap);
    const delay = (i * 0.08).toFixed(2);
    const icon = getIconPath(tool.slug);
    textAll += tool.name + ' ';

    tilesSvg += `
      <g class="tile" style="animation-delay:${delay}s">
        <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="10" fill="${palette.squares[0]}" stroke="${palette.border}" stroke-width="1.5" />
        <g transform="translate(${x + tileW / 2 - 16}, ${y + 20}) scale(1.33)">
          <path d="${icon.d}" ${icon.stroke ? `fill="none" stroke="${palette.squares[3]}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"` : `fill="${palette.squares[3]}"`} />
        </g>
        <text class="txt" x="${x + tileW / 2}" y="${y + 88}" font-size="13" font-weight="700" text-anchor="middle">${esc(tool.name)}</text>
      </g>
    `;
  });

  const fontCss = await embedFonts(textAll);
  const extraCss = `
    .tile { animation: flipIn 12s infinite both; transform-box: fill-box; transform-origin: center; }
    @keyframes flipIn {
      0% { opacity: 0; transform: scaleY(0.1); }
      15%, 86% { opacity: 1; transform: scaleY(1); }
      94%, 100% { opacity: 0; transform: scaleY(0.1); }
    }
  `;

  const body = `
    <text class="sec" x="48" y="48" font-size="16" font-weight="700">TECH STACK (16 TOOLS)</text>
    ${tilesSvg}
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'Tech Stack' });
}

// 4. STATS CARD (half width: 630x340, log scale towers)
async function renderStats(mode) {
  const palette = config.colors[mode];
  const w = 630;
  const h = 340;
  const metrics = [
    { label: 'Commits', val: ghData.stats.commits },
    { label: 'PRs', val: ghData.stats.prs },
    { label: 'Issues', val: ghData.stats.issues },
    { label: 'Stars', val: ghData.stats.stars },
    { label: 'Repos', val: ghData.stats.repos }
  ];

  let textAll = 'GITHUB STATS Sample data ';
  let barsSvg = '';
  const maxBlocks = 10;
  const blockH = 14;
  const blockGap = 4;
  const baseY = 278;

  metrics.forEach((m, i) => {
    textAll += `${m.label} ${m.val} `;
    const blocks = m.val <= 0 ? 1 : Math.min(maxBlocks, Math.max(1, Math.round(Math.log10(m.val + 1) * 3.8)));
    const x = 68 + i * 108;

    for (let b = 0; b < blocks; b++) {
      const y = baseY - b * (blockH + blockGap);
      const shadeIdx = Math.min(4, 1 + Math.floor((b / maxBlocks) * 4));
      const delay = (i * 0.14 + b * 0.06).toFixed(2);
      barsSvg += `<rect class="blk" style="animation-delay:${delay}s" x="${x}" y="${y}" width="56" height="${blockH}" rx="3" fill="${palette.squares[shadeIdx]}" />\n`;
    }

    const topY = baseY - blocks * (blockH + blockGap) - 8;
    barsSvg += `<text class="txt" x="${x + 28}" y="${topY}" font-size="16" font-weight="700" text-anchor="middle">${m.val}</text>`;
    barsSvg += `<text class="sec" x="${x + 28}" y="310" font-size="14" text-anchor="middle">${m.label}</text>`;
  });

  const fontCss = await embedFonts(textAll);
  const extraCss = `
    .blk { animation: dropIn 12s infinite both; }
    @keyframes dropIn {
      0% { opacity: 0; transform: translateY(-24px); }
      18%, 86% { opacity: 1; transform: translateY(0); }
      94%, 100% { opacity: 0; transform: translateY(-24px); }
    }
  `;

  const body = `
    <text class="sec" x="36" y="42" font-size="16" font-weight="700">GITHUB STATS</text>
    ${isSample ? `<text class="sec" x="594" y="42" font-size="12" text-anchor="end">Sample data</text>` : ''}
    ${barsSvg}
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'GitHub Stats' });
}

// 5. LANGUAGES CARD (half width: 630x340, 10x10 grid = 100 squares)
async function renderLanguages(mode) {
  const palette = config.colors[mode];
  const w = 630;
  const h = 340;

  const topLangs = ghData.languages.slice(0, 4);
  const totalSize = topLangs.reduce((s, l) => s + l.size, 0) || 1;
  const entries = topLangs.map((l, idx) => ({
    name: l.name,
    pct: Math.max(1, Math.round((l.size / totalSize) * 100)),
    color: palette.squares[4 - idx]
  }));

  // Normalize to 100 squares
  let diff = 100 - entries.reduce((s, e) => s + e.pct, 0);
  if (entries.length) entries[0].pct += diff;

  const cells = [];
  entries.forEach((e) => {
    for (let k = 0; k < e.pct; k++) cells.push(e.color);
  });
  while (cells.length < 100) cells.push(palette.squares[0]);

  let gridSvg = '';
  const sq = 18;
  const gap = 4;
  for (let r = 0; r < 10; r++) {
    for (let c = 0; c < 10; c++) {
      const idx = r * 10 + c;
      const x = 42 + c * (sq + gap);
      const y = 78 + r * (sq + gap);
      const delay = (idx * 0.015).toFixed(3);
      gridSvg += `<rect class="lsq" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${sq}" height="${sq}" rx="3" fill="${cells[idx]}" />\n`;
    }
  }

  let legendSvg = '';
  let textAll = 'LANGUAGES Sample data ';
  entries.forEach((e, i) => {
    const ly = 110 + i * 48;
    textAll += `${e.name} ${e.pct}% `;
    legendSvg += `
      <rect x="310" y="${ly - 14}" width="16" height="16" rx="3" fill="${e.color}" />
      <text class="txt" x="338" y="${ly}" font-size="16" font-weight="700">${esc(e.name)}</text>
      <text class="sec" x="586" y="${ly}" font-size="15" text-anchor="end">${e.pct}%</text>
    `;
  });

  const fontCss = await embedFonts(textAll);
  const extraCss = `
    .lsq { animation: popSq 12s infinite both; transform-box: fill-box; transform-origin: center; }
    @keyframes popSq {
      0% { opacity: 0.1; transform: scale(0.5); }
      20%, 86% { opacity: 1; transform: scale(1); }
      94%, 100% { opacity: 0.1; transform: scale(0.5); }
    }
  `;

  const body = `
    <text class="sec" x="36" y="42" font-size="16" font-weight="700">LANGUAGES (1% / SQUARE)</text>
    ${isSample ? `<text class="sec" x="594" y="42" font-size="12" text-anchor="end">Sample data</text>` : ''}
    ${gridSvg}
    ${legendSvg}
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'Languages' });
}

// 6. STREAK CARD (1280x280)
async function renderStreak(mode) {
  const palette = config.colors[mode];
  const w = 1280;
  const h = 280;

  const weeks = ghData.calendar.weeks.slice(-52);
  const allDays = weeks.flatMap((wk) => wk.contributionDays);

  // Compute streaks
  let longest = 0, longestStart = '', longestEnd = '';
  let cur = 0, curStart = '';
  let bestIndices = new Set();
  let curIndices = [];

  allDays.forEach((d, idx) => {
    if (d.contributionCount > 0) {
      if (cur === 0) curStart = d.date;
      cur++;
      curIndices.push(idx);
      if (cur > longest) {
        longest = cur;
        longestStart = curStart;
        longestEnd = d.date;
        bestIndices = new Set(curIndices);
      }
    } else {
      cur = 0;
      curIndices = [];
    }
  });

  // Current streak from end
  let currentStreak = 0;
  for (let i = allDays.length - 1; i >= 0; i--) {
    if (allDays[i].contributionCount > 0) currentStreak++;
    else if (i < allDays.length - 1) break;
  }

  let graphSvg = '';
  const cell = 13;
  const gap = 3;
  let dayIdx = 0;
  let streakStep = 0;

  weeks.forEach((wk, wi) => {
    wk.contributionDays.forEach((d, di) => {
      const x = 48 + wi * (cell + gap);
      const y = 82 + di * (cell + gap);
      const cnt = d.contributionCount;
      const shade = cnt === 0 ? 0 : cnt < 2 ? 1 : cnt < 4 ? 2 : cnt < 7 ? 3 : 4;
      const isBest = bestIndices.has(dayIdx);
      if (isBest) {
        const delay = (0.3 + streakStep * 0.05).toFixed(2);
        streakStep++;
        graphSvg += `<rect class="streak-sq" style="animation-delay:${delay}s" x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${palette.squares[4]}" />\n`;
      } else {
        graphSvg += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" fill="${palette.squares[shade]}" />\n`;
      }
      dayIdx++;
    });
  });

  const totalContribs = ghData.calendar.totalContributions;
  const textAll = `CONTRIBUTION STREAK Total ${totalContribs} Current ${currentStreak} days Longest ${longest} days ${longestStart} ${longestEnd} Sample data`;
  const fontCss = await embedFonts(textAll);
  const extraCss = `
    .streak-sq { animation: pulseStreak 12s infinite both; transform-box: fill-box; transform-origin: center; }
    @keyframes pulseStreak {
      0% { opacity: 0.25; transform: scale(0.7); }
      20%, 86% { opacity: 1; transform: scale(1.08); }
      94%, 100% { opacity: 0.25; transform: scale(0.7); }
    }
  `;

  const body = `
    <text class="sec" x="48" y="46" font-size="16" font-weight="700">CONTRIBUTION STREAK</text>
    ${isSample ? `<text class="sec" x="1232" y="46" font-size="12" text-anchor="end">Sample data</text>` : ''}
    ${graphSvg}
    <g transform="translate(915, 86)">
      <text class="sec" x="0" y="14" font-size="14">TOTAL CONTRIBUTIONS</text>
      <text class="txt" x="0" y="44" font-size="28" font-weight="700">${totalContribs}</text>
      <text class="sec" x="0" y="84" font-size="14">CURRENT STREAK</text>
      <text class="txt" x="0" y="112" font-size="24" font-weight="700">${currentStreak} days</text>
      <text class="sec" x="175" y="84" font-size="14">LONGEST STREAK</text>
      <text x="175" y="112" font-size="24" font-weight="700" fill="${palette.squares[3]}">${longest} days</text>
      <text class="sec" x="175" y="134" font-size="11">${longestStart} → ${longestEnd}</text>
    </g>
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'Contribution Streak' });
}

// 7. ACHIEVEMENTS & HACKERRANK ORCHESTRATE CARD (1280x390)
async function renderAchievements(mode) {
  const palette = config.colors[mode];
  const w = 1280;
  const h = 390;

  let textAll = 'ACHIEVEMENTS & HACKERRANK ORCHESTRATE ';
  let leftList = '';
  config.achievements.items.forEach((item, i) => {
    const y = 96 + i * 38;
    const delay = (0.1 + i * 0.1).toFixed(2);
    textAll += item + ' ';
    leftList += `
      <g class="ach" style="animation-delay:${delay}s">
        <rect x="48" y="${y - 13}" width="14" height="14" rx="3" fill="${palette.squares[3]}" />
        <text class="txt" x="74" y="${y}" font-size="15">${esc(item)}</text>
      </g>
    `;
  });

  let hrRows = '';
  config.achievements.hackerrank.forEach((hr, i) => {
    const y = 128 + i * 76;
    textAll += `${hr.month} ${hr.rank} ${hr.percentile} `;
    let sqs = '';
    for (let s = 0; s < 10; s++) {
      const filled = s < hr.fill;
      const delay = (0.2 + i * 0.2 + s * 0.04).toFixed(2);
      sqs += `<rect class="ach" style="animation-delay:${delay}s" x="${810 + s * 22}" y="${y + 12}" width="18" height="18" rx="3" fill="${filled ? palette.squares[3] : palette.squares[0]}" />\n`;
    }
    hrRows += `
      <text class="txt" x="810" y="${y}" font-size="15" font-weight="700">${esc(hr.month)} · ${esc(hr.rank)}</text>
      <text class="sec" x="1224" y="${y}" font-size="14" text-anchor="end">${esc(hr.percentile)}</text>
      ${sqs}
    `;
  });

  const fontCss = await embedFonts(textAll);
  const extraCss = `
    .ach { animation: achPop 12s infinite both; }
    @keyframes achPop {
      0% { opacity: 0.15; transform: translateX(-6px); }
      18%, 86% { opacity: 1; transform: translateX(0); }
      94%, 100% { opacity: 0.15; transform: translateX(-6px); }
    }
  `;

  const body = `
    <text class="sec" x="48" y="48" font-size="16" font-weight="700">ACHIEVEMENTS &amp; CERTIFICATIONS</text>
    ${leftList}
    <rect x="780" y="72" width="464" height="284" rx="12" fill="${palette.squares[0]}" opacity="0.45" stroke="${palette.border}" />
    <text class="sec" x="810" y="96" font-size="14" font-weight="700">HACKERRANK ORCHESTRATE</text>
    ${hrRows}
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'Achievements' });
}

// 8. PROJECTS HEADING & INDIVIDUAL CARDS
async function renderProjectsHeading(mode) {
  const palette = config.colors[mode];
  const w = 1280;
  const h = 68;
  const textAll = 'FEATURED PROJECTS';
  const fontCss = await embedFonts(textAll);
  let squares = '';
  for (let i = 0; i < 12; i++) {
    squares += `<rect class="psq" style="animation-delay:${(i * 0.06).toFixed(2)}s" x="${1040 + i * 16}" y="27" width="12" height="12" rx="2" fill="${palette.squares[1 + (i % 4)]}" />`;
  }
  const extraCss = `.psq { animation: fadeP 12s infinite both; } @keyframes fadeP { 0%{opacity:.2} 20%,86%{opacity:1} 95%,100%{opacity:.2} }`;
  const body = `
    <text class="sec" x="48" y="40" font-size="16" font-weight="700">FEATURED PROJECTS</text>
    ${squares}
  `;
  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'Featured Projects' });
}

async function renderProjectCard(mode, proj, idx) {
  const palette = config.colors[mode];
  const w = 630;
  const h = 220;
  const words = proj.description.split(' ');
  const line1 = words.slice(0, 8).join(' ');
  const line2 = words.slice(8).join(' ');
  const textAll = `${proj.name} ${proj.description} ${proj.language} ${proj.tags.join(' ')} ↗`;
  const fontCss = await embedFonts(textAll);

  let tagsSvg = '';
  let tx = 36;
  proj.tags.forEach((tag) => {
    const tw = tag.length * 9 + 20;
    tagsSvg += `
      <rect x="${tx}" y="160" width="${tw}" height="28" rx="6" fill="${palette.squares[0]}" stroke="${palette.border}" />
      <text class="sec" x="${tx + tw / 2}" y="179" font-size="13" text-anchor="middle">${esc(tag)}</text>
    `;
    tx += tw + 10;
  });

  const extraCss = `
    .pdot { animation: pulseD 12s infinite both; animation-delay: ${(idx * 0.15).toFixed(2)}s; }
    @keyframes pulseD { 0%{opacity:.3} 20%,86%{opacity:1} 95%,100%{opacity:.3} }
  `;

  const body = `
    <rect class="pdot" x="36" y="34" width="14" height="14" rx="3" fill="${palette.squares[3]}" />
    <text class="txt" x="62" y="47" font-size="20" font-weight="700">${esc(proj.name)}</text>
    <text class="sec" x="594" y="47" font-size="14" text-anchor="end">${esc(proj.language)} ↗</text>
    <text class="sec" x="36" y="92" font-size="15">${esc(line1)}</text>
    <text class="sec" x="36" y="116" font-size="15">${esc(line2)}</text>
    ${tagsSvg}
  `;

  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: proj.name });
}

// 9. LINK BUTTONS (305x88)
async function renderLinkCard(mode, link, idx) {
  const palette = config.colors[mode];
  const w = 305;
  const h = 88;
  const icon = getIconPath(link.slug);
  const fontCss = await embedFonts(link.label + ' ↗');
  const extraCss = `
    .lbtn { animation: btnPop 12s infinite both; animation-delay: ${(idx * 0.12).toFixed(2)}s; }
    @keyframes btnPop { 0%{opacity:.4} 20%,86%{opacity:1} 95%,100%{opacity:.4} }
  `;
  const body = `
    <g class="lbtn">
      <g transform="translate(32, 30) scale(1.15)">
        <path d="${icon.d}" fill="${palette.squares[3]}" />
      </g>
      <text class="txt" x="78" y="51" font-size="20" font-weight="700">${esc(link.label)}</text>
      <text class="sec" x="275" y="51" font-size="18" text-anchor="end">↗</text>
    </g>
  `;
  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: link.label });
}

// 10. FOOTER CARD (1280x96)
async function renderFooter(mode) {
  const palette = config.colors[mode];
  const w = 1280;
  const h = 96;
  const textAll = '$ git push origin main Everything up-to-date';
  const fontCss = await embedFonts(textAll);

  let barSvg = '';
  for (let i = 0; i < 24; i++) {
    const delay = (0.2 + i * 0.05).toFixed(2);
    barSvg += `<rect class="fsq" style="animation-delay:${delay}s" x="${360 + i * 20}" y="40" width="14" height="14" rx="2.5" fill="${palette.squares[1 + (i % 4)]}" />\n`;
  }

  const extraCss = `
    .fsq { animation: fillBar 12s infinite both; }
    .done { animation: doneTxt 12s infinite both; }
    @keyframes fillBar { 0%{opacity:.15} 25%,86%{opacity:1} 94%,100%{opacity:.15} }
    @keyframes doneTxt { 0%,18%{opacity:0} 28%,86%{opacity:1} 94%,100%{opacity:0} }
  `;

  const body = `
    <text class="txt" x="48" y="54" font-size="16" font-weight="700">$ git push origin main</text>
    ${barSvg}
    <text class="done sec" x="1232" y="54" font-size="16" text-anchor="end">Everything up-to-date</text>
  `;
  return wrapSvg({ width: w, height: h, palette, fontCss, extraCss, body, title: 'git push footer' });
}

// Render all cards in light & dark
await fs.mkdir('profile/cards', { recursive: true });
const faceGrid = await loadFaceGrid();

for (const mode of ['light', 'dark']) {
  await fs.writeFile(`profile/cards/header-${mode}.svg`, await renderHeader(mode, faceGrid));
  await fs.writeFile(`profile/cards/about-${mode}.svg`, await renderAbout(mode));
  await fs.writeFile(`profile/cards/stack-${mode}.svg`, await renderStack(mode));
  await fs.writeFile(`profile/cards/stats-${mode}.svg`, await renderStats(mode));
  await fs.writeFile(`profile/cards/languages-${mode}.svg`, await renderLanguages(mode));
  await fs.writeFile(`profile/cards/streak-${mode}.svg`, await renderStreak(mode));
  await fs.writeFile(`profile/cards/achievements-${mode}.svg`, await renderAchievements(mode));
  await fs.writeFile(`profile/cards/projects-heading-${mode}.svg`, await renderProjectsHeading(mode));

  for (let i = 0; i < config.projects.length; i++) {
    await fs.writeFile(
      `profile/cards/project-${i + 1}-${mode}.svg`,
      await renderProjectCard(mode, config.projects[i], i)
    );
  }
  for (let i = 0; i < config.links.length; i++) {
    await fs.writeFile(
      `profile/cards/link-${i + 1}-${mode}.svg`,
      await renderLinkCard(mode, config.links[i], i)
    );
  }
  await fs.writeFile(`profile/cards/footer-${mode}.svg`, await renderFooter(mode));
}

// Generate README.md with <picture> prefers-color-scheme
function pic(name, alt, width = '100%') {
  return `<img src="profile/cards/${name}-light.svg" alt="${esc(alt)}" width="${width}">`;
}

const projectPairs = [];
for (let i = 0; i < config.projects.length; i += 2) {
  const left = `<a href="${config.projects[i].url}">${pic(`project-${i + 1}`, config.projects[i].name, '49%')}</a>`;
  const right = config.projects[i + 1]
    ? `<a href="${config.projects[i + 1].url}">${pic(`project-${i + 2}`, config.projects[i + 1].name, '49%')}</a>`
    : '';
  projectPairs.push(`<p align="center">\n  ${left}\n  ${right}\n</p>`);
}

const linkButtons = config.links
  .map((l, i) => `<a href="${l.url}">${pic(`link-${i + 1}`, l.label, '23%')}</a>`)
  .join('\n  ');

const readme = `<div align="center">

${pic('header', `${config.name} - ${config.role}`, '100%')}

${pic('about', 'About Me - git log', '100%')}

${pic('stack', 'Tech Stack', '100%')}

<p align="center">
  ${pic('stats', 'GitHub Stats', '49%')}
  ${pic('languages', 'Top Languages', '49%')}
</p>

${pic('streak', 'Contribution Streak', '100%')}

${pic('achievements', 'Achievements and HackerRank Orchestrate', '100%')}

${pic('projects-heading', 'Featured Projects', '100%')}

${projectPairs.join('\n\n')}

<p align="center">
  ${linkButtons}
</p>

${pic('footer', 'git push origin main - Everything up-to-date', '100%')}

</div>
`;

await fs.writeFile('README.md', readme);
console.log('Rendered all light/dark SVG cards to profile/cards/ and updated README.md');