// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { HEAD, charId, compareIds, isHead } from './charId'

describe('CharId (same as CharIdTest.java)', () => {
  it('bigger counter wins', () => {
    expect(compareIds(charId(2, 'A'), charId(1, 'Z'))).toBeGreaterThan(0)
  })

  it('same counter compares siteId', () => {
    expect(compareIds(charId(1, 'B'), charId(1, 'A'))).toBeGreaterThan(0)
    expect(compareIds(charId(1, 'A'), charId(1, 'B'))).toBeLessThan(0)
  })

  it('equal when counter and siteId are equal', () => {
    expect(compareIds(charId(3, 'A'), charId(3, 'A'))).toBe(0)
  })

  it('HEAD is smaller than every real id', () => {
    expect(compareIds(HEAD, charId(1, ''))).toBeLessThan(0)
    expect(compareIds(HEAD, charId(1, 'A'))).toBeLessThan(0)
    expect(isHead(HEAD)).toBe(true)
    expect(isHead(charId(0, ''))).toBe(true)
    expect(isHead(charId(1, 'A'))).toBe(false)
  })

  it('compares siteIds by UTF-16 code units, like Java String.compareTo', () => {
    // 'Z' (90) < 'a' (97): uppercase before lowercase, no locale rules.
    expect(compareIds(charId(1, 'Z'), charId(1, 'a'))).toBeLessThan(0)
    // A prefix is smaller than the longer string.
    expect(compareIds(charId(1, 'site'), charId(1, 'site1'))).toBeLessThan(0)
  })
})
