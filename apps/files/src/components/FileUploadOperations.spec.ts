/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { getCurrentUser } from '@nextcloud/auth'
import axios from '@nextcloud/axios'
import { getUploader, Upload, Uploader, UploadStatus } from '@nextcloud/upload'
import { mount } from '@vue/test-utils'
import { expect, test, vi } from 'vitest'
import { getPinia } from '../store/index.ts'
import { useUserConfigStore } from '../store/userconfig.ts'
import FileUploadOperations from './FileUploadOperations.vue'

vi.mock(import('@nextcloud/auth'), async (original) => ({ ...await original(), getCurrentUser: vi.fn(() => null) }))
vi.mock(import('@nextcloud/axios'), async (original) => {
	const module = await original()
	return { ...module, default: { ...module.default, get: vi.fn() } }
})

vi.mock(import('@nextcloud/upload'), async (importOriginal) => ({
	...await importOriginal(),
	getUploader: vi.fn(),
}))

vi.mock(import('@nextcloud/l10n'), async (importOriginal) => ({
	...await importOriginal(),
	t: (_app: string, message: string) => message,
}))

const flushPromises = () => new Promise<void>((resolve) => setImmediate(resolve))

function mountOperations(uploader = new Uploader(true)) {
	vi.mocked(getUploader).mockReturnValue(uploader)
	const wrapper = mount(FileUploadOperations, {
		attachTo: document.body,
		stubs: {
			NcIconSvgWrapper: true,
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
	expect(wrapper.get('aside').text()).toContain('No recent operations')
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

test('rebuilds the worker history on mount and loads item details only when expanded', async () => {
	vi.mocked(getCurrentUser).mockReturnValue({ uid: 'tester' } as ReturnType<typeof getCurrentUser>)
	const summary = { id: 'history-rename', createdAt: 123, updatedAt: 124, operation: 'move', status: 'completed', total: 1, first: { source: 'files/tester/old.txt', destination: 'files/tester/new.txt' }, counts: { conflict: 1 } }
	const response = (data: object) => ({ data: { ocs: { data } } })
	vi.mocked(axios.get).mockImplementation(async (url: string) => response(url.endsWith('/history-rename/entries')
		? { entries: [{ ordinal: 0, ...summary.first, status: 'conflict' }] }
		: { batches: [summary] }))
	const { wrapper } = mountOperations()
	try {
		await flushPromises()
		await wrapper.get('[data-cy-files-upload-operations]').trigger('click')
		await wrapper.get('.file-activity__filters button:nth-child(2)').trigger('click')
		expect(wrapper.text()).toContain('No active operations')
		await wrapper.get('.file-activity__filters button:nth-child(3)').trigger('click')
		expect(wrapper.text()).toContain('Rename')
		expect(wrapper.text()).toContain('old.txt')
		expect(vi.mocked(axios.get).mock.calls.filter(([url]) => url.endsWith('/history-rename/entries'))).toHaveLength(0)
		await wrapper.get('.activity-row__summary').trigger('click')
		await flushPromises()
		expect(wrapper.text()).toContain('new.txt')
		expect(wrapper.text()).toContain('Name conflict')
	} finally {
		wrapper.destroy()
		vi.mocked(getCurrentUser).mockReturnValue(null)
		vi.mocked(axios.get).mockReset()
	}
})

test('receives browser operations from the Trash bundle and updates the same row on completion', async () => {
	const { wrapper } = mountOperations()
	const id = 'native-trash-event'
	const emit = (status: string) => window.dispatchEvent(new CustomEvent('files:trash-cleanup', { detail: { id, createdAt: 123, status } }))
	try {
		await wrapper.get('[data-cy-files-upload-operations]').trigger('click')
		emit('running')
		await wrapper.vm.$nextTick()
		expect(wrapper.findAll('.activity-row__summary')).toHaveLength(1)
		expect(wrapper.text()).toContain('Empty deleted files')
		expect(wrapper.text()).toContain('In progress')
		emit('succeeded')
		await wrapper.vm.$nextTick()
		expect(wrapper.findAll('.activity-row__summary')).toHaveLength(1)
		expect(wrapper.text()).toContain('Completed')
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

test.each([false, true])('opens Active on start and keeps the panel only after interaction (%s)', async (interact) => {
	const config = useUserConfigStore(getPinia())
	const previous = config.userConfig.operation_auto_open
	config.userConfig.operation_auto_open = true
	const { wrapper } = mountOperations()
	const id = 'auto-open-' + interact
	const createdAt = Date.now()
	const emit = (status: string) => window.dispatchEvent(new CustomEvent('files:trash-cleanup', { detail: { id, createdAt, status } }))
	try {
		const panel = wrapper.get('aside')
		expect(panel.isVisible()).toBe(false)
		emit('running')
		await wrapper.vm.$nextTick()
		expect(panel.isVisible()).toBe(true)
		expect(panel.get('button[aria-pressed=true]').text()).toBe('Active')
		expect(wrapper.get('.file-activity__badge').text()).toBe('1')
		if (interact) {
			const all = panel.get('.file-activity__filters button')
			await all.trigger('pointerdown')
			await all.trigger('click')
		}
		emit('succeeded')
		await wrapper.vm.$nextTick()
		expect(panel.isVisible()).toBe(interact)
		expect(wrapper.find('.file-activity__badge').exists()).toBe(false)
		if (interact) {
			expect(panel.get('button[aria-pressed=true]').text()).toBe('All')
			expect(panel.text()).toContain('Completed')
		}
	} finally {
		emit('accepted')
		wrapper.destroy()
		config.userConfig.operation_auto_open = previous
	}
})
