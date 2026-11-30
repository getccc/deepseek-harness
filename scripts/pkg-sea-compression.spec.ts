/** Exercise the single-file runtime's bundled filesystem and native addon loader. */

import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import { runInNewContext } from 'node:vm'
import { brotliCompressSync } from 'node:zlib'
import ts from 'typescript'
import { describe, expect, it, vi } from 'vitest'

const require = createRequire(import.meta.url)
const pkgRoot = dirname(require.resolve('@yao-pkg/pkg/package.json'))
const bundle = readFileSync(join(pkgRoot, 'prelude/sea-bootstrap.bundle.js'), 'utf8')

function initializer(source: string, name: string): string {
  const parsed = ts.createSourceFile('prelude.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let expression: string | undefined
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      expression = node.initializer?.getText(parsed)
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  if (expression === undefined) throw new Error(`pkg prelude is missing ${name}`)
  return expression
}

function functionDeclaration(source: string, name: string): string {
  const parsed = ts.createSourceFile('prelude.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
  let text: string | undefined
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) text = node.getText(parsed)
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  if (text === undefined) throw new Error(`pkg prelude is missing ${name}`)
  return text
}

function commonJs(callbacks: Record<string, (exports: object, module: { exports: unknown }) => void>) {
  return () => {
    const exports = {}
    const module: { exports: unknown } = { exports }
    Object.values(callbacks)[0]!(exports, module)
    return module.exports
  }
}

const workerSource: unknown = runInNewContext(`(${initializer(bundle, 'require_worker_bootstrap_string')})()`, { __commonJS: commonJs })
if (typeof workerSource !== 'string') throw new Error('pkg worker bootstrap must be JavaScript text')

interface Provider {
  readFileSync(path: string): Buffer
}

interface MountedSnapshot {
  provider: Provider
  readonly insideSnapshot: (path: string) => boolean
}

function mountSnapshot(
  source: string,
  platform: NodeJS.Platform,
  contents: Buffer = Buffer.alloc(0),
  declaredSize = contents.length,
): MountedSnapshot {
  const archive = brotliCompressSync(contents)
  const manifest = {
    compression: 2,
    entrypoint: '/fixture', directories: {}, symlinks: {},
    offsets: { '/fixture': [0, archive.length] },
    stats: { '/fixture': { size: declaredSize, isFile: true, isDirectory: false } },
  }
  class MemoryProvider {
    mkdirSync(): void {}
  }
  class VirtualFileSystem {
    mount(): void {}
  }
  return runInNewContext(`(${initializer(source, 'require_sea_vfs_setup')})()`, {
    __commonJS: commonJs,
    require_bootstrap_shared: (): unknown => require(join(pkgRoot, 'prelude/bootstrap-shared.js')),
    require: (name: string): object => {
      if (name === 'node:sea') return {
        getAsset: () => JSON.stringify(manifest),
        getRawAsset: () => Uint8Array.from(archive).buffer,
      }
      if (name === 'node:vfs') return { MemoryProvider, VirtualFileSystem }
      throw new Error(`unexpected pkg fixture dependency: ${name}`)
    },
    Buffer,
    process: { env: {}, platform },
  }) as MountedSnapshot
}

describe.each([['main', bundle], ['worker', workerSource]] as const)('pkg compressed assets in %s', (_name, source) => {
  it('reads and caches an empty file', () => {
    const { provider: subject } = mountSnapshot(source, 'linux')
    expect(subject.readFileSync('/fixture')).toEqual(Buffer.alloc(0))
    expect(subject.readFileSync('/fixture')).toEqual(Buffer.alloc(0))
  })

  it('preserves nonempty bytes and isolates cached data from callers', () => {
    const { provider: subject } = mountSnapshot(source, 'linux', Buffer.from('content'))
    const first = subject.readFileSync('/fixture')
    first.fill(0)
    expect(subject.readFileSync('/fixture')).toEqual(Buffer.from('content'))
  })

  it('rejects nonempty output declared as an empty file', () => {
    expect(() => mountSnapshot(source, 'linux', Buffer.from('x'), 0).provider.readFileSync('/fixture'))
      .toThrow('decompressed size does not match stats.size')
  })
})

describe.each([['main', bundle], ['worker', workerSource]] as const)('pkg snapshot paths in %s', (_name, source) => {
  it('recognizes the snapshot mount on any Windows drive', () => {
    const { insideSnapshot } = mountSnapshot(source, 'win32')
    for (const path of ['/snapshot', 'C:\\snapshot\\a', 'V:/snapshot/a', 'D:\\snapshot', 'z:/snapshot\\a']) {
      expect(insideSnapshot(path), path).toBe(true)
    }
    for (const path of ['D:snapshot\\a', 'D:\\snapshot-backup\\a', 'D:\\work\\snapshot\\a', '\\\\server\\snapshot\\a']) {
      expect(insideSnapshot(path), path).toBe(false)
    }
  })

  it('keeps drive-qualified paths outside the POSIX snapshot mount', () => {
    const { insideSnapshot } = mountSnapshot(source, 'linux')
    expect(insideSnapshot('/snapshot/a')).toBe(true)
    expect(insideSnapshot('/snapshot-backup/a')).toBe(false)
    expect(insideSnapshot('D:/snapshot/a')).toBe(false)
  })
})

it('extracts the namespaced D: addon path before passing it to the Windows loader', () => {
  const { insideSnapshot } = mountSnapshot(bundle, 'win32')
  const relative = '@koromix\\koffi-win32-x64\\win32_x64\\koffi.node'
  const filename = win32.join('D:\\snapshot\\node\\node_modules', relative)
  const cache = 'C:\\cache'
  const bytes = Buffer.from('native addon')
  const destination = win32.join(cache, 'pkg', createHash('sha256').update(bytes).digest('hex'))
  const load = vi.fn<(module: object, path: string) => void>()
  const process = { env: { PKG_NATIVE_CACHE_PATH: cache }, dlopen: load }
  const copy = vi.fn()
  const read = vi.fn(() => bytes)
  const install = runInNewContext(`(${functionDeclaration(bundle, 'patchDlopen')})`, {
    process, path: win32, createHash, fs: { readFileSync: read, mkdirSync: vi.fn() }, cpRecursive: copy,
  }) as (check: MountedSnapshot['insideSnapshot']) => void
  install(insideSnapshot)
  const addon = { exports: {} }
  process.dlopen(addon, win32.toNamespacedPath(filename))

  expect(read).toHaveBeenCalledWith(filename)
  expect(copy).toHaveBeenCalledWith('D:\\snapshot\\node\\node_modules\\@koromix', win32.join(destination, '@koromix'))
  expect(load).toHaveBeenCalledWith(addon, win32.join(destination, relative))
})

/** The numeric fields every pkg VirtualStats carries. */
interface NumberStats {
  dev: number
  mode: number
  nlink: number
  uid: number
  gid: number
  rdev: number
  blksize: number
  ino: number
  size: number
  blocks: number
  atimeMs: number
  mtimeMs: number
  ctimeMs: number
  birthtimeMs: number
  isFile(): boolean
  isDirectory(): boolean
}

type Convert = (stats: NumberStats, options?: unknown) => Record<string, unknown> & { isFile(): boolean; isDirectory(): boolean }

function numberStats(): NumberStats {
  return {
    dev: 7, mode: 0o100644, nlink: 1, uid: 501, gid: 20, rdev: 0, blksize: 4096, ino: 9, size: 42, blocks: 1,
    atimeMs: 1_700_000_000_000, mtimeMs: 1_700_000_000_123.5, ctimeMs: 1_700_000_000_456, birthtimeMs: 1_700_000_000_000,
    isFile: () => true, isDirectory: () => false,
  }
}

// The main bundle also embeds the worker bootstrap text, so it carries both copies of the six hooks.
describe.each([['main', bundle, 12], ['worker', workerSource, 6]] as const)('pkg VFS stats in %s', (_name, source, hooks) => {
  const convert = runInNewContext(`(${functionDeclaration(source, 'vfsStatsForOptions')})`, { BigInt, Math }) as Convert

  it('serves BigIntStats fields to bigint callers', () => {
    const stats = convert(numberStats(), { bigint: true })
    expect(stats).toMatchObject({
      dev: 7n, mode: 0o100644n, ino: 9n, size: 42n, mtimeMs: 1_700_000_000_123n, mtimeNs: 1_700_000_000_123_500_000n,
    })
    expect((stats.mode as bigint) & 0o777n).toBe(0o644n)
    expect(stats.isFile()).toBe(true)
    expect(stats.isDirectory()).toBe(false)
  })

  it.each([undefined, {}, 'utf8'])('returns the VFS stats unchanged for options %j', (options) => {
    const stats = numberStats()
    expect(convert(stats, options)).toBe(stats)
  })

  it('routes every path stat hook through the conversion', () => {
    expect(source).not.toMatch(/return vfsResult\.stats;|null, vfsResult\.stats\)/)
    expect(source.match(/vfsStatsForOptions\(vfsResult\.stats, options\)/g)).toHaveLength(hooks)
  })
})
