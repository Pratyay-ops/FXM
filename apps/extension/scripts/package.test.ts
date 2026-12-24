import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { packageVersion } from '../src/manifest.ts'
import { buildExtension } from './build.ts'
import { readZip } from './read-zip.ts'

const pkg: unknown = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const LICENSE = readFileSync(new URL('../../../LICENSE', import.meta.url))
const NOTICE = readFileSync(new URL('../NOTICE', import.meta.url), 'utf8')
/** FXM source folders whose modules FXM Connect may bundle. */
const SOURCES = [
  fileURLToPath(new URL('../src', import.meta.url)),
  fileURLToPath(new URL('../../../packages/core/src', import.meta.url)),
  fileURLToPath(new URL('../../../packages/sources/src', import.meta.url)),
].map((source) => `${source}${sep}`)
/** Third-party runtime modules declared in NOTICE for the optional account reader. */
const THIRD_PARTY_MODULES = ['youtubei.js', '@bufbuild/protobuf', 'fflate', 'meriyah']

describe('package.json', () => {
  it('has a version both browsers accept, which the build writes into the manifests', () => {
    expect(packageVersion(pkg)).toMatch(/^\d+(\.\d+){0,3}$/)
  })
})

describe('NOTICE', () => {
  it('attributes FXM Connect and the bundled YouTube Music reader dependencies', () => {
    const text = NOTICE.replace(/\s+/g, ' ')
    expect(text).toContain('Apache License, Version 2.0')
    expect(text).toContain('LICENSE file')
    for (const module of THIRD_PARTY_MODULES) expect(text).toContain(module)
    expect(text).toContain('not affiliated with or endorsed by YouTube, Google, Spotify or Last.fm')
  })
})

describe('the release zips', () => {
  const version = packageVersion(pkg)
  const zips = new Map<string, Map<string, Buffer>>()
  let dist = ''

  // The release build itself, as make extension and the release workflow run it.
  beforeAll(async () => {
    dist = await mkdtemp(join(tmpdir(), 'fxm-connect-build-'))
    await buildExtension({ dev: false, dist, log: () => {} })
    for (const browser of ['chromium', 'firefox']) {
      const zip = await readFile(join(dist, `fxm-connect-${browser}-${version}.zip`))
      zips.set(browser, new Map(readZip(zip).map((entry) => [entry.name, entry.data])))
    }
  }, 120_000)

  afterAll(async () => {
    if (dist) await rm(dist, { recursive: true, force: true })
  })

  const each = (check: (files: Map<string, Buffer>) => void) => () => {
    expect([...zips.keys()]).toEqual(['chromium', 'firefox'])
    for (const files of zips.values()) check(files)
  }

  it(
    "carry the repository's LICENSE and FXM Connect's NOTICE",
    each((files) => {
      expect(files.get('LICENSE')?.equals(LICENSE)).toBe(true)
      expect(files.get('NOTICE')?.toString('utf8')).toBe(NOTICE)
    }),
  )

  it(
    'bundle only FXM source plus the account reader modules attributed in NOTICE',
    each((files) => {
      const scripts = [...files.keys()].filter((name) => name.endsWith('.js'))
      expect(scripts.sort()).toEqual(['background.js', 'content.js', 'options.js'])
      for (const name of scripts) {
        // The bundler marks where each module starts with a source path from the folder it ran
        // in. Its generated runtime is not a third-party dependency; the only external modules
        // are the four packages attributed in NOTICE.
        const modules = [
          ...(files.get(name)?.toString('utf8') ?? '').matchAll(/\/\/#region (\S+)/g),
        ].filter(([, path = '']) => path !== '---')
        expect(modules.length, name).toBeGreaterThan(0)
        for (const [, path = ''] of modules) {
          const resolved = resolve(path)
          const isFxmSource = SOURCES.some((source) => resolved.startsWith(source))
          const isDeclaredDependency = THIRD_PARTY_MODULES.some((module) =>
            resolved.includes(`${sep}node_modules${sep}${module}${sep}`),
          )
          expect(
            isFxmSource || isDeclaredDependency || path === '\\0rolldown/runtime.js',
            `${name}: ${path}`,
          ).toBe(true)
        }
      }
    }),
  )

  it(
    "ship the options page without the development build's parts",
    each((files) => {
      const page = files.get('options.html')?.toString('utf8') ?? ''
      expect(page).toContain('id="spotify-login"')
      expect(page).not.toContain('localhost')
      expect(page).not.toMatch(/\sdata-dev\b/)
      for (const id of ['dev-badge', 'dev-warning', 'localhost-login']) {
        expect(page).not.toContain(`id="${id}"`)
      }
    }),
  )
})
