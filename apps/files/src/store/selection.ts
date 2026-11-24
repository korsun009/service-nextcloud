/**
 * SPDX-FileCopyrightText: 2023 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { Node } from '@nextcloud/files'
import type { FileSource, SelectionStore } from '../types.ts'

import { defineStore } from 'pinia'
import Vue from 'vue'
import { takeOpenedFile } from '../utils/fileUtils.ts'

export const useSelectionStore = defineStore('selection', {
	state: () => ({
		selected: [],
		lastSelection: [],
		anchor: null,
	} as SelectionStore),

	actions: {
		/**
		 * Set the selection of fileIds
		 *
		 * @param selection
		 */
		set(selection = [] as FileSource[]) {
			takeOpenedFile()
			Vue.set(this, 'selected', [...new Set(selection)])
		},

		/**
		 * Remember the range anchor by source so it survives a change in sort order.
		 *
		 * @param anchor
		 */
		setAnchor(anchor: FileSource | null = null) {
			Vue.set(this, 'lastSelection', anchor === null ? [] : this.selected)
			Vue.set(this, 'anchor', anchor)
		},

		selectEntry(nodes: readonly Pick<Node, 'source'>[], source: FileSource, { range = false, additive = false }) {
			if (range && this.anchor !== null) {
				const anchorIndex = nodes.findIndex((node) => node.source === this.anchor)
				const index = nodes.findIndex((node) => node.source === source)
				if (anchorIndex >= 0 && index >= 0) {
					const start = Math.min(anchorIndex, index)
					const end = Math.max(anchorIndex, index)
					const sources = nodes.slice(start, end + 1).map((node) => node.source).filter(Boolean) as FileSource[]
					this.set(additive ? [...this.lastSelection, ...sources] : sources)
					return
				}
			}

			if (additive && this.selected.includes(source)) {
				this.set(this.selected.filter((selected) => selected !== source))
			} else {
				this.set(additive ? [...this.selected, source] : [source])
			}
			this.setAnchor(source)
		},

		/**
		 * Reset the selection
		 */
		reset() {
			this.set()
			this.setAnchor()
		},
	},
})
