<script lang="ts">
	import PagePlaceholder from '#lib/components/PagePlaceholder.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from '@lucide/svelte/icons/scan-line';
</script>

<PagePlaceholder title={t('scan.title')} blurb={t('scan.blurb')} icon={Icon} />
