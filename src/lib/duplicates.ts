export interface DupBook {
	id: string;
	isbn13: string | null;
	title: string;
	authors: string[];
	titleKey: string;
	authorKeys: string[];
	duplicateDismissedWith: string[];
}

export function normalize(s: string): string {
	return s
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

export function titleKey(title: string): string {
	return normalize(title).replace(/^(?:the|a|an)\s+/, '');
}

export function authorKey(name: string): string {
	return normalize(name).split(' ').filter(Boolean).sort().join(' ');
}

function bigrams(s: string): Map<string, number> {
	const m = new Map<string, number>();
	for (let i = 0; i < s.length - 1; i++) {
		const g = s.slice(i, i + 2);
		m.set(g, (m.get(g) ?? 0) + 1);
	}
	return m;
}

/** Sørensen–Dice coefficient on character bigrams, 0..1. */
export function similarity(a: string, b: string): number {
	if (!a || !b) return 0;
	if (a === b) return 1;
	if (a.length < 2 || b.length < 2) return 0;
	const ba = bigrams(a);
	const bb = bigrams(b);
	let overlap = 0;
	for (const [g, n] of ba) overlap += Math.min(n, bb.get(g) ?? 0);
	return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

export function findExactDuplicates<T extends DupBook>(isbn13: string, books: T[]): T[] {
	return books.filter((b) => b.isbn13 === isbn13);
}

function dismissed(a: DupBook, b: DupBook): boolean {
	return a.duplicateDismissedWith.includes(b.id) || b.duplicateDismissedWith.includes(a.id);
}

export function isPossibleDuplicate(a: DupBook, b: DupBook): boolean {
	if (a.id === b.id || dismissed(a, b)) return false;
	if (!a.titleKey || !b.titleKey) return false;
	const sim = similarity(a.titleKey, b.titleKey);
	if (a.authorKeys.length === 0 || b.authorKeys.length === 0) return sim === 1;
	if (sim < 0.85) return false;
	return a.authorKeys.some((k) => b.authorKeys.includes(k));
}

export function findPossibleDuplicateGroups<T extends DupBook>(books: T[]): T[][] {
	const parent = books.map((_, i) => i);
	const find = (i: number): number => {
		while (parent[i] !== i) {
			parent[i] = parent[parent[i]];
			i = parent[i];
		}
		return i;
	};
	const union = (i: number, j: number) => {
		parent[find(i)] = find(j);
	};
	for (let i = 0; i < books.length; i++) {
		for (let j = i + 1; j < books.length; j++) {
			const a = books[i];
			const b = books[j];
			const exact = a.isbn13 !== null && a.isbn13 === b.isbn13 && !dismissed(a, b) && a.id !== b.id;
			if (exact || isPossibleDuplicate(a, b)) union(i, j);
		}
	}
	const groups = new Map<number, T[]>();
	books.forEach((b, i) => {
		const r = find(i);
		const g = groups.get(r);
		if (g) g.push(b);
		else groups.set(r, [b]);
	});
	return [...groups.values()].filter((g) => g.length > 1);
}
