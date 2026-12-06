<script lang="ts">
	import PagePlaceholder from '#lib/components/PagePlaceholder.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import Icon from '@lucide/svelte/icons/book-open';
</script>

<PagePlaceholder title={t('library.title')} blurb={t('library.blurb')} icon={Icon} />
