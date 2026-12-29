import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const files = (await fs.readdir('profile/cards')).filter((f) => f.endsWith('.svg'));
let validCount = 0;

for (const file of files) {
  const content = await fs.readFile(path.join('profile/cards', file), 'utf8');
  if (!content.startsWith('<svg') || !content.trim().endsWith('</svg>')) {
    throw new Error(`Invalid SVG structure in ${file}`);
  }
  validCount++;
}
console.log(`Validated ${validCount} SVG files successfully.`);

const renderMode = (mode) => `
  <div class="col ${mode}">
    <h2>${mode.toUpperCase()} MODE</h2>
    <img src="/cards/header-${mode}.svg" width="100%" />
    <img src="/cards/about-${mode}.svg" width="100%" />
    <img src="/cards/stack-${mode}.svg" width="100%" />
    <div class="row">
      <img src="/cards/stats-${mode}.svg" width="49%" />
      <img src="/cards/languages-${mode}.svg" width="49%" />
    </div>
    <img src="/cards/streak-${mode}.svg" width="100%" />
    <img src="/cards/achievements-${mode}.svg" width="100%" />
    <img src="/cards/projects-heading-${mode}.svg" width="100%" />
    <div class="row">
      <img src="/cards/project-1-${mode}.svg" width="49%" />
      <img src="/cards/project-2-${mode}.svg" width="49%" />
    </div>
    <div class="row">
      <img src="/cards/project-3-${mode}.svg" width="49%" />
      <img src="/cards/project-4-${mode}.svg" width="49%" />
    </div>
    <div class="row">
      <img src="/cards/project-5-${mode}.svg" width="49%" />
      <img src="/cards/project-6-${mode}.svg" width="49%" />
    </div>
    <div class="row">
      <img src="/cards/link-1-${mode}.svg" width="23%" />
      <img src="/cards/link-2-${mode}.svg" width="23%" />
      <img src="/cards/link-3-${mode}.svg" width="23%" />
      <img src="/cards/link-4-${mode}.svg" width="23%" />
    </div>
    <img src="/cards/footer-${mode}.svg" width="100%" />
  </div>
`;

const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>GitHub Profile Cards Preview</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; display: grid; grid-template-columns: 1fr 1fr; gap: 24px; padding: 24px; background: #8882; }
    .col { max-width: 896px; padding: 20px; border-radius: 12px; display: flex; flex-direction: column; gap: 10px; }
    .col.light { background: #ffffff; color: #1f2328; }
    .col.dark { background: #0d1117; color: #e6edf3; }
    .row { display: flex; justify-content: space-between; gap: 8px; }
    h2 { margin: 0 0 8px; font-size: 14px; letter-spacing: 0.08em; opacity: 0.7; }
  </style>
</head>
<body>
  ${renderMode('light')}
  ${renderMode('dark')}
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return res.end(html);
  }
  if (req.url.startsWith('/cards/')) {
    const filePath = path.join('profile/cards', path.basename(req.url));
    try {
      const svg = await fs.readFile(filePath);
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      return res.end(svg);
    } catch {
      res.writeHead(404);
      return res.end('Not found');
    }
  }
  res.writeHead(404);
  res.end('Not found');
});

server.listen(3000, () => {
  console.log('Preview running at http://localhost:3000');
});