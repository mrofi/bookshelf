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
	book: {
		loading: 'Loading...',
		isbn: 'ISBN',
		notFound: 'Book not found',
		notFoundBody: 'This book does not exist or was deleted.',
		backToLibrary: 'Back to library',
		back: 'Back',
		edit: 'Edit',
		delete: 'Delete',
		deleteTitle: 'Delete this book?',
		deleteBody: 'It will be removed from your library.',
		deleteConfirm: 'Delete',
		cancel: 'Cancel',
		deleted: 'Book deleted',
		deleteFailed: 'Could not delete the book.',
		untitled: 'Untitled',
		by: 'by {authors}',
		pages: '{count} pages',
		showMore: 'Show more',
		showLess: 'Show less',
		price: 'Price',
		currency: 'Currency',
		purchaseDate: 'Purchase date',
		note: 'Note',
		tags: 'Tags',
		labels: 'Labels',
		photos: 'Photos',
		noPhotos: 'No photos yet.',
		details: 'Details',
		empty: 'Not set',
		status: {
			pending: 'Looking up details...',
			not_found: 'Details not found. Fill in manually.',
			manual: 'Entered manually'
		},
		retryLookup: 'Retry lookup',
		retryStarted: 'Looking up again.',
		dup: {
			title: 'Possible duplicate',
			body: 'This looks like "{title}", which is already in your library.',
			view: 'View',
			notDuplicate: 'Not a duplicate',
			dismissed: 'Marked as not a duplicate.',
			failed: 'Could not save that.'
		},
		photoPrev: 'Previous photo',
		photoNext: 'Next photo',
		photoOpen: 'Open photo {n}',
		photoClose: 'Close',
		photoUnsupported: 'That photo format is not supported on this device. Try a JPEG or PNG.',
		photoAddCamera: 'Take photo',
		photoAddGallery: 'Add from gallery',
		photoRemove: 'Remove photo',
		form: {
			title: 'Edit book',
			save: 'Save',
			saving: 'Saving...',
			saved: 'Book saved',
			savedWithErrors: 'Saved. Fix the highlighted fields.',
			pageCountInvalid: 'Enter a whole number, for example 320.',
			saveFailed: 'Could not save the book.',
			cancel: 'Cancel',
			isbn: 'ISBN',
			isbnInvalid: 'That is not a valid ISBN. It was not saved; everything else will be.',
			isbnDuplicate: 'You already have a book with this ISBN.',
			isbnDuplicateLink: 'View it',
			titleField: 'Title',
			subtitle: 'Subtitle',
			authors: 'Authors',
			authorsHint: 'Separate several authors with commas.',
			publisher: 'Publisher',
			publishedDate: 'Published',
			pageCount: 'Pages',
			language: 'Language',
			description: 'Description',
			tagsPlaceholder: 'Add a tag and press Enter',
			tagAdd: 'Add tag "{tag}"',
			tagRemove: 'Remove tag {tag}',
			pricePlaceholder: '0',
			priceInvalid: 'Enter a number, for example 150000.',
			currencySearch: 'Search currency',
			currencyEmpty: 'No currency found.',
			labelChoose: 'Choose...',
			labelSearch: 'Search or create',
			labelCreate: 'Create "{text}"',
			labelClear: 'Clear',
			labelCreateFailed: 'Could not create that value.',
			notePlaceholder: 'Where you bought it, who gave it to you, anything you want to remember.'
		}
	},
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
		blurb: 'Preferences and data.',
		backupError: {
			invalid_zip: 'This file is not a valid backup zip.',
			wrong_app: 'This backup belongs to a different app.',
			unsupported_version: 'This backup was made by a newer version of Bookshelf.',
			missing_files: 'The backup is incomplete: some files are missing.',
			corrupt: 'This backup is damaged: a photo does not match its recorded size.',
			invalid_data: 'This backup contains invalid data.'
		}
	}
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type Dictionary = Widen<typeof en>;
