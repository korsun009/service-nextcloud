/**
 * SPDX-FileCopyrightText: 2026 Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { FileSource } from '../types.ts'

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useSelectionStore } from './selection.ts'

const first = '/first' as FileSource
const second = '/second' as FileSource
const third = '/third' as FileSource
const fourth = '/fourth' as FileSource
const rows = [first, second, third, fourth].map((source) => ({ source }))

describe('file entry selection', () => {
	beforeEach(() => setActivePinia(createPinia()))

	it('replaces the previous selection on a plain click', () => {
		const store = useSelectionStore()
		store.set([first, second])
		store.selectEntry(rows, third, {})
		expect(store.selected).toEqual([third])
	})

	it('adds and removes individual entries on modified clicks', () => {
		const store = useSelectionStore()
		store.selectEntry(rows, first, {})
		store.selectEntry(rows, third, { additive: true })
		expect(store.selected).toEqual([first, third])
		store.selectEntry(rows, first, { additive: true })
		expect(store.selected).toEqual([third])
	})

	it('selects an inclusive range in either direction and keeps its anchor', () => {
		const store = useSelectionStore()
		store.selectEntry(rows, third, {})
		store.selectEntry(rows, first, { range: true })
		expect(store.selected).toEqual([first, second, third])
		store.selectEntry(rows, fourth, { range: true })
		expect(store.selected).toEqual([third, fourth])
	})

	it('adds a range to the selection that existed before extending it', () => {
		const store = useSelectionStore()
		store.selectEntry(rows, fourth, {})
		store.selectEntry(rows, first, { additive: true })
		store.selectEntry(rows, third, { range: true, additive: true })
		store.selectEntry(rows, second, { range: true, additive: true })
		expect(new Set(store.selected)).toEqual(new Set([first, second, fourth]))
	})

	it('finds the anchor again after sorting and ignores it after a reset', () => {
		const store = useSelectionStore()
		store.selectEntry(rows, first, {})
		const reversed = [...rows].reverse()
		store.selectEntry(reversed, third, { range: true })
		expect(store.selected).toEqual([third, second, first])
		store.reset()
		store.selectEntry(reversed, third, { range: true })
		expect(store.selected).toEqual([third])
	})
})
