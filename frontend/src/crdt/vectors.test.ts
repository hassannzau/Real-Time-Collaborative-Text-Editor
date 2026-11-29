// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { opFromObject } from './opJson'
import type { Op } from './ops'
import { Replica } from './replica'

/**
 * Runs every file in the shared folder test-vectors/ (the same files TestVectorsTest.java uses).
 * Each vector is checked three ways, like in Java: ops in file order, reversed (exercises the
 * pending buffer), and every op applied twice (idempotency).
 */
const VECTORS_DIR = fileURLToPath(new URL('../../../test-vectors', import.meta.url))

interface Vector {
  name: string
  ops: Op[]
  expectedText: string
}

function load(file: string): Vector {
  const raw = JSON.parse(readFileSync(join(VECTORS_DIR, file), 'utf8'))
  return { name: raw.name, ops: (raw.ops as unknown[]).map(opFromObject), expectedText: raw.expectedText }
}

function run(ops: Op[]): string {
  const r = new Replica('test-runner')
  ops.forEach((op) => r.apply(op))
  expect(r.pendingCount, 'pending ops left').toBe(0)
  return r.text()
}

const files = readdirSync(VECTORS_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()

describe('shared test vectors', () => {
  it('at least five vectors exist', () => {
    expect(files.length).toBeGreaterThanOrEqual(5)
  })

  it.each(files)('%s', (file) => {
    const v = load(file)
    expect(run(v.ops), `${v.name} in order`).toBe(v.expectedText)
    expect(run([...v.ops].reverse()), `${v.name} reversed`).toBe(v.expectedText)
    expect(run(v.ops.flatMap((op) => [op, op])), `${v.name} duplicated`).toBe(v.expectedText)
  })
})
