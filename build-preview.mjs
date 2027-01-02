import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve('.');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const themeInitJs = fs.readFileSync(path.join(root, 'js/theme-init.js'), 'utf8');

const order = [
  'js/units.js',
  'js/storage.js',
  'js/ui.js',
  'js/mocks.js',
  'js/pencil-math.js',
  'js/pencil-overlay.js',
  'js/pencil-canvas.js',
  'js/ai-grader.js',
  'js/markdown.js',
  'js/card-tutor.js',
  'js/cloud-sync.js',
  'js/mock-view.js',
  'weeks/w1.js',
  'weeks/w2.js',
  'weeks/w3.js',
  'weeks/w4.js',
  'weeks/w5.js',
  'weeks/w6.js',
  'weeks/w7.js',
  'weeks/index.js',
  'js/app.js'
];

const jsParts = order.map((rel) => {
  let src = fs.readFileSync(path.join(root, rel), 'utf8');
  src = src.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '');
  src = src.replace(/^(\s*)export\s+(?=(?:const|let|var|function|async\s+function|class)\b)/gm, '$1');
  return `// ===== ${rel} =====\n${src}`;
});

const bundleJs = `(function() {\n'use strict';\n${jsParts.join('\n\n')}\n})();`;

const standalone = html
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/i, '')
  .replace(/<link rel="manifest"[^>]*>\s*/i, '')
  .replace(/<script src="\.\/js\/theme-init\.js"><\/script>/i, `<script>\n${themeInitJs}\n</script>`)
  .replace(/<link rel="stylesheet" href="\.\/styles\.css" \/>/i, `<style>\n${css}\n</style>`)
  .replace(/<script type="module" src="\.\/js\/app\.js"><\/script>/i, `<script>\n${bundleJs}\n</script>`);

const outPath = process.argv[2] || path.join(root, 'dist', 'elec0137-offline.html');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, standalone, 'utf8');
console.log(`Wrote standalone preview (${standalone.length} bytes) to ${outPath}`);
