<!--
  - SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->
<template>
	<div ref="root" class="file-activity">
		<NcButton
			ref="trigger"
			data-cy-files-upload-operations
			:aria-controls="panelId"
			:aria-expanded="open"
			:aria-label="triggerLabel"
			:title="triggerLabel"
			:variant="open || activeCount ? 'secondary' : 'tertiary'"
			@click="setOpen(!open)">
			<template #icon>
				<NcIconSvgWrapper :path="mdiFormatListChecks" :size="20" />
			</template>
			<span class="file-activity__trigger-label">{{ t('files', 'Operations') }}</span>
			<span
				v-if="activeCount || issues"
				class="file-activity__badge"
				:class="{ 'file-activity__badge--issue': !activeCount }"
				aria-hidden="true">{{ activeCount || issues }}</span>
		</NcButton>
		<aside
			v-show="open"
			:id="panelId"
			:aria-labelledby="panelId + '-title'"
			class="file-activity__panel"
			@keydown.esc.stop="setOpen(false)">
			<header>
				<h2 :id="panelId + '-title'" ref="heading" tabindex="-1">
					{{ t('files', 'File operations') }}
				</h2>
				<NcButton :aria-label="t('files', 'Close file operations')" variant="tertiary" @click="setOpen(false)">
					<template #icon>
						<NcIconSvgWrapper :path="mdiClose" :size="18" />
					</template>
				</NcButton>
			</header>
			<div class="file-activity__filters" role="group" :aria-label="t('files', 'Filter operations')">
				<button
					v-for="tab in filters"
					:key="tab.id"
					type="button"
					:aria-pressed="filter === tab.id"
					@click="filter = tab.id">
					{{ tab.label }}
				</button>
			</div>
			<div class="file-activity__body">
				<p v-if="activity.stale.value" role="status">
					{{ t('files', 'Could not refresh server operations') }}
					<button type="button" @click="activity.refresh()">
						{{ t('files', 'Retry') }}
					</button>
				</p>
				<div v-if="(transfers.isPreparing.value || transfers.isReading.value) && filter !== 'issues'" class="file-activity__preparing">
					<span role="status">{{ t('files', 'Preparing uploads') }}</span>
					<NcButton
						v-if="transfers.isReading.value"
						data-cy-files-upload-cancel-preparation
						variant="tertiary"
						:aria-label="t('files', 'Cancel upload preparation')"
						@click="transfers.cancelPreparation()">
						{{ t('files', 'Cancel') }}
					</NcButton>
				</div>
				<ul v-if="open && visible.length" class="file-activity__list">
					<FileActivityRow
						v-for="card in visible"
						:key="card.id"
						:card="card"
						:failed-load="activity.detailError.value.has(card.id)"
						@expand="card.serverId && activity.expand(card.serverId, $event)"
						@cancel="transfers.cancel" />
				</ul>
				<p v-else-if="!transfers.isPreparing.value && !transfers.isReading.value" class="file-activity__empty" role="status">
					{{ emptyText }}
				</p>
			</div>
		</aside>
	</div>
</template>

<script setup lang="ts">
import { mdiClose, mdiFormatListChecks } from '@mdi/js'
import { t } from '@nextcloud/l10n'
import { getUploader } from '@nextcloud/files/upload'
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import NcButton from '@nextcloud/vue/components/NcButton'
import NcIconSvgWrapper from '@nextcloud/vue/components/NcIconSvgWrapper'
import FileActivityRow from './FileActivityRow.vue'
import { useOperationCards } from '../composables/useOperationCards.ts'

const panelId = 'files-operation-activity'
const { cards, activity, transfers } = useOperationCards(getUploader())
const open = ref(false)
const root = ref<HTMLElement>()
const heading = ref<HTMLHeadingElement>()
const trigger = ref<InstanceType<typeof NcButton>>()
const filter = ref<'all' | 'active' | 'issues'>('all')
const filters = [
	{ id: 'all', label: t('files', 'All') },
	{ id: 'active', label: t('files', 'Active') },
	{ id: 'issues', label: t('files', 'Needs attention') },
] as const
const activeCount = computed(() => cards.value.filter((c) => c.active).length)
const issues = computed(() => cards.value.filter((c) => c.issues > 0).length)
const triggerLabel = computed(() => activeCount.value
	? t('files', 'File operations, {count} active', { count: activeCount.value })
	: issues.value ? t('files', 'File operations, {count} need attention', { count: issues.value }) : t('files', 'File operations'))
const visible = computed(() => cards.value.filter((c) => filter.value === 'all' || (filter.value === 'active' ? c.active : c.issues > 0)))
const emptyText = computed(() => filter.value === 'active'
	? t('files', 'No active operations')
	: filter.value === 'issues' ? t('files', 'No operations need attention') : t('files', 'No recent operations'))
/**
 *
 * @param expanded Requested panel visibility
 */
async function setOpen(expanded: boolean) {
	open.value = expanded
	await nextTick()
	if (open.value) {
		heading.value?.focus()
		void activity.refresh()
	} else {
		(trigger.value?.$el as HTMLElement | undefined)?.focus()
	}
}
/**
 *
 * @param event Pointer event on the document
 */
function outside(event: Event) {
	if (open.value && event.target instanceof Node && !root.value?.contains(event.target)) {
		open.value = false
	}
}
onMounted(() => document.addEventListener('pointerdown', outside))
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside))
</script>

<style lang="scss" scoped>
.file-activity {
	flex-shrink: 0;
	&__badge {
		display: inline-grid; place-items: center; min-width: 1.35em; height: 1.35em;
		margin-inline-start: 4px; padding-inline: 3px; border-radius: var(--border-radius-pill);
		background: var(--color-primary-element); color: var(--color-primary-element-text);
		font-size: .85em; font-variant-numeric: tabular-nums;
		&--issue { background: var(--color-error); color: var(--color-main-background); }
	}
	&__panel {
		position: absolute; z-index: 55; inset-block-start: calc(100% + 4px); inset-inline-end: 4px;
		width: min(390px, calc(100% - 8px)); max-height: min(65dvh, 37rem);
		display: flex; flex-direction: column; padding: 8px; border: 1px solid var(--color-border);
		border-radius: var(--border-radius-large); background: var(--color-main-background);
		color: var(--color-main-text); box-shadow: 0 6px 24px var(--color-box-shadow);
		header { display: flex; align-items: center; justify-content: space-between; padding-inline-start: 8px; }
		h2 { margin: 0; font-size: 1.14rem; font-weight: 650; }
	}
	&__filters {
		display: flex; gap: 4px; padding: 4px 4px 8px; border-block-end: 1px solid var(--color-border);
		button { margin: 0; padding: 4px 10px; min-height: 32px; border: 0; background: transparent; color: var(--color-text-maxcontrast); }
		button[aria-pressed=true] { border-radius: var(--border-radius-pill); background: var(--color-primary-element-light); color: var(--color-primary-element-light-text); }
	}
	&__body { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
	&__list { list-style: none; margin: 0; padding: 2px 0; }
	&__empty { padding: 20px 10px; text-align: center; color: var(--color-text-maxcontrast); }
	&__preparing { padding: 6px 10px; display: flex; justify-content: space-between; align-items: center; }
}
@media (max-width: 1000px) {
	.file-activity__trigger-label { display: none; }
}
</style>
