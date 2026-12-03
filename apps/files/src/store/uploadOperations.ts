/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { SessionCommand } from '../services/fileOperationBatches.ts'
import { davResource } from '../services/fileOperationBatches.ts'
import type { Upload, Uploader } from '@nextcloud/upload'

import { UploadStatus } from '@nextcloud/upload'
import { computed, effectScope, reactive, shallowRef } from 'vue'

type UploadSource = Pick<Uploader, 'queue' | 'addNotifier' | 'eta'>

export interface UploadRetrySource {
	source: string
	file: File
}

interface UploadOperation {
	id: number
	name: string
	batchEntry?: { batchId: string, path: string }
	createdAt: number
	status: number
	uploaded: number
	size: number
	undo?: SessionCommand
	retryUpload?: UploadRetrySource
	canCancel: boolean
}

const historyLimit = 30
const observations = new WeakMap<UploadSource, ReturnType<typeof observeQueue>>()

/**
 * Observe one uploader for its lifetime. The completion notifier cannot be removed.
 *
 * @param uploader Uploader used by the file list
 */
export function observeUploadOperations(uploader: UploadSource) {
	const existing = observations.get(uploader)
	if (existing) {
		return existing
	}
	// The uploader outlives the component that first opens the operations panel.
	const observation = effectScope(true).run(() => observeQueue(uploader))!
	observations.set(uploader, observation)
	return observation
}

/**
 * Read pending uploads from the uploader and keep only metadata for recent results.
 *
 * @param uploader Uploader to observe
 */
function observeQueue(uploader: UploadSource) {
	const state = reactive({ queue: uploader.queue })
	const history = shallowRef<UploadOperation[]>([])
	const identities = new WeakMap<Upload, { id: number, createdAt: number }>()
	const recorded = new WeakSet<Upload>()
	let nextId = 0

	const active = computed(() => state.queue
		.filter((upload) => !isDirectory(upload) && isPending(upload))
		.map(snapshot))
	const isPreparing = computed(() => active.value.length === 0
		&& state.queue.some((upload) => isDirectory(upload) && isPending(upload)))
	const reading = computed(() => state.queue.filter((upload) => isDirectory(upload)
		&& upload.file.name === '' && upload.status === UploadStatus.INITIALIZED))
	const recent = computed(() => [
		...state.queue
			.filter((upload) => upload.status === UploadStatus.CANCELLED
				&& !isDirectory(upload) && !recorded.has(upload))
			.map(snapshot)
			.reverse(),
		...history.value,
	].slice(0, historyLimit))

	uploader.addNotifier(record)
	// Regular uploads cancelled by the user can skip the completion notifier.
	uploader.eta.addEventListener('reset', () => {
		state.queue.filter((upload) => upload.status === UploadStatus.CANCELLED
			&& !isDirectory(upload)).forEach(record)
	})

	return {
		active,
		isPreparing,
		isReading: computed(() => reading.value.length > 0),
		recent,
		cancelPreparation() {
			reading.value.forEach((upload) => upload.cancel())
		},
		cancel(id: number) {
			state.queue.find((upload) => identities.get(upload)?.id === id && canCancel(upload))?.cancel()
		},
	}

	/**
	 * @param upload Completed upload
	 */
	function record(upload: Upload) {
		if (recorded.has(upload) || isPending(upload)
			|| (isDirectory(upload) && upload.status === UploadStatus.FINISHED)) {
			return
		}
		recorded.add(upload)
		const result = snapshot(upload)
		if (result.batchEntry && (result.undo || result.retryUpload)) {
			uploader.eta.dispatchEvent(new CustomEvent('upload-operation-receipt', { detail: { ...result.batchEntry, undo: result.undo, retryUpload: result.retryUpload } }))
		}
		history.value = [result, ...history.value].slice(0, historyLimit)
	}

	/**
	 * @param upload Upload represented in the panel
	 */
	function snapshot(upload: Upload): UploadOperation {
		let identity = identities.get(upload)
		if (identity === undefined) {
			identity = { id: ++nextId, createdAt: upload.startTime || Date.now() }
			identities.set(upload, identity)
		}
		const undo = createdUploadUndo(upload)
		const retryUpload = upload.status === UploadStatus.FAILED && !isDirectory(upload) ? { source: upload.source, file: upload.file } : undefined
		return {
			...identity,
			...(undo && { undo }),
			...(retryUpload && { retryUpload }),
			name: upload.file.name,
			batchEntry: (upload as Upload & Pick<UploadOperation, 'batchEntry'>).batchEntry,
			status: upload.status,
			uploaded: upload.uploaded,
			size: upload.size,
			canCancel: canCancel(upload),
		}
	}
}

export function createdUploadUndo(upload: Upload): SessionCommand | undefined {
	const response = upload.response
	if (upload.status === UploadStatus.FINISHED && response?.status === 201) {
		const destination = response.config?.headers?.Destination ?? response.config?.headers?.destination ?? response.config?.url
		const rawId = String(response.headers?.['oc-fileid'] ?? '')
		const fileId = Number(rawId.match(/^(\d+)(?:[a-z]|$)/i)?.[1])
		const tag = response.headers?.['oc-etag'] ?? response.headers?.etag
		const source = typeof destination === 'string' ? davResource(destination, null) : undefined
		if (source?.startsWith('files/') && Number.isSafeInteger(fileId) && fileId > 0 && typeof tag === 'string' && /^"[^"\r\n]+"$/.test(tag)) {
			return { operation: 'delete', entry: { source, fileId, sourceEtag: tag, requireTrash: true } }
		}
	}
}

/**
 * @param upload Upload to check for an uploader-internal directory or batch record
 */
function isDirectory(upload: Upload) {
	return upload.file.type === 'httpd/unix-directory'
}

/**
 * @param upload Upload to check
 */
function isPending(upload: Upload) {
	return upload.status === UploadStatus.INITIALIZED || upload.status === UploadStatus.UPLOADING
		|| upload.status === UploadStatus.ASSEMBLING
}

/**
 * The closing WebDAV MOVE request does not use the upload abort signal.
 *
 * @param upload Upload to check
 */
function canCancel(upload: Upload) {
	return !isDirectory(upload)
		&& (upload.status === UploadStatus.INITIALIZED || upload.status === UploadStatus.UPLOADING)
}
