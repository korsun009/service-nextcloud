<!--
  - SPDX-FileCopyrightText: 2025 Nextcloud GmbH and Nextcloud contributors
  - SPDX-License-Identifier: AGPL-3.0-or-later
-->

<script setup lang="ts">
import { mdiAccountOutline, mdiFolderOutline } from '@mdi/js'
import { t } from '@nextcloud/l10n'
import { onMounted, ref } from 'vue'
import NcAppSettingsSection from '@nextcloud/vue/components/NcAppSettingsSection'
import NcFormBox from '@nextcloud/vue/components/NcFormBox'
import NcFormBoxSwitch from '@nextcloud/vue/components/NcFormBoxSwitch'
import NcIconSvgWrapper from '@nextcloud/vue/components/NcIconSvgWrapper'
import NcRadioGroup from '@nextcloud/vue/components/NcRadioGroup'
import NcRadioGroupButton from '@nextcloud/vue/components/NcRadioGroupButton'
import { useUserConfigStore } from '../../store/userconfig.ts'
import { logger } from '../../utils/logger.ts'

const store = useUserConfigStore()
const loadingClickBehavior = ref(true)

onMounted(async () => {
	try {
		await store.refreshClickBehavior()
	} catch (error) {
		logger.warn('Could not refresh click behavior', { error })
	} finally {
		loadingClickBehavior.value = false
	}
})
</script>

<template>
	<NcAppSettingsSection
		id="settings"
		:name="t('files', 'General')">
		<NcFormBox>
			<NcFormBoxSwitch
				v-model="store.userConfig.sort_favorites_first"
				:label="t('files', 'Sort favorites first')"
				@update:modelValue="store.update('sort_favorites_first', $event)" />
			<NcFormBoxSwitch
				v-model="store.userConfig.sort_folders_first"
				:label="t('files', 'Sort folders before files')"
				@update:modelValue="store.update('sort_folders_first', $event)" />
			<NcFormBoxSwitch
				v-model="store.userConfig.folder_tree"
				:label="t('files', 'Enable folder tree view')"
				@update:modelValue="store.update('folder_tree', $event)" />
		</NcFormBox>
		<NcRadioGroup
			:model-value="store.userConfig.select_on_click ? 'select' : 'open'"
			:label="t('files', 'Mouse clicks')"
			@update:modelValue="store.update('select_on_click', $event === 'select')">
			<NcRadioGroupButton :disabled="loadingClickBehavior" :label="t('files', 'Single click opens')" value="open" />
			<NcRadioGroupButton :disabled="loadingClickBehavior" :label="t('files', 'Single click selects')" value="select" />
		</NcRadioGroup>
		<p class="hint" data-cy-files-click-default>
			{{ store.userConfig.select_on_click_default
				? t('files', 'Server default: Single click selects')
				: t('files', 'Server default: Single click opens') }}
		</p>
		<NcRadioGroup
			v-model="store.userConfig.default_view"
			:label="t('files', 'Default view')"
			@update:modelValue="store.update('default_view', $event)">
			<NcRadioGroupButton :label="t('files', 'All files')" value="files">
				<template #icon>
					<NcIconSvgWrapper :path="mdiFolderOutline" />
				</template>
			</NcRadioGroupButton>
			<NcRadioGroupButton :label="t('files', 'Personal files')" value="personal">
				<template #icon>
					<NcIconSvgWrapper :path="mdiAccountOutline" />
				</template>
			</NcRadioGroupButton>
		</NcRadioGroup>
	</NcAppSettingsSection>
</template>

<style scoped>
.hint {
	color: var(--color-text-maxcontrast);
	margin-block: 0;
}
</style>
