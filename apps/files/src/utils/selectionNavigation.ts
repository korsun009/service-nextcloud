/*!
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

export const verticalArrows = ['ArrowUp', 'ArrowDown']
export const horizontalArrows = ['ArrowLeft', 'ArrowRight']

export function getArrowSelectionIndex(length: number, selected: readonly number[], key: string, columns: number): number {
	const backwards = key === 'ArrowUp' || key === 'ArrowLeft'
	if (selected.length === 0) {
		return backwards ? length - 1 : 0
	}

	const edge = backwards
		? selected.reduce((first, index) => Math.min(first, index))
		: selected.reduce((last, index) => Math.max(last, index))
	if (horizontalArrows.includes(key)) {
		return Math.min(length - 1, Math.max(0, edge + (backwards ? -1 : 1)))
	}
	if (backwards) {
		return edge >= columns ? edge - columns : edge
	}
	return Math.floor((edge + columns) / columns) * columns < length
		? Math.min(edge + columns, length - 1)
		: edge
}

export function isFileNavigationTarget(target: EventTarget | null): target is HTMLElement {
	return target instanceof HTMLElement && (target === document.body
		|| target.matches('[data-cy-files-list], .files-list__row-name-link')
		|| (target instanceof HTMLInputElement && target.type === 'checkbox' && !!target.closest('[data-cy-files-list-row-fileid]')))
}

export interface SelectionBox {
	left: number
	top: number
	right: number
	bottom: number
}

export function intersectsSelectionBox(selection: SelectionBox, item: SelectionBox): boolean {
	return selection.left < item.right && selection.right > item.left
		&& selection.top < item.bottom && selection.bottom > item.top
}

interface SelectionLayout {
	firstLeft: number
	firstTop: number
	columnStep: number
	columns: number
	width: number
	height: number
}

export function getBoxSelectionIndexes(selection: SelectionBox, count: number, layout: SelectionLayout): number[] {
	const { firstLeft, firstTop, columnStep, columns, width, height } = layout
	const start = Math.max(0, Math.floor((selection.top - firstTop) / height)) * columns
	const end = Math.min(count, Math.ceil((selection.bottom - firstTop) / height) * columns)
	const indexes: number[] = []
	for (let index = start; index < end; index++) {
		const left = firstLeft + (index % columns) * columnStep
		const top = firstTop + Math.floor(index / columns) * height
		if (intersectsSelectionBox(selection, { left, top, right: left + width, bottom: top + height })) {
			indexes.push(index)
		}
	}
	return indexes
}
