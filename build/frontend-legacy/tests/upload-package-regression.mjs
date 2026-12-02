/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const { default: PQueue } = await import(pathToFileURL(require.resolve('p-queue')))
const { default: PCancelable } = await import(pathToFileURL(require.resolve('p-cancelable')))
const variants = {
	ESM: 'index-SPoS3_zU.mjs',
	CJS: 'index-6iBwlHfE.cjs',
}

class TestDirectoryEntry {
	constructor(name, entries) {
		this.name = name
		this.entries = entries
		this.reads = 0
	}

	createReader() {
		return {
			readEntries: (resolve) => {
				const start = this.reads++ * 100
				resolve(this.entries.slice(start, start + 100))
			},
		}
	}
}

async function makeUploader(file, { request = async () => ({}), chunkSize = 0, createDirectory = async () => {} } = {}) {
	const source = await readFile(new URL('../node_modules/@nextcloud/upload/dist/chunks/' + file, import.meta.url), 'utf8')
	const runtime = source.slice(source.indexOf('var Status'), source.indexOf('function getUploader('))
	const protocol = source.slice(source.indexOf('async function uploadData('), source.indexOf('var Status'))
	const picker = source.slice(source.indexOf('    isOnlyAssembling()'), source.indexOf('    isPaused()'))
	const isCancel = (error) => error?.code === 'ERR_CANCELED'
	const client = {
		createDirectory,
		stat: async () => ({ type: 'directory' }),
	}
	const getCapabilities = () => ({ files: {} })
	const roots = []
	const davGetClient = (root) => { roots.push(root); return client }
	const encodePath = (path) => path.split('/').map(encodeURIComponent).join('/')
	const axios = { request, isCancel }
	const getCurrentUser = () => ({ uid: 'tester' })
	const generateRemoteUrl = (path) => 'https://fixture.test/remote.php/' + path
	const fakeWindow = { FileSystemDirectoryEntry: TestDirectoryEntry, OC: { appConfig: { files: { max_chunk_size: chunkSize } } } }
	const { Uploader, Upload, Status, chunkSizeFor, pickerComputed } = vm.runInNewContext(protocol + runtime + '\n;({ Uploader, Upload, Status, chunkSizeFor: getMaxChunksSize, pickerComputed: { ' + picker + '} })', {
		File, Blob, AbortController, AbortSignal, Event, EventTarget, CustomEvent, URL, crypto, structuredClone, setTimeout,
		PQueue, PCancelable, PQueue__default: { default: PQueue }, PCancelable__default: { default: PCancelable },
		window: fakeWindow, basename: posix.basename, normalize: posix.normalize, encodePath,
		paths: { basename: posix.basename, encodePath }, path: posix,
		files: { davGetClient }, davGetClient,
		axios, axios__default: { default: axios }, isCancel,
		getCapabilities, capabilities: { getCapabilities },
		generateRemoteUrl, router: { generateRemoteUrl },
		getCurrentUser, auth: { getCurrentUser },
		TypedEventTarget: EventTarget, eventBus: { TypedEventTarget: EventTarget },
		dateTime: {}, logger: { debug() {}, error() {}, warn() {}, info() {} }, t: (message) => message,
		UploadCancelledError: class extends Error {},
		isNetworkOrIdempotentRequestError: () => false, exponentialDelay: () => 0,
		FileSystemDirectoryEntry: TestDirectoryEntry, typescriptEventTarget: { TypedEventTarget: EventTarget },
	})
	const uploader = Object.create(Uploader.prototype)
	const destination = { source: 'https://fixture.test/remote.php/dav/files/tester/original' }
	Object.assign(uploader, {
		_destinationFolder: destination, _uploadQueue: [], _queueStatus: 0, _queueSize: 0, _queueProgress: 0,
		_notifiers: [], _jobQueue: new PQueue({ concurrency: 4 }), _customHeaders: {},
		_eta: Object.assign(new EventTarget(), { reset() {}, resume() {}, update() {} }),
	})
	const records = new Map()
	const completes = []
	uploader.eta.addEventListener('upload-batch-entry', ({ detail }) => records.set(detail.path, detail))
	uploader.eta.addEventListener('upload-batch-complete', ({ detail }) => completes.push(detail.batchId))
	return { uploader, records, completes, Upload, Status, chunkSizeFor, pickerComputed, roots }
}

for (const [variant, file] of Object.entries(variants)) {
	test(`${variant} covers the final byte when the configured chunk size is missing`, async () => {
		const size = (10_000 + 1) * 10 * 1024 * 1024
		const { chunkSizeFor, Upload } = await makeUploader(file, { chunkSize: 'unset' })
		const part = chunkSizeFor(size)
		const upload = new Upload('virtual.bin', true, size, new File([], 'virtual.bin'))
		assert.ok(upload.chunks <= 10_000)
		assert.ok((upload.chunks - 1) * part < size)
		assert.ok(upload.chunks * part >= size)
	})

	test(`${variant} uploads directory entries when browser constructors are unavailable`, async () => {
		const { uploader, records } = await makeUploader(file)
		const child = new File(['hello'], 'hello.txt')
		const pages = [[{ name: child.name, fullPath: '/folder/hello.txt', isFile: true, isDirectory: false, file: (accept) => accept(child) }], []]
		const dir = { name: 'folder', fullPath: '/folder', isDirectory: true, isFile: false,
			createReader: () => ({ readEntries: (accept) => accept(pages.shift()) }) }
		await uploader.batchUpload('', [dir])
		assert.equal(records.get('folder/hello.txt')?.status, 'finished')
		assert.equal(pages.length, 0)
	})

	test(`${variant} keeps generated names distinct from existing and incoming files`, async () => {
		const dir = new URL('../node_modules/@nextcloud/upload/dist/chunks/', import.meta.url)
		const source = await readFile(new URL(file, dir), 'utf8')
		const pickerFile = variant === 'ESM' ? 'ConflictPicker-BRRUCIWm.mjs' : 'ConflictPicker-BK_g1i6T.cjs'
		const component = await readFile(new URL(pickerFile, dir), 'utf8')
		const { getUniqueName } = await import('../node_modules/@nextcloud/files/dist/utils/filename.mjs')
		const globals = { File, getUniqueName, isFileSystemEntry: () => false, index: { isFileSystemEntry: () => false, logger: { debug() {} } },
			files: { getUniqueName, validateFilename() {} }, validateFilename() {}, logger: { debug() {} } }
		const submit = component.slice(component.indexOf('    onSubmit()'), component.indexOf('    scrollValidityInputIntoView()'))
		const onSubmit = vm.runInNewContext('({' + submit + '}).onSubmit', globals)
		const start = source.indexOf('function getConflicts(')
		const getConflicts = vm.runInNewContext('(' + source.slice(start, source.indexOf('\n}', start) + 2) + ')', globals)
		const handlerStart = source.indexOf('function uploadConflictHandler(')
		const handler = vm.runInNewContext('(' + source.slice(handlerStart, source.indexOf('\n}', handlerStart) + 2) + ')', {
			...globals, getConflicts,
			openConflictPicker: async (_, conflicts, content, options) => {
				let result
				onSubmit.call({ isEnoughSelected: true, newSelected: conflicts, oldSelected: content, content,
					reservedNames: options.reservedNames || [], $emit(_, selected) { result = selected } })
				return result
			},
		})
		const files = ['a.txt', 'a (1).txt'].map((name) => new File([name], name))
		const resolved = await handler(async () => [{ basename: 'a.txt' }])(files, '')
		assert.equal(resolved.length, 2)
		assert.equal(new Set(resolved.map((f) => f.name)).size, 2)
		assert.equal(await resolved.find((f) => f.name === 'a (2).txt').text(), 'a.txt')
	})



	test(`${variant} creates child directories in a destination with URL delimiters`, async () => {
		const { uploader, roots, records } = await makeUploader(file)
		uploader._destinationFolder.source += '/a #?%/\u0432\u0445\u043e\u0434'
		await uploader.batchUpload('', [new TestDirectoryEntry('empty', [])])
		assert.deepEqual(roots, ['https://fixture.test/remote.php/dav/files/tester/original/a%20%23%3F%25/%D0%B2%D1%85%D0%BE%D0%B4'])
		assert.equal(records.get('empty')?.status, 'finished')
	})

	test(`${variant} uploads all browser directory pages and a failed sibling does not abort other files`, async () => {
		const calls = []
		const { uploader, records, completes } = await makeUploader(file, {
			request: async ({ url, method }) => {
				assert.equal(method, 'PUT')
				calls.push(url)
				if (url.endsWith('item-12.txt')) throw new Error('Test rejection')
				return { status: 201 }
			},
		})
		const entries = Array.from({ length: 125 }, (_, index) => new File(['x'], `item-${index}.txt`))
		const folder = new TestDirectoryEntry('example', entries)
		await assert.rejects(uploader.batchUpload('', [folder]))
		assert.equal(folder.reads, 3)
		assert.equal(calls.length, 125)
		assert.equal(records.get('example/item-12.txt')?.status, 'failed')
		assert.equal(records.get('example/item-124.txt')?.status, 'finished')
		assert.equal(completes.length, 1)
	})

	test(`${variant} retries only temporarily unreadable files and continues other entries`, async () => {
		const attempts = new Map()
		const submitted = []
		const { uploader, records } = await makeUploader(file, { request: async ({ url }) => { submitted.push(posix.basename(url)); return { status: 201 } } })
		const handle = (name, reason, recover) => ({
			name, fullPath: '/' + name, isFile: true, isDirectory: false,
			file(resolve, reject) {
				attempts.set(name, (attempts.get(name) ?? 0) + 1)
				if (recover && attempts.get(name) === 2) resolve(new File(['ready'], name))
				else reject(new DOMException('Unavailable', reason))
			},
		})
		await assert.rejects(uploader.batchUpload('', [
			handle('recovers', 'NotReadableError', true), handle('busy', 'NotReadableError', false),
			handle('denied', 'NotAllowedError', false), new File(['ok'], 'sibling'),
		]))
		assert.deepEqual(Object.fromEntries(attempts), { recovers: 2, busy: 2, denied: 1 })
		assert.deepEqual(submitted.sort(), ['recovers', 'sibling'])
		assert.equal(records.get('busy').status, 'failed')
		assert.equal(records.get('denied').status, 'failed')
		assert.equal(records.get('recovers').status, 'finished')
	})

	test(`${variant} creates a truly empty directory and does not create an unreadable one`, async () => {
		const created = []
		const { uploader, records } = await makeUploader(file, { createDirectory: async (path) => { created.push(path) } })
		const denied = new TestDirectoryEntry('denied', [])
		denied.createReader = () => ({ readEntries: (_resolve, reject) => reject(new DOMException('Access denied', 'NotAllowedError')) })
		await assert.rejects(uploader.batchUpload('', [denied, new TestDirectoryEntry('empty', [])]))
		assert.deepEqual(created, ['/empty'])
		assert.equal(records.get('denied').status, 'failed')
		assert.equal(records.get('empty').status, 'finished')
	})

	test(`${variant} keeps successful and blocked branches distinct and freezes the DAV destination`, async () => {
		const attempted = []
		const { uploader, records, completes } = await makeUploader(file, {
			createDirectory: async (path) => {
				if (path === '/broken') throw Object.assign(new Error('Access denied'), { status: 403 })
			},
			request: async ({ url }) => {
				attempted.push(url)
				return { status: 201 }
			},
		})
		const ok = new TestDirectoryEntry('ok', [new File(['x'], 'kept.txt')])
		const broken = new TestDirectoryEntry('broken', [new File(['x'], 'blocked.txt')])
		const pending = uploader.batchUpload('', [ok, broken], async (nodes) => {
			uploader._destinationFolder = { source: 'https://fixture.test/remote.php/dav/files/tester/other' }
			return nodes
		})
		await assert.rejects(pending)
		assert.deepEqual(attempted, ['https://fixture.test/remote.php/dav/files/tester/original/ok/kept.txt'])
		assert.equal(records.get('broken')?.status, 'failed')
		assert.equal(records.get('broken/blocked.txt')?.status, 'blocked')
		assert.equal(records.get('ok/kept.txt')?.status, 'finished')
		assert.equal(completes.length, 1)
	})

	test(`${variant} settles a batch with a pending conflict dialog when explicitly cancelled`, async () => {
		let notifyDialogOpened
		const dialogOpened = new Promise((resolve) => { notifyDialogOpened = resolve })
		const { uploader, records, completes, Status } = await makeUploader(file)
		const pending = uploader.batchUpload('', [new File(['x'], 'waiting.txt')], () => {
			notifyDialogOpened()
			return new Promise(() => {})
		})
		await dialogOpened
		assert.equal(uploader.queue[0].status, Status.UPLOADING)
		pending.cancel()
		await assert.rejects(pending)
		assert.equal(records.get('waiting.txt')?.status, 'cancelled')
		assert.equal(completes.length, 1)
	})

	test(`${variant} reports failure to create a chunk session and completes the batch`, async () => {
		const { uploader, records, completes } = await makeUploader(file, {
			chunkSize: 5 * 1024 * 1024,
			request: async ({ method }) => {
				assert.equal(method, 'MKCOL')
				throw Object.assign(new Error('Insufficient storage'), { status: 507 })
			},
		})
		const large = new File([new Uint8Array(6 * 1024 * 1024)], 'large.zip')
		await assert.rejects(uploader.batchUpload('', [large]))
		assert.equal(records.get('large.zip')?.status, 'failed')
		assert.equal(completes.length, 1)
	})

	test(`${variant} reports individual chunk retry and final assembly exactly once`, async () => {
		const attempts = []
		const statuses = []
		const { uploader } = await makeUploader(file, {
			chunkSize: 5 * 1024 * 1024,
			request: async (options) => {
				attempts.push(options.method)
				if (options.method === 'PUT' && options.url.endsWith('/1')) {
					options.onUploadProgress({ bytes: options.data.size / 2 })
					const rateLimitedOrLocked = { status: 423 }
					assert.equal(options['axios-retry'].retryCondition(rateLimitedOrLocked), true)
					assert.equal(options['axios-retry'].retryCondition({ status: 507 }), false)
					options['axios-retry'].onRetry()
				}
				options.onUploadProgress?.({ bytes: options.data.size })
				return { status: 201 }
			},
		})
		const large = new File([new Uint8Array(6 * 1024 * 1024)], 'large.zip')
		await uploader.upload('large.zip', large, undefined, undefined, ({ status }) => statuses.push(status))
		assert.deepEqual(attempts, ['MKCOL', 'PUT', 'PUT', 'MOVE'])
		assert.equal(statuses.filter((status) => status === 'retrying').length, 1)
		assert.equal(statuses.filter((status) => status === 'assembling').length, 1)
		assert.equal(statuses.at(-1), 'finished')
	})


	test(`${variant} keeps a fully transferred file cancellable until MOVE starts`, async () => {
		const attempted = []
		const { uploader, Status } = await makeUploader(file, {
			chunkSize: 5 * 1024 * 1024,
			request: async (options) => {
				attempted.push(options.method)
				options.onUploadProgress?.({ bytes: options.data.size })
				return { status: 201 }
			},
		})
		const large = new File([new Uint8Array(5 * 1024 * 1024)], 'one-chunk.zip')
		const { promise: moveQueued, resolve: notifyMoveQueued } = Promise.withResolvers()
		const queue = uploader._jobQueue
		const add = queue.add.bind(queue)
		let transferred = false
		queue.add = (...args) => {
			const task = add(...args)
			if (transferred) notifyMoveQueued()
			return task
		}
		const pending = uploader.upload(large.name, large, undefined, undefined, ({ status, uploaded }) => {
			if (status === 'uploading' && uploaded === large.size) {
				transferred = true
				queue.pause()
			}
		})
		await moveQueued
		assert.equal(uploader.queue[0].isChunked, true)
		assert.equal(uploader.queue[0].status, Status.UPLOADING)
		uploader.queue[0].cancel()
		queue.start()
		await assert.rejects(pending)
		assert.deepEqual(attempted, ['MKCOL', 'PUT', 'DELETE'])
	})

	for (const [failedMethod, expected] of [['MKCOL', ['MKCOL']], ['MOVE', ['MKCOL', 'PUT', 'PUT', 'MOVE']]]) {
		test(`${variant} preserves the workspace when the ${failedMethod} response is lost`, async () => {
			const methods = []
			const { uploader } = await makeUploader(file, {
				chunkSize: 5 * 1024 * 1024,
				request: async ({ method }) => {
					methods.push(method)
					if (method === failedMethod) throw new Error('Connection lost after request')
					return { status: 201 }
				},
			})
			const large = new File([new Uint8Array(6 * 1024 * 1024)], 'lost-response.zip')
			await assert.rejects(uploader.upload(large.name, large), /Connection lost/)
			assert.deepEqual(methods, expected)
		})
	}

	test(`${variant} never uses a workspace rejected by a retried MKCOL`, async () => {
		const methods = []
		const { uploader } = await makeUploader(file, {
			chunkSize: 5 * 1024 * 1024,
			request: async ({ method }) => {
				methods.push(method)
				if (method === 'MKCOL') throw Object.assign(new Error('Already exists'), { response: { status: 405 } })
				return { status: 201 }
			},
		})
		const large = new File([new Uint8Array(6 * 1024 * 1024)], 'retry.zip')
		await assert.rejects(uploader.upload(large.name, large), /Already exists/)
		assert.deepEqual(methods, ['MKCOL'])
	})

	test(`${variant} independently cancels a directory reader that never returns`, async () => {
		const { promise: readerCalled, resolve: returnReadCallback } = Promise.withResolvers()
		const stuck = new TestDirectoryEntry('stuck', [])
		stuck.createReader = () => ({ readEntries: returnReadCallback })
		const later = new TestDirectoryEntry('later', [])
		let transfers = 0
		const { uploader, records, completes, Status } = await makeUploader(file, {
			request: async () => { transfers++ },
		})
		const pending = uploader.batchUpload('', [stuck, later])
		const lateRead = await readerCalled
		assert.equal(uploader.queue[0].status, Status.INITIALIZED)
		pending.cancel()
		await assert.rejects(pending)
		assert.equal(records.get('stuck')?.status, 'cancelled')
		assert.equal(records.get('later')?.status, 'cancelled')
		assert.equal(later.reads, 0)
		assert.equal(completes.length, 1)
		lateRead([new File(['x'], 'ignored.txt')])
		await new Promise((resolve) => setImmediate(resolve))
		assert.equal(records.has('stuck/ignored.txt'), false)
		assert.equal(transfers, 0)
	})


	test(`${variant} clears settled uploads after the marker for an external batch is removed`, async () => {
		const { uploader, Upload, Status } = await makeUploader(file)
		const marker = new Upload(uploader.root, false, 0, new File([], 'folder', { type: 'httpd/unix-directory' }))
		marker.status = Status.UPLOADING
		uploader.queue.push(marker)
		const finished = await uploader.upload('external.txt', new File(['x'], 'external.txt'))
		await new Promise((resolve) => setImmediate(resolve))
		assert.equal(uploader.queue.includes(finished), true)
		assert.equal(uploader.info.status, 1)
		uploader.finishUploadBatch(marker)
		await new Promise((resolve) => setImmediate(resolve))
		assert.deepEqual(uploader.queue, [])
		assert.equal(uploader.info.status, 0)
	})


	test(`${variant} cancels a file waiting behind an unrelated request`, async () => {
		let requests = 0
		const { uploader } = await makeUploader(file, { request: async () => { requests++ } })
		const unrelatedRequest = Promise.withResolvers()
		uploader._jobQueue.concurrency = 1
		const blocker = uploader._jobQueue.add(() => unrelatedRequest.promise)
		let cancelled = false
		const pending = uploader.upload('queued.txt', new File(['x'], 'queued.txt'))
		const settled = pending.catch(() => { cancelled = true })
		try {
			pending.cancel()
			await new Promise((resolve) => setImmediate(resolve))
			assert.equal(cancelled, true)
			assert.equal(uploader._jobQueue.size, 0)
			assert.equal(requests, 0)
		} finally {
			unrelatedRequest.resolve()
			await Promise.all([blocker, settled])
		}
	})

	test(`${variant} keeps running chunks alive until they settle before workspace cleanup`, async () => {
		const enteredPut = Promise.withResolvers()
		const settlePut = Promise.withResolvers()
		const methods = []
		const { uploader } = await makeUploader(file, {
			chunkSize: 5 * 1024 * 1024,
			request: async ({ method, signal }) => {
				methods.push(method)
				if (method === 'PUT') {
					enteredPut.resolve(signal)
					await settlePut.promise
					throw signal.reason
				}
				return { status: 201 }
			},
		})
		uploader._jobQueue.concurrency = 1
		const archive = new File([new Uint8Array(11 * 1024 * 1024)], 'large.zip')
		const pending = uploader.upload(archive.name, archive)
		const cancelled = assert.rejects(pending)
		const putSignal = await enteredPut.promise
		try {
			pending.cancel()
			await new Promise((resolve) => setImmediate(resolve))
			assert.equal(putSignal.aborted, true)
			assert.equal(uploader._jobQueue.size, 0)
			assert.equal(uploader._jobQueue.pending, 1)
			assert.deepEqual(methods, ['MKCOL', 'PUT'])
		} finally {
			settlePut.resolve()
			await cancelled
		}
		assert.deepEqual(methods, ['MKCOL', 'PUT', 'DELETE'])
	})

	test(`${variant} lets an already dispatched MOVE finish if the caller cancels`, async () => {
		const enteredMove = Promise.withResolvers()
		const settleMove = Promise.withResolvers()
		const methods = []
		const { uploader, Status } = await makeUploader(file, {
			chunkSize: 5 * 1024 * 1024,
			request: async ({ method }) => {
				methods.push(method)
				if (method === 'MOVE') {
					enteredMove.resolve()
					await settleMove.promise
				}
				return { status: 201 }
			},
		})
		const archive = new File([new Uint8Array(5 * 1024 * 1024)], 'one-chunk.zip')
		const pending = uploader.upload(archive.name, archive)
		await enteredMove.promise
		pending.cancel()
		settleMove.resolve()
		const uploaded = await pending
		assert.equal(uploaded.status, Status.FINISHED)
		assert.deepEqual(methods, ['MKCOL', 'PUT', 'MOVE'])
	})


	test(`${variant} considers zero-byte pending uploads cancellable during another file's assembly`, async () => {
		const { pickerComputed, Status } = await makeUploader(file)
		const assembling = { size: 10, status: Status.ASSEMBLING }
		const terminal = [
			{ size: 10, status: Status.FINISHED },
			{ size: 10, status: Status.FAILED },
			{ size: 10, status: Status.CANCELLED },
		]
		const isOnlyAssembling = (queue) => pickerComputed.isOnlyAssembling.call({ isAssembling: true, queue })
		assert.equal(isOnlyAssembling([assembling, { size: 0, status: Status.INITIALIZED }]), false)
		assert.equal(isOnlyAssembling([assembling, { size: 0, status: Status.UPLOADING }]), false)
		assert.equal(isOnlyAssembling([assembling, ...terminal]), true)
	})

}
