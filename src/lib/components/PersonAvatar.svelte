<script lang="ts">
	import type { Component } from 'svelte';
	import type { Avatar } from '#lib/people.js';
	import { cn } from '#lib/utils.js';
	import Cat from '@lucide/svelte/icons/cat';
	import Dog from '@lucide/svelte/icons/dog';
	import Rabbit from '@lucide/svelte/icons/rabbit';
	import Bird from '@lucide/svelte/icons/bird';
	import Fish from '@lucide/svelte/icons/fish';
	import Turtle from '@lucide/svelte/icons/turtle';
	import Squirrel from '@lucide/svelte/icons/squirrel';
	import Snail from '@lucide/svelte/icons/snail';
	import Rat from '@lucide/svelte/icons/rat';
	import Bug from '@lucide/svelte/icons/bug';
	import Panda from '@lucide/svelte/icons/panda';
	import Origami from '@lucide/svelte/icons/origami';
	import Shrimp from '@lucide/svelte/icons/shrimp';
	import Worm from '@lucide/svelte/icons/worm';
	import Flower from '@lucide/svelte/icons/flower';
	import Leaf from '@lucide/svelte/icons/leaf';
	import Sun from '@lucide/svelte/icons/sun';
	import Moon from '@lucide/svelte/icons/moon';
	import Star from '@lucide/svelte/icons/star';
	import Rocket from '@lucide/svelte/icons/rocket';
	import Ghost from '@lucide/svelte/icons/ghost';
	import Apple from '@lucide/svelte/icons/apple';
	import Cherry from '@lucide/svelte/icons/cherry';
	import Cookie from '@lucide/svelte/icons/cookie';
	import Sprout from '@lucide/svelte/icons/sprout';
	import TreePine from '@lucide/svelte/icons/tree-pine';
	import Cloud from '@lucide/svelte/icons/cloud';
	import Snowflake from '@lucide/svelte/icons/snowflake';
	import Anchor from '@lucide/svelte/icons/anchor';
	import Crown from '@lucide/svelte/icons/crown';
	import Gem from '@lucide/svelte/icons/gem';
	import Feather from '@lucide/svelte/icons/feather';
	import PawPrint from '@lucide/svelte/icons/paw-print';
	import Bot from '@lucide/svelte/icons/bot';
	import UserRound from '@lucide/svelte/icons/user-round';

	const ICONS: Record<string, Component<{ class?: string }>> = {
		cat: Cat,
		dog: Dog,
		rabbit: Rabbit,
		bird: Bird,
		fish: Fish,
		turtle: Turtle,
		squirrel: Squirrel,
		snail: Snail,
		rat: Rat,
		bug: Bug,
		panda: Panda,
		origami: Origami,
		shrimp: Shrimp,
		worm: Worm,
		flower: Flower,
		leaf: Leaf,
		sun: Sun,
		moon: Moon,
		star: Star,
		rocket: Rocket,
		ghost: Ghost,
		apple: Apple,
		cherry: Cherry,
		cookie: Cookie,
		sprout: Sprout,
		'tree-pine': TreePine,
		cloud: Cloud,
		snowflake: Snowflake,
		anchor: Anchor,
		crown: Crown,
		gem: Gem,
		feather: Feather,
		'paw-print': PawPrint,
		bot: Bot,
		'user-round': UserRound
	};

	let {
		avatar,
		name = '',
		class: className = ''
	}: {
		/** null: no one (a muted placeholder). */
		avatar: Avatar | null | undefined;
		/** For the picture's text alternative; empty when the name is shown next to it. */
		name?: string;
		class?: string;
	} = $props();

	const Icon = $derived(ICONS[avatar?.icon ?? ''] ?? UserRound);
</script>

<span
	role={name ? 'img' : undefined}
	aria-label={name || undefined}
	aria-hidden={name ? undefined : 'true'}
	class={cn(
		'inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-white select-none',
		!avatar && 'bg-muted text-muted-foreground',
		className
	)}
	style:background-color={avatar && !avatar.photo ? avatar.color : undefined}
>
	{#if avatar?.photo}
		<img src={avatar.photo} alt="" class="size-full object-cover" draggable="false" />
	{:else}
		<Icon class="size-[55%]" />
	{/if}
</span>
