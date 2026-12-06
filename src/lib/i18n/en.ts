export const en = {
	common: {
		comingSoon: 'Coming soon',
		emptyShelf: 'This shelf is still empty.'
	},
	nav: {
		main: 'Main',
		library: 'Library',
		scan: 'Scan',
		labels: 'Labels',
		duplicates: 'Duplicates',
		settings: 'Settings'
	},
	library: {
		title: 'Library',
		blurb: 'Your books, cover first.'
	},
	scan: {
		title: 'Scan',
		blurb: 'Add books by scanning a barcode.',
		duplicateFound: 'You already own "{title}".'
	},
	book: {},
	labels: {
		title: 'Labels',
		blurb: 'Organise your books with labels.'
	},
	duplicates: {
		title: 'Duplicates',
		blurb: 'Spot books you own twice.'
	},
	settings: {
		title: 'Settings',
		blurb: 'Preferences and data.'
	}
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type Dictionary = Widen<typeof en>;
