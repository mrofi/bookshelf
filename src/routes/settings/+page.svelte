<script lang="ts">
	import PagePlaceholder from '#lib/components/PagePlaceholder.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from '@lucide/svelte/icons/settings';
</script>

<PagePlaceholder title={t('settings.title')} blurb={t('settings.blurb')} icon={Icon} />
