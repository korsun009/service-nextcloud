/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { getUploader, Upload, Uploader, UploadStatus } from '@nextcloud/upload'
import { shallowMount } from '@vue/test-utils'
import { expect, test, vi } from 'vitest'
import FileUploadOperations from './FileUploadOperations.vue'

vi.mock(import('@nextcloud/upload'), async (importOriginal) => ({
	...await importOriginal(),
	getUploader: vi.fn(),
}))

vi.mock(import('@nextcloud/l10n'), async (importOriginal) => ({
	...await importOriginal(),
	t: (_app: string, message: string) => message,
}))

function mountOperations(uploader = new Uploader(true)) {
	vi.mocked(getUploader).mockReturnValue(uploader)
	const wrapper = shallowMount(FileUploadOperations, {
		attachTo: document.body,
		stubs: {
			NcButton: { template: '<button v-on="$listeners"><slot /></button>' },
		},
	})
	return { wrapper, uploader }
}

test('focuses the panel when opened and returns focus to the control when closed with Escape', async () => {
	const { wrapper } = mountOperations()
	const trigger = wrapper.get('[data-cy-files-upload-operations]')
	const panel = wrapper.get('aside')

	try {
		expect(panel.isVisible()).toBe(false)
		await trigger.trigger('click')
		expect(panel.isVisible()).toBe(true)
		expect(trigger.attributes('aria-expanded')).toBe('true')
		expect(document.activeElement).toBe(panel.get('h2').element)

		await panel.trigger('keydown', { key: 'Escape' })
		expect(panel.isVisible()).toBe(false)
		expect(document.activeElement).toBe(trigger.element)
	} finally {
		wrapper.destroy()
	}
})

test('continues observing the same uploader after the panel is enabled again', async () => {
	const { wrapper, uploader } = mountOperations()
	await wrapper.get('[data-cy-files-upload-operations]').trigger('click')
	expect(wrapper.get('aside').text()).toContain('No uploads yet')
	wrapper.destroy()

	const file = new File(['test'], 'after-remount.jpg')
	uploader.queue.push(new Upload('http://nextcloud.local/remote.php/dav/files/user/after-remount.jpg', false, file.size, file))
	const { wrapper: remounted } = mountOperations(uploader)
	try {
		await remounted.get('[data-cy-files-upload-operations]').trigger('click')
		expect(remounted.get('aside').text()).toContain(file.name)
	} finally {
		remounted.destroy()
	}
})

test('shows bytes while transferring and omits a percentage or cancel action while assembling', async () => {
	const { wrapper, uploader } = mountOperations()
	const file = new File(['test'], 'photo.jpg')
	const upload = new Upload('http://nextcloud.local/remote.php/dav/files/user/photo.jpg', false, file.size, file)
	uploader.queue.push(upload)
	upload.uploaded = 2

	try {
		await wrapper.get('[data-cy-files-upload-operations]').trigger('click')
		expect(wrapper.get<HTMLProgressElement>('progress').element.value).toBe(2)
		expect(wrapper.get<HTMLProgressElement>('progress').element.max).toBe(4)
		expect(wrapper.get('[data-cy-files-upload-cancel]').exists()).toBe(true)

		upload.status = UploadStatus.ASSEMBLING
		await wrapper.vm.$nextTick()

		expect(wrapper.get('aside').text()).toContain('Assembling file on the server')
		expect(wrapper.find('progress').exists()).toBe(false)
		expect(wrapper.find('[data-cy-files-upload-cancel]').exists()).toBe(false)
	} finally {
		wrapper.destroy()
	}
})

test('cancels a separate preparation while another upload is assembling', async () => {
	const { wrapper, uploader } = mountOperations()
	const file = new File(['test'], 'photo.jpg')
	const assembly = new Upload('http://nextcloud.local/remote.php/dav/files/user/photo.jpg', false, file.size, file)
	assembly.status = UploadStatus.ASSEMBLING
	const preparation = new Upload('http://nextcloud.local/remote.php/dav/files/user', false, 0, new File([], '', { type: 'httpd/unix-directory' }))
	uploader.queue.push(assembly, preparation)

	try {
		await wrapper.get('[data-cy-files-upload-operations]').trigger('click')
		await wrapper.get('[data-cy-files-upload-cancel-preparation]').trigger('click')
		expect(preparation.signal.aborted).toBe(true)
		expect(assembly.signal.aborted).toBe(false)
	} finally {
		wrapper.destroy()
	}
})
