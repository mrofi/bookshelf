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
		blurb: 'Buku-bukumu, sampul di depan.',
		untitled: 'Tanpa judul',
		search: 'Cari judul, penulis, ISBN',
		clearSearch: 'Hapus pencarian',
		count: '{count} buku',
		countOne: '1 buku',
		matching: '{shown} dari {total} buku',
		view: { grid: 'Tampilan kisi', list: 'Tampilan daftar' },
		sort: {
			label: 'Urutkan',
			title: 'Judul',
			author: 'Penulis',
			added: 'Tanggal ditambahkan',
			price: 'Harga',
			asc: 'Naik',
			desc: 'Turun'
		},
		filters: {
			button: 'Filter',
			title: 'Saring buku',
			description: 'Tampilkan hanya buku yang cocok dengan semua pilihanmu.',
			incomplete: 'Belum lengkap (tanpa harga atau data kurang)',
			tags: 'Tag',
			clear: 'Hapus filter'
		},
		scan: 'Pindai',
		addManually: 'Tambah manual',
		addFailed: 'Gagal membuat buku.',
		empty: {
			title: 'Rakmu masih kosong',
			body: 'Pindai barcode untuk menambah buku pertamamu, atau isi sendiri.'
		},
		noResults: {
			title: 'Tidak ada buku yang cocok',
			body: 'Coba kata kunci lain atau hapus filter.',
			clear: 'Reset pencarian dan filter'
		}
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
