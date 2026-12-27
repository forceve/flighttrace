import { readFileSync, writeFileSync } from 'node:fs'
const binary = (file) => readFileSync('dist/' + file, 'base64')
const text = (file) => readFileSync('dist/' + file, 'utf8')
let page = text('index.html')
  .replace('./mark.svg', 'data:image/svg+xml;base64,' + binary('mark.svg'))
  .replace(
    /<link rel="stylesheet" crossorigin href="\.\/(assets\/[^"]+)">/,
    (_, file) => '<style>' + text(file) + '</style>',
  )
  .replace(
    /<script type="module" crossorigin src="\.\/(assets\/[^"]+)"><\/script>/,
    (_, file) =>
      '<script type="module">' + text(file).replace(/<\/script/gi, '<\\/script') + '</script>',
  )
  .replace(
    '<div id="app">',
    '<script type="application/octet-stream" id="bundled-atlas">' +
      binary('atlas.bin') +
      '</script><div id="app">',
  )
if (page.includes('crossorigin src=')) throw Error('Unexpected asset reference')
page = page.replace(
  '</body>',
  () => '<script type="text/plain" id="notices">' + text('NOTICE.txt') + '</script></body>',
)
writeFileSync(process.argv[2] || 'standalone.html', page)
