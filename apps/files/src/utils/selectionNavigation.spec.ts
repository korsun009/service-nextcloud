/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { describe, expect, it } from 'vitest'
import { getArrowSelectionIndex, getBoxSelectionIndexes, intersectsSelectionBox } from './selectionNavigation.ts'

describe('arrow selection', () => {
	it('starts at the first or last item without a selection', () => {
		expect(getArrowSelectionIndex(12, [], 'ArrowDown', 1)).toBe(0)
		expect(getArrowSelectionIndex(12, [], 'ArrowUp', 1)).toBe(11)
	})

	it('starts at the appropriate edge of a disjoint selection in display order', () => {
		expect(getArrowSelectionIndex(9, [6, 2, 4], 'ArrowDown', 1)).toBe(7)
		expect(getArrowSelectionIndex(9, [6, 2, 4], 'ArrowUp', 1)).toBe(1)
	})

	it('collapses the selection at the start or end of a list', () => {
		expect(getArrowSelectionIndex(8, [3, 7], 'ArrowDown', 1)).toBe(7)
		expect(getArrowSelectionIndex(8, [0, 4], 'ArrowUp', 1)).toBe(0)
	})

	it('moves vertically by a row and horizontally by one in the grid', () => {
		expect(getArrowSelectionIndex(12, [3], 'ArrowDown', 4)).toBe(7)
		expect(getArrowSelectionIndex(12, [7], 'ArrowUp', 4)).toBe(3)
		expect(getArrowSelectionIndex(12, [7], 'ArrowLeft', 4)).toBe(6)
		expect(getArrowSelectionIndex(12, [7], 'ArrowRight', 4)).toBe(8)
	})

	it('keeps the last grid row reachable when it contains fewer items', () => {
		expect(getArrowSelectionIndex(10, [7], 'ArrowDown', 4)).toBe(9)
		expect(getArrowSelectionIndex(10, [9], 'ArrowDown', 4)).toBe(9)
	})
})

describe('selection rectangle', () => {
	it('requires actual overlap and excludes a grid gap', () => {
		const item = { left: 10, top: 20, right: 30, bottom: 40 }
		expect(intersectsSelectionBox({ left: 0, top: 30, right: 15, bottom: 50 }, item)).toBe(true)
		expect(intersectsSelectionBox({ left: 30, top: 30, right: 35, bottom: 50 }, item)).toBe(false)
		expect(intersectsSelectionBox({ left: 10, top: 41, right: 30, bottom: 50 }, item)).toBe(false)
	})

	it('selects the same columns across rows, including a partial last row', () => {
		const layout = { firstLeft: 5, firstTop: 10, columnStep: 30, columns: 3, width: 20, height: 40 }
		expect(getBoxSelectionIndexes({ left: 30, top: 12, right: 60, bottom: 140 }, 7, layout)).toEqual([1, 4])
		expect(getBoxSelectionIndexes({ left: 25, top: 12, right: 35, bottom: 140 }, 7, layout)).toEqual([])
	})

	it('uses visual placement in a right-to-left grid', () => {
		const layout = { firstLeft: 65, firstTop: 10, columnStep: -30, columns: 3, width: 20, height: 40 }
		expect(getBoxSelectionIndexes({ left: 5, top: 12, right: 22, bottom: 52 }, 6, layout)).toEqual([2, 5])
	})
})
