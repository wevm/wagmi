import { expect, test } from 'vitest'

import { deepEqual } from './deepEqual.js'

test('compares primitive values', () => {
  expect(deepEqual(true, true)).toBe(true)
  expect(deepEqual(true, false)).toBe(false)

  expect(deepEqual(1, 1)).toBe(true)
  expect(deepEqual(1, 2)).toBe(false)

  expect(deepEqual('zustand', 'zustand')).toBe(true)
  expect(deepEqual('zustand', 'redux')).toBe(false)
})

test('compares objects', () => {
  expect(deepEqual({ foo: 'bar', asd: 123 }, { foo: 'bar', asd: 123 })).toBe(
    true,
  )

  expect(
    deepEqual({ foo: 'bar', asd: 123 }, { foo: 'bar', foobar: true }),
  ).toBe(false)

  expect(
    deepEqual({ foo: 'bar', asd: 123 }, { foo: 'bar', asd: 123, foobar: true }),
  ).toBe(false)
})

test('compares arrays', () => {
  expect(deepEqual([1, 2, 3], [1, 2, 3])).toBe(true)

  expect(deepEqual([1, 2, 3], [2, 3, 4])).toBe(false)

  expect(
    deepEqual([{ foo: 'bar' }, { asd: 123 }], [{ foo: 'bar' }, { asd: 123 }]),
  ).toBe(true)

  expect(deepEqual([{ foo: 'bar' }], [{ foo: 'bar', asd: 123 }])).toBe(false)
})

test('compares maps', () => {
  expect(deepEqual(new Map([['a', 1]]), new Map([['a', 1]]))).toBe(true)
  expect(deepEqual(new Map([['a', 1]]), new Map([['b', 2]]))).toBe(false)
  expect(deepEqual(new Map([['a', 1]]), new Map())).toBe(false)
  expect(
    deepEqual(new Map([['a', undefined]]), new Map([['b', undefined]])),
  ).toBe(false)
  expect(
    deepEqual(
      new Map<string, unknown>([
        ['a', { x: 1 }],
        ['b', 2],
      ]),
      new Map<string, unknown>([
        ['b', 2],
        ['a', { x: 1 }],
      ]),
    ),
  ).toBe(true)
})

test('compares sets', () => {
  expect(deepEqual(new Set([1, 2]), new Set([2, 1]))).toBe(true)
  expect(deepEqual(new Set([1]), new Set([2]))).toBe(false)
  expect(deepEqual(new Set([1]), new Set())).toBe(false)
})
