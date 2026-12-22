import { build as buildApp } from 'vite'
import { build as bundle } from 'esbuild'
import { readFile, readdir, mkdir, writeFile, rm, cp } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { extname } from 'node:path'

const client = '.sites-runtime/build'
await buildApp({build:{outDir:client, emptyOutDir:true}})
const types = {'.webp':'image/webp','.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8'}
const assets={}
for (const name of await readdir(client)) {
  const mime = types[extname(name)]
  if(!mime) throw new Error('Unsupported asset: '+name)
  const data = await readFile(client+'/'+name)
  assets['/'+name]=[mime,gzipSync(data,{level:9}).toString('base64')]
}
await writeFile('.sites-runtime/assets.json', JSON.stringify(assets))
await rm('dist',{recursive:true,force:true})
await mkdir('dist/server',{recursive:true})
await bundle({ entryPoints:['worker/index.js'], bundle:true, platform:'browser',format:'esm',
  banner:{ js:'/*'+(await readFile('node_modules/bcryptjs/index.js','utf8')).split('*/')[0].slice(2)+'*/' },
  target:'es2022', outfile:'dist/server/index.js',legalComments:'none',minify:true})
// GitHub checkouts contain no project identity. Copy only an explicit hosting manifest.
try {
  await mkdir('dist/.openai',{recursive:true})
  await cp('.openai/hosting.json','dist/.openai/hosting.json')
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}
console.log('Packaged',Object.keys(assets).length,'assets and API worker')
