<script lang="ts">
	import PagePlaceholder from '#lib/components/PagePlaceholder.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from '@lucide/svelte/icons/tags';
</script>

<PagePlaceholder title={t('labels.title')} blurb={t('labels.blurb')} icon={Icon} />
