const fs = require('fs');
const html = fs.readFileSync('frontend/public/mastersheet.html', 'utf8');
const scripts = [...html.matchAll(/<script(?:[^>]*?)>([\s\S]*?)<\/script>/gi)];
let checked = 0;
for (const match of scripts) {
  const body = match[1] || '';
  if (!body.trim()) continue;
  new Function(body);
  checked += 1;
}
console.log('checked scripts:', checked);
