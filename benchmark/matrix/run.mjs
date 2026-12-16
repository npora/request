import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root, measurementMetadata, hashFile } from '../provenance.mjs'

const cwd = fileURLToPath(new URL('.', import.meta.url))
const out = join(root, '.artifacts', 'matrix', String(Date.now()))
mkdirSync(out, { recursive: true })
function run(command, ...args) {
  execFileSync(command, args, { cwd, stdio: 'inherit' })
}
const registry = process.argv.includes('--registry')
const spec = '@npora/request@' + measurementMetadata().package.version
const [{ filename }] = JSON.parse(execFileSync('npm', [
  'pack', ...(registry ? [spec] : []), '--ignore-scripts', '--json', '--pack-destination', out,
], { cwd: root, encoding: 'utf8' }))
const tarball = join(out, filename)
run('npm', 'ci', '--ignore-scripts', '--no-fund')
run('npm', 'audit', '--audit-level', 'high')
run('npm', 'install', '--no-save', '--ignore-scripts', '--no-fund', tarball)
if (registry) {
  execFileSync('diff', ['-qr', join(root,'dist'), join(cwd,'node_modules/@npora/request/dist')])
}
const info = {
  source: registry ? spec : 'local',
  ...measurementMetadata(),
  measuredAt: new Date().toISOString(),
  tarballSha256: hashFile(tarball),
  fixtureSha256: hashFile(join(cwd, 'package-lock.json')),
}
writeFileSync(join(out, 'metadata.json'), JSON.stringify(info, null, 2))
console.log('Report directory:', out)
for (const script of ['compare', 'size', 'browser']) run(process.execPath, script + '.mjs')
for (const file of ['http.json', 'size.json', 'browser.json']) {
  renameSync(join(cwd, file), join(out, file))
}
