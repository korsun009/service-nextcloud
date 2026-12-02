/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { UploadStatus } from '@nextcloud/files/upload'
import { expect, test } from 'vitest'
import { observeUploadOperations, startUploadPreparation } from './uploadOperations.ts'
import { observeUploadBatches } from './uploadBatches.ts'
import { uploaderFixture, uploadFixture } from './uploadTestFixtures.ts'

test('tracks transfer, assembly, cancellation and reset through native uploader events', () => {
	const uploader = uploaderFixture()
	const observer = observeUploadOperations(uploader)
	const upload = uploadFixture('photo.jpg')
	uploader.queue.push(upload)
	const send = (name: string) => uploader.dispatchEvent(new CustomEvent(name, { detail: upload }))
	send('uploadStarted')
	expect(observer.active.value[0]).toMatchObject({ name: 'photo.jpg', size: 4, uploaded: 0 })
	upload.status = UploadStatus.UPLOADING
	upload.uploadedBytes = 2
	send('uploadProgress')
	expect(observer.active.value[0].uploaded).toBe(2)
	upload.status = UploadStatus.ASSEMBLING
	send('uploadProgress')
	observer.cancel(observer.active.value[0].id)
	expect(upload.signal.aborted).toBe(false)
	upload.status = UploadStatus.FINISHED
	send('uploadFinished')
	send('uploadFinished')
	uploader.queue.splice(0)
	send('reset')
	expect(observer.recent.value).toHaveLength(1)
	expect(observer.active.value).toHaveLength(0)
	expect(observeUploadOperations(uploader)).toBe(observer)
})

test('links a picker folder and nested entries in a single batch', () => {
	const uploader = uploaderFixture()
	const { batches } = observeUploadBatches(uploader)
	const operations = observeUploadOperations(uploader)
	const root = uploadFixture('destination')
	const folder = uploadFixture('destination/album')
	const file = uploadFixture('destination/album/photo.jpg')
	root.children.push(folder)
	folder.children.push(file)
	uploader.queue.push(file, folder, root)
	uploader.dispatchEvent(new CustomEvent('uploadStarted', { detail: root }))
	expect(operations.active.value.every((entry) => entry.batchEntry)).toBe(true)
	expect(batches.value[0].entries.value.map((entry) => entry.path)).toEqual(['album', 'album/photo.jpg'])
	file.status = UploadStatus.FAILED
	file.dispatchEvent(new Event('finished'))
	root.dispatchEvent(new Event('finished'))
	expect(batches.value[0].completed.value).toBe(true)
	expect(batches.value[0].entries.value[1].status).toBe('failed')
})

test('cancels the preparation without touching transfers being assembled', () => {
	const operations = observeUploadOperations(uploaderFixture())
	const preparation = startUploadPreparation()
	expect(operations.isReading.value).toBe(true)
	operations.cancelPreparation()
	expect(preparation.signal.aborted).toBe(true)
	preparation.finish()
	expect(operations.isReading.value).toBe(false)
})
