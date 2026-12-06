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
		blurb: 'Your books, cover first.',
		untitled: 'Untitled',
		search: 'Search title, author, ISBN',
		clearSearch: 'Clear search',
		count: '{count} books',
		countOne: '1 book',
		matching: '{shown} of {total} books',
		view: { grid: 'Grid view', list: 'List view' },
		sort: {
			label: 'Sort by',
			title: 'Title',
			author: 'Author',
			added: 'Date added',
			price: 'Price',
			asc: 'Ascending',
			desc: 'Descending'
		},
		filters: {
			button: 'Filters',
			title: 'Filter books',
			description: 'Show only books that match everything you pick.',
			incomplete: 'Incomplete (no price or details missing)',
			tags: 'Tags',
			clear: 'Clear filters'
		},
		scan: 'Scan',
		addManually: 'Add manually',
		addFailed: 'Could not create the book.',
		empty: {
			title: 'Your shelf is empty',
			body: 'Scan a barcode to add your first book, or enter one by hand.'
		},
		noResults: {
			title: 'No books match',
			body: 'Try a different search or clear the filters.',
			clear: 'Reset search and filters'
		}
	},
	scan: {
		title: 'Scan',
		blurb: 'Add books by scanning a barcode.',
		duplicateFound: 'You already own "{title}".',
		mode: { label: 'Scan mode', single: 'Single', rapid: 'Rapid' },
		hint: 'Point the camera at the barcode on the back of the book.',
		hintRapid: 'Rapid mode: books are added as you scan. Keep going.',
		startingCamera: 'Starting camera...',
		torchOn: 'Turn the torch on',
		torchOff: 'Turn the torch off',
		manual: {
			label: 'Type an ISBN',
			placeholder: 'ISBN-10 or ISBN-13',
			add: 'Add',
			invalid: 'That is not a valid ISBN. Check the digits and try again.'
		},
		cameraUnavailable: {
			title: 'Camera not available',
			denied: 'Camera access was blocked or no camera was found. Allow camera access in your browser settings, or type the ISBN below.',
			insecure: 'The camera only works on a secure (HTTPS) connection. You can still type the ISBN below.',
			failed: 'The scanner could not start. You can still type the ISBN below.',
			retry: 'Try the camera again'
		},
		duplicate: {
			title: 'Already in your library',
			one: 'You already own "{title}". Add another copy?',
			many: 'You already own {count} copies of "{title}". Add another copy?',
			view: 'View existing',
			addCopy: 'Add another copy',
			skip: 'Skip'
		},
		added: 'Added {isbn}',
		addedTitle: 'Added {title}',
		addFailed: 'Could not add the book.',
		session: {
			button: 'This session',
			title: 'Added this session',
			description: 'Books you added since opening the scanner.',
			empty: 'Nothing added yet.',
			count: '{count} added'
		}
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
