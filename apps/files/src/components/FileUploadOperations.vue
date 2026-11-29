<!--
  - SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<template>
	<div class="upload-operations">
		<NcButton
			ref="trigger"
			data-cy-files-upload-operations
			:aria-controls="panelId"
			:aria-expanded="open"
			:aria-label="title"
			:title="title"
			:variant="open ? 'secondary' : 'tertiary'"
			@click="setOpen(!open)">
			<template #icon>
				<NcIconSvgWrapper :path="mdiCloudUploadOutline" :size="20" />
				<span v-if="active.length" class="upload-operations__count" aria-hidden="true">
					{{ active.length }}
				</span>
			</template>
		</NcButton>

		<aside
			v-show="open"
			:id="panelId"
			:aria-labelledby="headingId"
			class="upload-operations__panel"
			@keydown.esc.stop="setOpen(false)">
			<div class="upload-operations__heading">
				<h2 :id="headingId" ref="heading" tabindex="-1">
					{{ title }}
				</h2>
				<NcButton
					:aria-label="t('files', 'Close file operations')"
					variant="tertiary"
					@click="setOpen(false)">
					<template #icon>
						<NcIconSvgWrapper :path="mdiClose" :size="20" />
					</template>
				</NcButton>
			</div>
			<p class="upload-operations__note">
				{{ t('files', 'Uploads from this tab') }}
			</p>

			<p v-if="isPreparing || isReading" role="status">
				{{ t('files', 'Preparing uploads') }}
			</p>
			<p v-else-if="!active.length && !recent.length" role="status">
				{{ t('files', 'No uploads yet') }}
			</p>
			<NcButton
				v-if="isReading"
				data-cy-files-upload-cancel-preparation
				:aria-label="t('files', 'Cancel upload preparation')"
				variant="tertiary"
				@click="cancelPreparation">
				{{ t('files', 'Cancel') }}
			</NcButton>

			<ul v-if="active.length" class="upload-operations__list" :aria-label="t('files', 'Active uploads')">
				<li v-for="upload in active" :key="upload.id" class="upload-operations__item">
					<div class="upload-operations__row">
						<div>
							<bdi class="upload-operations__name">{{ upload.name }}</bdi>
							<p class="upload-operations__status">
								{{ statusText[upload.status] }}
							</p>
						</div>
						<NcButton
							v-if="upload.canCancel"
							data-cy-files-upload-cancel
							:aria-label="t('files', 'Cancel upload of {file}', { file: upload.name })"
							variant="tertiary"
							@click="cancel(upload.id)">
							{{ t('files', 'Cancel') }}
						</NcButton>
					</div>
					<template v-if="upload.status === UploadStatus.UPLOADING && upload.size > 0">
						<progress
							:aria-label="t('files', 'Upload progress for {file}', { file: upload.name })"
							:max="upload.size"
							:value="upload.uploaded" />
						<p class="upload-operations__status">
							{{ t('files', '{sent} of {total}', {
								sent: formatFileSize(upload.uploaded, true),
								total: formatFileSize(upload.size, true),
							}) }}
						</p>
					</template>
				</li>
			</ul>

			<template v-if="recent.length">
				<h3 :id="recentHeadingId">
					{{ t('files', 'Recent uploads') }}
				</h3>
				<ul class="upload-operations__list" :aria-labelledby="recentHeadingId">
					<li v-for="upload in recent" :key="upload.id" class="upload-operations__item">
						<bdi class="upload-operations__name">{{ upload.name || t('files', 'Upload batch') }}</bdi>
						<p
							class="upload-operations__status"
							:class="{ 'upload-operations__status--failed': upload.status === UploadStatus.FAILED }">
							{{ statusText[upload.status] }}
						</p>
					</li>
				</ul>
			</template>
		</aside>
	</div>
</template>

<script setup lang="ts">
import { mdiClose, mdiCloudUploadOutline } from '@mdi/js'
import { formatFileSize } from '@nextcloud/files'
import { t } from '@nextcloud/l10n'
import { getUploader, UploadStatus } from '@nextcloud/upload'
import { nextTick, ref } from 'vue'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcIconSvgWrapper from '@nextcloud/vue/components/NcIconSvgWrapper'
import { observeUploadOperations } from '../store/uploadOperations.ts'

const panelId = 'files-upload-operations'
const headingId = `${panelId}-title`
const recentHeadingId = `${panelId}-recent`
const title = t('files', 'File operations')
const statusText: Record<UploadStatus, string> = {
	[UploadStatus.INITIALIZED]: t('files', 'Waiting to upload'),
	[UploadStatus.UPLOADING]: t('files', 'Uploading'),
	[UploadStatus.ASSEMBLING]: t('files', 'Assembling file on the server'),
	[UploadStatus.FINISHED]: t('files', 'Uploaded'),
	[UploadStatus.CANCELLED]: t('files', 'Upload cancelled'),
	[UploadStatus.FAILED]: t('files', 'Upload failed'),
}

const { active, isPreparing, isReading, recent, cancel, cancelPreparation } = observeUploadOperations(getUploader())
const open = ref(false)
const heading = ref<HTMLHeadingElement>()
const trigger = ref<InstanceType<typeof NcButton>>()

/**
 * @param expanded Whether to show the upload operations panel
 */
async function setOpen(expanded: boolean) {
	open.value = expanded
	await nextTick()
	if (open.value) {
		heading.value?.focus()
	} else {
		(trigger.value?.$el as HTMLElement | undefined)?.focus()
	}
}
</script>

<style lang="scss" scoped>
.upload-operations {
	&__count {
		position: absolute;
		inset-block-start: 0;
		inset-inline-end: 0;
		min-width: 1rem;
		padding-inline: 3px;
		border-radius: var(--border-radius-pill);
		background: var(--color-primary-element);
		color: var(--color-primary-element-text);
		font-size: .7rem;
		line-height: 1rem;
		text-align: center;
	}

	&__panel {
		position: absolute;
		z-index: 55;
		inset-block-start: calc(100% + var(--default-grid-baseline));
		inset-inline-end: 0;
		width: min(360px, 100%);
		max-height: min(65dvh, 36rem);
		overflow: auto;
		padding: 12px;
		border: 1px solid var(--color-border);
		border-radius: var(--border-radius-large);
		background: var(--color-main-background);
		color: var(--color-main-text);
		box-shadow: 0 4px 16px var(--color-box-shadow);
		scrollbar-gutter: stable;

		h2, h3, p {
			margin: 0;
		}

		h3 {
			margin-block: 16px 6px;
		}
	}

	&__heading,
	&__row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	&__note {
		padding-block-end: 8px;
		color: var(--color-text-maxcontrast);
	}

	&__list {
		display: grid;
		gap: 8px;
		padding: 0;
		margin: 0;
		list-style: none;
	}

	&__item {
		padding: 8px;
		border: 1px solid var(--color-border);
		border-radius: var(--border-radius);

		progress {
			display: block;
			width: 100%;
			height: 8px;
			margin-block: 8px 4px;
			accent-color: var(--color-primary-element);
		}
	}

	&__name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	&__status {
		color: var(--color-text-maxcontrast);

		&--failed {
			color: var(--color-error-text);
		}
	}
}
</style>
