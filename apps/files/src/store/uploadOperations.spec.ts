/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { Upload, Uploader, UploadStatus } from '@nextcloud/upload'
import { expect, test, vi } from 'vitest'
import { observeUploadOperations } from './uploadOperations.ts'

function createQueue() {
	const queue: Upload[] = []
	const { eta } = new Uploader(true)
	let notifier: (upload: Upload) => void
	const addNotifier = vi.fn((callback: (upload: Upload) => void) => {
		notifier = callback
	})
	const uploader: Pick<Uploader, 'queue' | 'eta' | 'addNotifier'> = { queue, eta, addNotifier }
	return { uploader, finish: (upload: Upload) => notifier(upload) }
}

function fileUpload(name: string) {
	const file = new File(['test'], name)
	return new Upload(`http://nextcloud.local/remote.php/dav/files/user/${name}`, false, file.size, file)
}

test('shows real transfer bytes and treats assembly as a separate, non-cancellable phase', () => {
	const { uploader } = createQueue()
	const operations = observeUploadOperations(uploader)
	const upload = fileUpload('photo.jpg')
	uploader.queue.push(upload)
	expect(operations.active.value[0]).toMatchObject({ status: UploadStatus.INITIALIZED, uploaded: 0, size: 4 })

	upload.uploaded = 2
	expect(operations.active.value[0]).toMatchObject({ status: UploadStatus.UPLOADING, uploaded: 2 })

	upload.status = UploadStatus.ASSEMBLING
	expect(operations.active.value[0]).toMatchObject({ status: UploadStatus.ASSEMBLING, canCancel: false })
	operations.cancel(operations.active.value[0].id)
	expect(upload.signal.aborted).toBe(false)
})

test('survives queue reset without retaining a File or duplicating results or subscriptions', () => {
	const { uploader, finish } = createQueue()
	const operations = observeUploadOperations(uploader)
	for (let index = 0; index < 31; index++) {
		const upload = fileUpload(`photo-${index}.jpg`)
		upload.uploaded = upload.size
		finish(upload)
		finish(upload)
	}

	expect(observeUploadOperations(uploader)).toBe(operations)
	expect(uploader.addNotifier).toHaveBeenCalledTimes(1)
	expect(operations.recent.value).toHaveLength(30)
	expect(operations.recent.value[0]).toStrictEqual({
		id: 31,
		batchEntry: undefined,
		createdAt: expect.any(Number),
		name: 'photo-30.jpg',
		status: UploadStatus.FINISHED,
		uploaded: 4,
		size: 4,
		canCancel: false,
	})
})

test('keeps the result of a regular upload cancelled without a completion notification', () => {
	const { uploader } = createQueue()
	const operations = observeUploadOperations(uploader)
	const upload = fileUpload('photo.jpg')
	uploader.queue.push(upload)
	const { id } = operations.active.value[0]
	operations.cancel(id)

	expect(upload.signal.aborted).toBe(true)
	expect(operations.active.value).toHaveLength(0)
	expect(operations.recent.value[0]).toMatchObject({ id, status: UploadStatus.CANCELLED })

	uploader.eta.reset()
	uploader.queue.splice(0)
	expect(operations.recent.value).toHaveLength(1)
	expect(operations.recent.value[0]).toMatchObject({ id, status: UploadStatus.CANCELLED })
})

test('counts files rather than the synthetic upload batch', () => {
	const { uploader, finish } = createQueue()
	const operations = observeUploadOperations(uploader)
	const batch = new Upload(
		'http://nextcloud.local/remote.php/dav/files/user',
		false,
		0,
		new File([], '', { type: 'httpd/unix-directory' }),
	)
	batch.status = UploadStatus.UPLOADING
	uploader.queue.push(batch)

	expect(operations.active.value).toHaveLength(0)
	expect(operations.isPreparing.value).toBe(true)

	uploader.queue.splice(0)
	batch.status = UploadStatus.FINISHED
	finish(batch)
	expect(operations.recent.value).toHaveLength(0)
	expect(operations.isPreparing.value).toBe(false)

	batch.status = UploadStatus.FAILED
	finish(batch)
	expect(operations.recent.value[0]).toMatchObject({ status: UploadStatus.FAILED, name: '' })
})
