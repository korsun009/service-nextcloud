/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import type { OCSResponse } from '@nextcloud/typings/ocs'
import type PQueue from 'p-queue'

import { getCurrentUser } from '@nextcloud/auth'
import axios from '@nextcloud/axios'
import { showError, showWarning } from '@nextcloud/dialogs'
import { t } from '@nextcloud/l10n'
import { generateOcsUrl, generateRemoteUrl, generateUrl } from '@nextcloud/router'
import { getSharingToken } from '@nextcloud/sharing/public'
import { logger } from '../utils/logger.ts'

export type FileOperation = 'move' | 'copy' | 'delete'
export type FileOperationMode = 'client' | 'server'
export type FileOperationStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'conflict' | 'skipped' | 'cancelled' | 'uncertain'

export interface FileOperationEntry {
	source: string
	destination?: string
	overwrite?: boolean
	destinationEtag?: string
	fileId?: number
	status?: 'skipped' | 'cancelled' | 'failed'
	error?: string
}

export interface FileOperationResult extends Omit<FileOperationEntry, 'status'> {
	ordinal: number
	status: FileOperationStatus
	mode: FileOperationMode | null
	statusCode?: number
	serverBatchId?: string
	serverOrdinal?: number
	startedAt?: number
	completedAt?: number
	updatedAt: number
}

export interface FileOperationBatch {
	id: string
	requestId: string
	operation: FileOperation
	mode: FileOperationMode | null
	entries: FileOperationResult[]
	createdAt: number
	observedFinished: boolean
}

type OperationRunner = (entry: FileOperationEntry, ordinal: number) => Promise<unknown>
type ResultState = Pick<FileOperationResult, 'status' | 'error' | 'statusCode' | 'startedAt' | 'completedAt'>
type ServerEntry = Pick<FileOperationResult, 'status' | 'statusCode'> & { ordinal: number, error?: string | null, startedAt?: number | null, completedAt?: number | null }
interface ServerBatch {
	id: string
	entries: ServerEntry[]
}

// The Files and Trash apps are separate entry bundles on the same page.
const eventTarget = window
export const fileOperationEvents = eventTarget

const pending = (status: FileOperationStatus) => status === 'queued' || status === 'running'
const pollInterval = 1000
const serverBatchLimit = 500

/**
 * @param source Encoded node URL
 * @param shareToken Current public share's token
 * @param allowShareRoot Whether the public share root itself is a valid target
 */
export function davResource(source: string, shareToken: string | null, allowShareRoot = false) {
	const root = new URL(generateRemoteUrl('dav'), window.location.href)
	if (shareToken) {
		root.pathname = root.pathname.replace(/\/remote\.php\/dav\/?$/, '/public.php/dav/files/' + encodeURIComponent(shareToken))
	}
	const url = new URL(source, root)
	const path = root.pathname.replace(/\/$/, '')
	const prefix = path + '/'
	if (url.origin !== root.origin || url.search || url.hash) {
		return
	}
	if (shareToken && allowShareRoot && (url.pathname === path || url.pathname === prefix)) {
		return ''
	}
	if (!url.pathname.startsWith(prefix)) {
		return
	}
	const resource = url.pathname.slice(prefix.length)
	if (shareToken || resource.startsWith('files/') || resource.startsWith('trashbin/')) {
		return resource
	}
}

/**
 * @param error Transport error
 */
function operationFailure(error: unknown): Pick<FileOperationResult, 'status' | 'error' | 'statusCode'> {
	const response = (error as { response?: { status?: number }, status?: number } | null)?.response
	const statusCode = response?.status ?? (error as { status?: number } | null)?.status
	if (statusCode === 412) {
		return { status: 'conflict', statusCode, error: t('files', 'A file or folder with that name already exists in this folder') }
	}
	if (statusCode === 423) {
		return { status: 'failed', statusCode, error: t('files', 'The files are locked') }
	}
	if (statusCode === 404) {
		return { status: 'failed', statusCode, error: t('files', 'The file does not exist anymore') }
	}
	return { status: 'failed', statusCode, error: t('files', 'File operation failed') }
}

/**
 * @param error Failure before enqueue was confirmed
 */
function rejectedForBrowserExecution(error: unknown): { code: 'client_mode' | 'requires_client_session', ordinals?: unknown } | undefined {
	type Rejection = { code?: string, ordinals?: unknown }
	const response = (error as { response?: { status: number, data?: Rejection & { ocs?: { data?: Rejection } } } } | null)?.response
	if (response?.status !== 409) {
		return
	}
	const { code, ordinals } = response.data?.ocs?.data ?? response.data ?? {}
	if (code === 'client_mode' || code === 'requires_client_session') {
		return { code, ordinals }
	}
}

/**
 * Execute a browser file action and publish the same per-entry model for either mode.
 *
 * @param operation Operation to run
 * @param entries Original positions, including skipped or invalid nodes
 * @param executeInBrowser Browser DAV implementation
 * @param onSuccess Refresh the file tree after a confirmed mutation
 * @param scheduling Browser processing queue and whether it can schedule entries independently
 * @param scheduling.queue Shared browser processing queue
 * @param scheduling.parallel Whether to submit multiple browser entries concurrently
 * @param scheduling.onServerAccepted Release the selection lock after admission and any browser fallback
 */
export async function runFileOperationBatch(
	operation: FileOperation,
	entries: FileOperationEntry[],
	executeInBrowser: OperationRunner,
	onSuccess: OperationRunner,
	scheduling?: { queue?: PQueue, parallel?: boolean, onServerAccepted?: () => void },
): Promise<FileOperationResult[]> {
	const requestId = crypto.randomUUID?.()
		?? [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
	const results: FileOperationResult[] = entries.map((entry, ordinal) => ({
		...entry,
		ordinal,
		status: entry.status ?? 'queued',
		mode: null,
		updatedAt: Date.now(),
	}))
	const id = requestId
	let mode: FileOperationMode | null = null
	const createdAt = Date.now()
	const active = entries.flatMap((entry, index) => entry.status === undefined ? [index] : [])
	const awaitingAdmission = new Set(active)
	let acceptedByServer = false
	let releasedSelection = false
	const settleAdmission = (indexes: number[], accepted = false) => {
		acceptedByServer ||= accepted
		indexes.forEach((index) => awaitingAdmission.delete(index))
		if (acceptedByServer && awaitingAdmission.size === 0 && !releasedSelection) {
			releasedSelection = true
			scheduling?.onServerAccepted?.()
		}
	}
	let announced = false
	const publish = (observedFinished = false) => {
		announced = true
		eventTarget.dispatchEvent(new CustomEvent<FileOperationBatch>('file-operation-batch', {
			detail: { id, requestId, operation, mode, entries: results.map((entry) => ({ ...entry })), createdAt, observedFinished },
		}))
	}
	const setResult = (ordinal: number, state: ResultState) => {
		results[ordinal] = { ...results[ordinal]!, ...state, updatedAt: Date.now() }
		eventTarget.dispatchEvent(new CustomEvent('file-operation-entry', {
			detail: { id, requestId, operation, mode, entry: { ...results[ordinal] } },
		}))
	}
	const refresh = async (index: number) => {
		try {
			await onSuccess(entries[index]!, index)
		} catch (error) {
			logger.warn('Could not refresh the result of a confirmed file operation', { error, operation })
		}
	}
	const runLocal = async (index: number) => {
		setResult(index, { status: 'running', startedAt: Date.now() })
		try {
			await executeInBrowser(entries[index]!, index)
			setResult(index, { status: 'succeeded', completedAt: Date.now() })
			await refresh(index)
		} catch (error) {
			logger.debug('File operation failed', { operation, error })
			const failure = operationFailure(error)
			setResult(index, { ...failure, completedAt: Date.now() })
		}
	}
	const scheduleLocal = (index: number) => scheduling?.queue ? scheduling.queue.add(() => runLocal(index)) : runLocal(index)
	const runBrowser = async (indexes: number[]) => {
		for (const index of indexes) {
			results[index]!.mode = 'client'
		}
		if (scheduling?.parallel) {
			await Promise.all(indexes.map(scheduleLocal))
		} else {
			for (const index of indexes) {
				await scheduleLocal(index)
			}
		}
		settleAdmission(indexes)
	}
	const markUnconfirmed = (indexes: number[]) => {
		for (const index of indexes.filter((index) => pending(results[index]!.status))) {
			setResult(index, { status: 'uncertain', error: t('files', 'Could not confirm the operation status') })
		}
	}
	const shareToken = getSharingToken()
	const endpoint = shareToken
		? generateUrl('/apps/files/public-operation-batches/' + encodeURIComponent(shareToken))
		: generateOcsUrl('apps/files/api/v1/operation-batches')
	const batchFromResponse = (data: OCSResponse<ServerBatch> | ServerBatch) => 'ocs' in data ? data.ocs.data : data
	const runServer = async (
		batchRequestId: string,
		indexes: number[],
		davEntries: Array<Omit<FileOperationEntry, 'status' | 'error'>>,
		attempt = 0,
	): Promise<void> => {
		let accepted = false
		try {
			const { data } = await axios.post<OCSResponse<ServerBatch> | ServerBatch>(endpoint, {
				requestId: attempt === 0 ? batchRequestId : batchRequestId + '-' + attempt,
				operation,
				entries: davEntries,
			})
			let snapshot = batchFromResponse(data)
			const serverBatchId = snapshot.id
			accepted = true
			for (const [serverOrdinal, index] of indexes.entries()) {
				results[index]!.serverBatchId = serverBatchId
				results[index]!.serverOrdinal = serverOrdinal
			}
			publish()
			settleAdmission(indexes, true)
			const refreshed = new Set<number>()
			let consecutiveErrors = 0
			while (true) {
				for (const { ordinal, status, error, statusCode, startedAt, completedAt } of snapshot.entries) {
					const index = indexes[ordinal]
					if (index === undefined) {
						continue
					}
					if (results[index]!.status !== status || results[index]!.error !== (error ?? undefined)) {
						setResult(index, {
							status,
							error: error ?? undefined,
							statusCode,
							startedAt: typeof startedAt === 'number' ? startedAt * 1000 : undefined,
							completedAt: typeof completedAt === 'number' ? completedAt * 1000 : undefined,
						})
					}
					if (status === 'succeeded' && !refreshed.has(index)) {
						refreshed.add(index)
						await refresh(index)
					}
				}
				if (indexes.every((index) => !pending(results[index]!.status))) {
					break
				}
				await new Promise((resolve) => setTimeout(resolve, pollInterval))
				try {
					const response = await axios.get<OCSResponse<ServerBatch> | ServerBatch>(endpoint + '/' + encodeURIComponent(serverBatchId))
					snapshot = batchFromResponse(response.data)
					consecutiveErrors = 0
				} catch (error) {
					if (++consecutiveErrors >= 3) {
						throw error
					}
				}
			}
		} catch (error) {
			const fallback = !accepted ? rejectedForBrowserExecution(error) : undefined
			if (fallback?.code === 'client_mode' || (fallback?.code === 'requires_client_session' && fallback.ordinals === undefined)) {
				await runBrowser(indexes)
				return
			}
			const ordinals = fallback?.ordinals
			if (Array.isArray(ordinals) && ordinals.length > 0
				&& ordinals.every((ordinal) => Number.isInteger(ordinal) && ordinal >= 0 && ordinal < indexes.length)) {
				const sessionOrdinals = new Set<number>(ordinals)
				const browserIndexes = indexes.filter((_index, ordinal) => sessionOrdinals.has(ordinal))
				const serverIndexes = indexes.filter((_index, ordinal) => !sessionOrdinals.has(ordinal))
				const serverEntries = davEntries.filter((_entry, ordinal) => !sessionOrdinals.has(ordinal))
				if (serverIndexes.length > 0) {
					await Promise.all([
						runServer(batchRequestId, serverIndexes, serverEntries, attempt + 1),
						runBrowser(browserIndexes),
					])
				} else {
					await runBrowser(browserIndexes)
				}
				return
			}
			logger.warn('Could not dispatch or observe a server file operation', { error, operation, batchRequestId })
			const failure = operationFailure(error)
			const rejection = failure.statusCode && failure.statusCode >= 400 && failure.statusCode < 500
			settleAdmission(indexes)
			if (!accepted && rejection) {
				for (const index of indexes) {
					setResult(index, failure)
				}
				return
			}
			markUnconfirmed(indexes)
		}
	}
	try {
		const potentialServerEntries = shareToken || getCurrentUser() ? active : []
		const serverEntries = potentialServerEntries.map((ordinal) => {
			const { source, destination, fileId, overwrite, destinationEtag } = entries[ordinal]!
			return {
				source: davResource(source, shareToken),
				destination: destination ? davResource(destination, shareToken) : undefined,
				fileId,
				overwrite,
				destinationEtag,
			}
		})
		const eligible = serverEntries.filter((entry): entry is (typeof serverEntries)[number] & { source: string } => Boolean(entry.source && (operation === 'delete' || entry.destination)))
		if (eligible.length > 0 && eligible.length === active.length && shareToken) {
			mode = 'server'
		} else if (eligible.length > 0 && eligible.length === active.length) {
			const { data } = await axios.get<OCSResponse<{ mode: FileOperationMode }>>(generateOcsUrl('apps/files/api/v1/operation-execution/mode'))
			const configuredMode = data.ocs.data.mode
			if (configuredMode !== 'client' && configuredMode !== 'server') {
				throw new Error('Unexpected file operation mode')
			}
			mode = configuredMode
		} else {
			mode = 'client'
		}
		for (const index of active) {
			results[index]!.mode = mode
		}
		publish()
		if (mode === 'client') {
			await runBrowser(active)
		} else {
			const chunks: Promise<void>[] = []
			for (let offset = 0; offset < active.length; offset += serverBatchLimit) {
				chunks.push(runServer(
					requestId + '-' + chunks.length,
					active.slice(offset, offset + serverBatchLimit),
					eligible.slice(offset, offset + serverBatchLimit),
				))
			}
			await Promise.all(chunks)
		}
	} catch (error) {
		logger.warn('Could not dispatch or observe file operations', { error, operation, id })
		if (!announced) {
			publish()
		}
		const failure = operationFailure(error)
		for (const index of active.filter((index) => pending(results[index]!.status))) {
			setResult(index, failure)
		}
	} finally {
		publish(true)
	}
	if (results.some(({ status, error }) => status === 'skipped' && error === 'file_busy')) {
		showWarning(t('files', 'The files are locked'))
	}
	if (results.some(({ status, error }) => status === 'skipped' && error && error !== 'file_busy')) {
		showError(t('files', 'File operation failed'))
	}
	return results
}
