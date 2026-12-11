<script lang="ts">
	import { toast } from 'svelte-sonner';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import SendHorizontal from '@lucide/svelte/icons/send-horizontal';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import Check from '@lucide/svelte/icons/check';
	import Globe from '@lucide/svelte/icons/globe';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { db, type Book, type Label, type LabelValue } from '#lib/db/schema.js';
	import { normalizeTags, updateBook } from '#lib/db/books.js';
	import type { Person } from '#lib/people.js';
	import { NoAiProviderError } from '#lib/ai/analyze.js';
	import { PROVIDER_LABELS, type ProviderId } from '#lib/ai/providers.js';
	import { applyChanges, PRESETS, type Change, type Plan, type Turn } from '#lib/ai/assistant.js';
	import { askLibrary, labelValueId } from '#lib/ai/assistant-run.js';
	import { i18n, t } from '#lib/i18n/index.svelte.js';

	let {
		open = $bindable(false),
		books,
		selected = false,
		labels,
		values,
		people
	}: {
		open?: boolean;
		/** The books the AI reads: the whole library, or the selected ones. */
		books: Book[];
		selected?: boolean;
		labels: Label[];
		values: LabelValue[];
		people: Person[];
	} = $props();

	interface Exchange {
		request: string;
		/** What the bubble shows (a chip's name for a preset request). */
		shown: string;
		plan?: Plan & { provider: ProviderId };
		error?: string;
		noKey?: boolean;
		/** Indexes of the changes kept (all, at first). */
		keep: Set<number>;
		applied?: number;
	}
	let talk = $state<Exchange[]>([]);
	let input = $state('');
	let busy = $state(false);
	/** Lets the AI search the web: needed for prices and facts not in the library; costs more. */
	let search = $state(false);
	let applying = $state(false);
	let scroller = $state<HTMLElement | null>(null);

	const titleOf = (id: string) => books.find((b) => b.id === id)?.title ?? '';
	const fieldName = (what: string) => {
		const key = `assistant.fields.${what}`;
		const s = t(key);
		return s === key ? what : s;
	};

	function history(): Turn[] {
		return talk.flatMap((x) => [
			{ role: 'user' as const, text: x.request },
			...(x.plan ? [{ role: 'ai' as const, text: x.plan.answer }] : [])
		]);
	}

	async function send(request: string, shown = request) {
		request = request.trim();
		if (!request || busy) return;
		const before = history();
		const x: Exchange = { request, shown: shown.trim(), keep: new Set() };
		talk = [...talk, x];
		input = '';
		busy = true;
		scrollDown();
		const i = talk.length - 1;
		try {
			const plan = await askLibrary(
				{ books: $state.snapshot(books) as Book[], labels, values, people },
				request,
				before,
				{ selected, locale: i18n.locale, search }
			);
			talk[i] = { ...talk[i]!, plan, keep: new Set(plan.changes.map((_, n) => n)) };
		} catch (e) {
			talk[i] = {
				...talk[i]!,
				noKey: e instanceof NoAiProviderError,
				error: e instanceof Error ? e.message : String(e)
			};
		} finally {
			busy = false;
			scrollDown();
		}
	}

	function scrollDown() {
		requestAnimationFrame(() =>
			scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' })
		);
	}

	function toggle(i: number, n: number) {
		const keep = new Set(talk[i]!.keep);
		if (keep.has(n)) keep.delete(n);
		else keep.add(n);
		talk[i] = { ...talk[i]!, keep };
	}

	async function apply(i: number) {
		const x = talk[i]!;
		if (!x.plan || applying) return;
		const chosen = x.plan.changes.filter((_, n) => x.keep.has(n));
		if (!chosen.length) return;
		applying = true;
		try {
			const n = await applyChanges(chosen as Change[], {
				getBook: (id) => db.books.get(id),
				updateBook,
				valueId: labelValueId,
				normalizeTags
			});
			talk[i] = { ...x, applied: n };
			toast.success(t('assistant.applied', { count: n }));
		} catch (e) {
			toast.error(t('assistant.applyFailed', { message: e instanceof Error ? e.message : '' }));
		} finally {
			applying = false;
		}
	}

	/** The changes of one reply, by book, for the preview. */
	function byBook(changes: Change[]) {
		const groups = new Map<string, { change: Change; n: number }[]>();
		changes.forEach((change, n) =>
			groups.set(change.bookId, [...(groups.get(change.bookId) ?? []), { change, n }])
		);
		return [...groups];
	}
</script>

<Sheet.Root bind:open>
	<!-- The base sheet's data-[side=bottom]:h-auto outranks a plain height (attribute selector):
	     set it with the same variant, or the sheet grows with the chat and its header and close
	     button go off the top of the screen. -->
	<Sheet.Content
		side="bottom"
		class="mx-auto flex h-[90dvh] max-h-[90dvh] max-w-3xl flex-col gap-0 rounded-t-2xl p-0 data-[side=bottom]:h-[90dvh]"
	>
		<Sheet.Header class="border-b border-border">
			<Sheet.Title class="flex items-center gap-2">
				<Sparkles class="size-5" />{t('assistant.title')}
			</Sheet.Title>
			<Sheet.Description>
				{selected
					? t('assistant.scopeSelected', { count: books.length })
					: t('assistant.scopeAll', { count: books.length })}
			</Sheet.Description>
		</Sheet.Header>

		<div bind:this={scroller} class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
			{#if !talk.length}
				<p class="text-sm text-muted-foreground">{t('assistant.intro')}</p>
				<p class="text-xs text-muted-foreground">{t('assistant.privacy')}</p>
			{/if}
			{#each talk as x, i (i)}
				<div
					class="self-end rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground"
				>
					{x.shown}
				</div>
				{#if x.error}
					<div class="rounded-xl border border-destructive/40 p-3 text-sm">
						{#if x.noKey}
							{t('related.noKey')}
							<Button
								variant="link"
								class="h-auto p-0"
								href="/settings#ai"
								onclick={() => (open = false)}
							>
								{t('related.openSettings')}
							</Button>
						{:else}
							{t('assistant.failed', { message: x.error })}
						{/if}
					</div>
				{:else if x.plan}
					{@const plan = x.plan}
					<div class="flex flex-col gap-3 rounded-2xl rounded-bl-sm bg-muted p-3 text-sm">
						{#if plan.answer}<p class="whitespace-pre-line">{plan.answer}</p>{/if}
						{#if plan.bookIds.length}
							<div class="flex flex-wrap gap-1.5">
								{#each plan.bookIds as id (id)}
									<a
										href="/book/{id}"
										class="rounded-full border border-border bg-background px-2.5 py-1 text-xs hover:bg-accent"
										onclick={() => (open = false)}
									>
										{titleOf(id)}
									</a>
								{/each}
							</div>
						{/if}
						<p class="text-xs text-muted-foreground">{PROVIDER_LABELS[plan.provider]}</p>
					</div>
					{#if plan.changes.length}
						<section class="flex flex-col gap-2 rounded-xl border border-border p-3">
							<h3 class="text-sm font-semibold">
								{t('assistant.changesTitle', { count: plan.changes.length })}
							</h3>
							{#each byBook(plan.changes) as [bookId, rows] (bookId)}
								<div class="flex flex-col gap-1 border-t border-border pt-2">
									<p class="truncate text-sm font-medium">{titleOf(bookId)}</p>
									{#each rows as { change, n } (n)}
										<label class="flex items-start gap-2 py-1 text-sm">
											<Checkbox
												checked={x.keep.has(n)}
												disabled={x.applied !== undefined}
												onCheckedChange={() => toggle(i, n)}
												class="mt-0.5"
											/>
											<span class="min-w-0 flex-1">
												<span class="font-medium">{fieldName(change.what)}:</span>
												{#if change.before}<span class="text-muted-foreground line-through">
														{change.before}
													</span>
													→{/if}
												<span>{change.after || t('assistant.empty')}</span>
												{#if change.reason}
													<span class="block text-xs text-muted-foreground">{change.reason}</span>
												{/if}
											</span>
										</label>
									{/each}
								</div>
							{/each}
							{#if x.applied !== undefined}
								<p class="flex items-center gap-1.5 text-sm text-primary">
									<Check class="size-4" />{t('assistant.applied', { count: x.applied })}
								</p>
							{:else}
								<Button onclick={() => apply(i)} disabled={applying || x.keep.size === 0}>
									{#if applying}<LoaderCircle class="animate-spin" />{/if}
									{t('assistant.apply', { count: x.keep.size })}
								</Button>
							{/if}
						</section>
					{/if}
				{:else}
					<p class="flex items-center gap-2 text-sm text-muted-foreground">
						<LoaderCircle class="size-4 animate-spin" />{t('assistant.thinking')}
					</p>
				{/if}
			{/each}
		</div>

		<div
			class="flex flex-col gap-2 border-t border-border p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
		>
			<div class="flex flex-wrap gap-2">
				<Button
					variant={search ? 'default' : 'outline'}
					size="sm"
					class="rounded-full"
					aria-pressed={search}
					title={t('assistant.searchHint')}
					onclick={() => (search = !search)}
				>
					<Globe />{t('assistant.search')}
				</Button>
				{#each Object.keys(PRESETS) as key (key)}
					<Button
						variant="secondary"
						size="sm"
						class="rounded-full"
						disabled={busy}
						onclick={() =>
							send(PRESETS[key as keyof typeof PRESETS], t(`assistant.presets.${key}`))}
					>
						{t(`assistant.presets.${key}`)}
					</Button>
				{/each}
			</div>
			<form
				class="flex items-end gap-2"
				onsubmit={(e) => {
					e.preventDefault();
					void send(input);
				}}
			>
				<Textarea
					rows={1}
					class="max-h-32 min-h-11 flex-1 resize-none"
					placeholder={t('assistant.placeholder')}
					bind:value={input}
					onkeydown={(e) => {
						if (e.key === 'Enter' && !e.shiftKey) {
							e.preventDefault();
							void send(input);
						}
					}}
				/>
				<Button
					type="submit"
					size="icon"
					class="size-11"
					disabled={busy || !input.trim()}
					aria-label={t('assistant.send')}
				>
					{#if busy}<LoaderCircle class="animate-spin" />{:else}<SendHorizontal />{/if}
				</Button>
			</form>
		</div>
	</Sheet.Content>
</Sheet.Root>
