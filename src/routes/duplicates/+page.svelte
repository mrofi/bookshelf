<script lang="ts">
	import PagePlaceholder from '#lib/components/PagePlaceholder.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from '@lucide/svelte/icons/copy-check';
</script>

<PagePlaceholder title={t('duplicates.title')} blurb={t('duplicates.blurb')} icon={Icon} />
