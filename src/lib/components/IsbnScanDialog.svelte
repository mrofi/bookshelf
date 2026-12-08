<script lang="ts">
	import ZapIcon from '@lucide/svelte/icons/zap';
	import ZapOffIcon from '@lucide/svelte/icons/zap-off';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { parseIsbn } from '#lib/isbn.js';
	import { CameraUnavailableError, startScanner, type ScannerHandle } from '#lib/scanner/camera.js';
	import { t } from '#lib/i18n/index.svelte.js';

	/** Scans one ISBN barcode and hands it back; used to fill a form field. */
	let { open = $bindable(false), onscan }: { open?: boolean; onscan: (isbn13: string) => void } =
		$props();

	let video = $state<HTMLVideoElement>();
	let status = $state<'starting' | 'active' | 'denied' | 'insecure' | 'failed'>('starting');
	let torchAvailable = $state(false);
	let torchOn = $state(false);
	let handle: ScannerHandle | null = null;

	$effect(() => {
		if (!open || !video) return;
		const el = video;
		let cancelled = false;
		let done = false;
		status = 'starting';
		torchOn = false;
		startScanner(el, (raw) => {
			const parsed = parseIsbn(raw);
			if (!parsed || done) return; // cameras misread; wait for a valid one
			done = true;
			navigator.vibrate?.(60);
			onscan(parsed.isbn13);
			open = false;
		})
			.then((h) => {
				if (cancelled) return h.stop();
				handle = h;
				torchAvailable = !!h.torch;
				status = 'active';
			})
			.catch((e) => {
				if (cancelled) return;
				status = e instanceof CameraUnavailableError ? e.reason : 'failed';
			});
		return () => {
			cancelled = true;
			handle?.stop();
			handle = null;
			torchAvailable = false;
		};
	});

	async function toggleTorch() {
		const next = !torchOn;
		try {
			await handle?.torch?.(next);
			torchOn = next;
		} catch {
			torchAvailable = false;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-w-sm">
		<Dialog.Header>
			<Dialog.Title>{t('book.form.scanIsbn')}</Dialog.Title>
			<Dialog.Description>{t('scan.hint')}</Dialog.Description>
		</Dialog.Header>
		<div
			class="relative aspect-[4/3] w-full overflow-hidden rounded-lg bg-black"
			class:hidden={status !== 'starting' && status !== 'active'}
		>
			<video bind:this={video} class="size-full object-cover" playsinline muted></video>
			{#if status === 'starting'}
				<p class="absolute inset-0 flex items-center justify-center text-sm text-white/80">
					{t('scan.startingCamera')}
				</p>
			{/if}
			<div class="pointer-events-none absolute inset-0 flex items-center justify-center">
				<div
					class="h-1/2 w-5/6 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
				></div>
			</div>
			{#if torchAvailable}
				<Button
					size="icon"
					variant="secondary"
					class="absolute top-2 right-2"
					aria-pressed={torchOn}
					aria-label={torchOn ? t('scan.torchOff') : t('scan.torchOn')}
					onclick={toggleTorch}
				>
					{#if torchOn}<ZapOffIcon />{:else}<ZapIcon />{/if}
				</Button>
			{/if}
		</div>
		{#if status !== 'starting' && status !== 'active'}
			<p class="text-sm text-muted-foreground" role="alert">
				{t(`scan.cameraUnavailable.${status}`)}
			</p>
		{/if}
	</Dialog.Content>
</Dialog.Root>
