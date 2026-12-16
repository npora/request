import assert from 'node:assert/strict'
import { checkErrorCodeDocs } from './error-code-docs.mjs'
import { checkApiDocs } from './api-docs.mjs'
import {
  existsSync,
  readFileSync,
  readdirSync
} from 'node:fs'
import {
  dirname,
  join,
  resolve
} from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(
  new URL('../', import.meta.url)
)
const documents = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  ...readdirSync(join(root, 'docs'), { recursive: true })
    .filter(file => file.endsWith('.md'))
    .map(file => join('docs', file))
]
const missing = []

for (const document of documents) {
  const source = readFileSync(
    join(root, document),
    'utf8'
  )
  const links = source.matchAll(
    /(?<!!)\[[^\]]+\]\(([^)]+)\)/g
  )

  for (const match of links) {
    const target = match[1]?.trim()

    if (
      !target ||
      target.startsWith('#') ||
      /^[a-z][a-z\d+\-.]*:/i.test(target)
    ) {
      continue
    }

    const path = decodeURIComponent(
      target.split('#', 1)[0]
    )
    const absolutePath = resolve(
      root,
      dirname(document),
      path
    )

    if (!existsSync(absolutePath)) {
      missing.push(`${document}: ${target}`)
    }
  }
}

assert.deepEqual(
  missing,
  [],
  `Broken documentation links:\n${missing.join('\n')}`
)

console.log(
  `Documentation links passed for ${documents.length} files.`
)

console.log(`Error code documentation matches all ${checkErrorCodeDocs(root)} public codes.`)

const apiCounts = checkApiDocs(root)
console.log(`API documentation matches ${apiCounts.fields} config fields, ${apiCounts.entrypoints} entrypoints, and ${apiCounts.plugins} plugins.`)

const stableMajor = JSON.parse(readFileSync(join(root, 'package.json'))).version.split('.')[0]
assert.ok(readFileSync(join(root, 'README.md'), 'utf8').includes(
  '| `latest` | Current stable ' + stableMajor + '.x |'
), 'Update the stable line and migration guide before release')
assert.ok(readFileSync(join(root, 'docs/migration.md'), 'utf8').includes(
  '# Upgrading to ' + stableMajor + '.x'
))

const security = readFileSync(join(root, 'SECURITY.md'), 'utf8')
const supported = [...security.matchAll(/^\| (\d+\.x) \| Yes \|$/gm)].map(match => match[1])
assert.deepEqual(supported, [stableMajor + '.x'], 'Security policy must match the current major')
assert.ok(security.includes('latest ' + stableMajor + '.x'), 'Update the security maintenance statement')
