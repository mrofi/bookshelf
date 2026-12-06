import type { Dictionary } from './en.js';

export const id: Dictionary = {
	common: {
		comingSoon: 'Segera hadir',
		emptyShelf: 'Rak ini masih kosong.'
	},
	nav: {
		main: 'Utama',
		library: 'Koleksi',
		scan: 'Pindai',
		labels: 'Label',
		duplicates: 'Duplikat',
		settings: 'Pengaturan'
	},
	library: {
		title: 'Koleksi',
		blurb: 'Buku-bukumu, sampul di depan.'
	},
	scan: {
		title: 'Pindai',
		blurb: 'Tambah buku dengan memindai barcode.',
		duplicateFound: 'Kamu sudah punya "{title}".'
	},
	book: {},
	labels: {
		title: 'Label',
		blurb: 'Kelompokkan bukumu dengan label.'
	},
	duplicates: {
		title: 'Duplikat',
		blurb: 'Temukan buku yang kamu miliki dua kali.'
	},
	settings: {
		title: 'Pengaturan',
		blurb: 'Preferensi dan data.'
	}
};
