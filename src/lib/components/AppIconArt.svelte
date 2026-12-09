<script lang="ts" module>
	export const APP_ICONS = [
		'book-open',
		'book-heart',
		'book-open-text',
		'library',
		'bookmark',
		'notebook-pen',
		'scroll-text',
		'feather',
		'glasses',
		'coffee',
		'lamp-desk',
		'sparkles',
		'star',
		'moon',
		'leaf',
		'cat',
		'bird',
		'rabbit',
		'origami'
	] as const;
</script>

<script lang="ts">
	import type { Component } from 'svelte';
	import { cn } from '#lib/utils.js';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import BookHeart from '@lucide/svelte/icons/book-heart';
	import BookOpenText from '@lucide/svelte/icons/book-open-text';
	import Library from '@lucide/svelte/icons/library';
	import Bookmark from '@lucide/svelte/icons/bookmark';
	import NotebookPen from '@lucide/svelte/icons/notebook-pen';
	import ScrollText from '@lucide/svelte/icons/scroll-text';
	import Feather from '@lucide/svelte/icons/feather';
	import Glasses from '@lucide/svelte/icons/glasses';
	import Coffee from '@lucide/svelte/icons/coffee';
	import LampDesk from '@lucide/svelte/icons/lamp-desk';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Star from '@lucide/svelte/icons/star';
	import Moon from '@lucide/svelte/icons/moon';
	import Leaf from '@lucide/svelte/icons/leaf';
	import Cat from '@lucide/svelte/icons/cat';
	import Bird from '@lucide/svelte/icons/bird';
	import Rabbit from '@lucide/svelte/icons/rabbit';
	import Origami from '@lucide/svelte/icons/origami';

	const ICONS: Record<string, Component<{ class?: string; strokeWidth?: number }>> = {
		'book-open': BookOpen,
		'book-heart': BookHeart,
		'book-open-text': BookOpenText,
		library: Library,
		bookmark: Bookmark,
		'notebook-pen': NotebookPen,
		'scroll-text': ScrollText,
		feather: Feather,
		glasses: Glasses,
		coffee: Coffee,
		'lamp-desk': LampDesk,
		sparkles: Sparkles,
		star: Star,
		moon: Moon,
		leaf: Leaf,
		cat: Cat,
		bird: Bird,
		rabbit: Rabbit,
		origami: Origami
	};

	/** An app icon made of a symbol on a colour; also drawn into the PNG (see app-icon.svelte.ts). */
	let {
		icon,
		color,
		class: className = '',
		ref = $bindable(null)
	}: { icon: string; color: string; class?: string; ref?: HTMLElement | null } = $props();

	const Icon = $derived(ICONS[icon] ?? BookOpen);
</script>

<span
	bind:this={ref}
	aria-hidden="true"
	class={cn('inline-flex items-center justify-center overflow-hidden text-white', className)}
	style:background={`linear-gradient(145deg, ${color}, color-mix(in oklab, ${color} 70%, black))`}
>
	<Icon class="size-[56%]" strokeWidth={1.75} />
</span>
