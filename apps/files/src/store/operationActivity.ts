/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { OCSResponse } from '@nextcloud/typings/ocs'
import type { FileOperation, FileOperationBatch, FileOperationResult, FileOperationStatus } from '../services/fileOperationBatches.ts'

import { getCurrentUser } from '@nextcloud/auth'
import axios from '@nextcloud/axios'
import { generateOcsUrl } from '@nextcloud/router'
import { getSharingToken } from '@nextcloud/sharing/public'
import { onBeforeUnmount, onMounted, ref, shallowRef, triggerRef } from 'vue'

export interface ServerItem {
	ordinal: number
	source: string
	destination?: string | null
	status: FileOperationStatus
	error?: string | null
}
export interface ServerSummary {
	id: string
	operation: FileOperation
	emptyTrash?: boolean
	total: number
	createdAt: number
	updatedAt: number
	status: 'queued' | 'running' | 'completed'
	counts?: Partial<Record<FileOperationStatus, number>>
	first?: Pick<ServerItem, 'source' | 'destination'>
}

type LocalBatch = FileOperationBatch & { emptyTrash?: boolean }
const local = shallowRef(new Map<string, LocalBatch>())
const recentLimit = 50

/**
 *
 * @param batch Current page-local snapshot
 */
function remember(batch: LocalBatch) {
	local.value.set(batch.id, { ...batch, entries: batch.entries.slice() })
	if (batch.observedFinished) {
		const finished = [...local.value.values()].filter((item) => item.observedFinished).sort((a, b) => b.createdAt - a.createdAt)
		for (const item of finished.slice(recentLimit)) {
			local.value.delete(item.id)
		}
	}
	triggerRef(local)
}

// Browser jobs belong to the lifetime of the Files page, independently of display preferences.
window.addEventListener('file-operation-batch', ((event: CustomEvent<FileOperationBatch>) => remember(event.detail)) as EventListener)
window.addEventListener('file-operation-entry', ((event: CustomEvent<{ id: string, entry: FileOperationResult }>) => {
	const { id, entry } = event.detail
	const batch = local.value.get(id)
	if (batch) {
		batch.entries.splice(entry.ordinal, 1, entry)
		triggerRef(local)
	}
}) as EventListener)
window.addEventListener('files:trash-cleanup', ((event: CustomEvent<{ id: string, createdAt: number, status: FileOperationStatus }>) => {
	const { id, createdAt, status } = event.detail
	remember({
		id,
		requestId: id,
		operation: 'delete',
		emptyTrash: true,
		mode: 'client',
		createdAt,
		observedFinished: status !== 'running',
		entries: [{ ordinal: 0, mode: 'client', source: '', status, updatedAt: Date.now() }],
	})
}) as EventListener)

/**
 *
 */
export function useOperationActivity() {
	const summaries = shallowRef<ServerSummary[]>([])
	const details = shallowRef(new Map<string, ServerItem[]>())
	const detailError = shallowRef(new Set<string>())
	const stale = ref(false)
	const endpoint = generateOcsUrl('apps/files/api/v1/operation-batches')
	const controller = new AbortController()
	const fetching = new Set<string>()
	const expanded = new Set<string>()
	let polling = false
	let timer: ReturnType<typeof setTimeout>

	/**
	 *
	 * @param id Server batch visible to the current account
	 */
	async function fetchDetails(id: string) {
		if (fetching.has(id) || controller.signal.aborted) {
			return
		}
		fetching.add(id)
		try {
			const { data } = await axios.get<OCSResponse<{ entries: ServerItem[] }>>(endpoint + '/' + encodeURIComponent(id), { signal: controller.signal })
			if (!controller.signal.aborted) {
				details.value.set(id, data.ocs.data.entries)
				detailError.value.delete(id)
				triggerRef(details)
				triggerRef(detailError)
			}
		} catch {
			if (!controller.signal.aborted) {
				detailError.value.add(id)
				triggerRef(detailError)
			}
		} finally {
			fetching.delete(id)
		}
	}

	/**
	 *
	 */
	async function refresh() {
		if (polling || controller.signal.aborted || document.hidden || !getCurrentUser() || getSharingToken()) {
			return
		}
		clearTimeout(timer)
		polling = true
		try {
			const { data } = await axios.get<OCSResponse<{ batches: ServerSummary[] }>>(endpoint, { signal: controller.signal })
			if (controller.signal.aborted) {
				return
			}
			const previous = new Map(summaries.value.map((s) => [s.id, s]))
			summaries.value = data.ocs.data.batches
			const live = new Set(summaries.value.map((s) => s.id))
			for (const id of details.value.keys()) {
				if (!live.has(id)) {
					details.value.delete(id)
					detailError.value.delete(id)
				}
			}
			stale.value = false
			// A browser can lose the last poll after the worker has successfully committed.
			const uncertain = new Set([...local.value.values()].flatMap((b) => b.entries.filter((e) => e.status === 'uncertain').map((e) => e.serverBatchId)))
			await Promise.all(summaries.value.filter((s) => (expanded.has(s.id) || uncertain.has(s.id))
				&& (!details.value.has(s.id) || s.status !== 'completed' || previous.get(s.id)?.status !== 'completed' || detailError.value.has(s.id))).map((s) => fetchDetails(s.id)))
		} catch {
			if (!controller.signal.aborted) {
				stale.value = true
			}
		} finally {
			polling = false
			if (!controller.signal.aborted) {
				timer = setTimeout(refresh, summaries.value.some((s) => s.status !== 'completed') ? 3000 : 15000)
			}
		}
	}

	/**
	 *
	 * @param id Server batch visible to the current account
	 * @param open Whether the row is expanded
	 */
	function expand(id: string, open: boolean) {
		if (open) {
			expanded.add(id)
			if (!details.value.has(id) || detailError.value.has(id)) {
				void fetchDetails(id)
			}
		} else {
			expanded.delete(id)
		}
	}

	onMounted(() => {
		document.addEventListener('visibilitychange', refresh)
		window.addEventListener('files:server-trash-updated', refresh)
		void refresh()
	})
	onBeforeUnmount(() => {
		controller.abort()
		document.removeEventListener('visibilitychange', refresh)
		window.removeEventListener('files:server-trash-updated', refresh)
		clearTimeout(timer)
	})
	return { local, summaries, details, detailError, stale, refresh, expand }
}
