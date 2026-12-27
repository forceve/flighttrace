// Precache only the app's own published assets. Never cache KML or GPX files.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
const files = [
  'index.html',
  'atlas.bin',
  'mark.svg',
  ...readdirSync('dist/assets').map((s) => 'assets/' + s),
]
const hash = createHash('sha256')
for (const file of files) hash.update(readFileSync('dist/' + file))
const version = hash.digest('hex').slice(0, 16)
writeFileSync(
  'dist/sw.js',
  `const cacheName='fr24-web-${version}'
const assets=${JSON.stringify(files)}.map(path=>new URL(path==='index.html'?'./':path,self.registration.scope).href)
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cache=await caches.open(cacheName)
  await cache.addAll(assets.map(url=>new Request(url,{cache:'reload'})))
})()))
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  const keys=await caches.keys()
  await Promise.all(keys.filter(k=>k.startsWith('fr24-web-')&&k!==cacheName).map(k=>caches.delete(k)))
  await self.clients.claim()
})()))
self.addEventListener('fetch',event=>{
  const r=event.request
  if(r.method!=='GET'||!r.url.startsWith(self.registration.scope))return
  const url=new URL(r.url)
  url.search=''
  const path=url.href===self.registration.scope+'index.html'?assets[0]:url.href
  if(!assets.includes(path))return
  event.respondWith(caches.open(cacheName).then(c=>c.match(path)).then(response=>response||fetch(r)))
})`,
)
