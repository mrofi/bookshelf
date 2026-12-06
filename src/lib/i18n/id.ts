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
		duplicateFound: 'Kamu sudah punya "{title}".',
		mode: { label: 'Mode pindai', single: 'Satuan', rapid: 'Cepat' },
		hint: 'Arahkan kamera ke barcode di sampul belakang buku.',
		hintRapid: 'Mode cepat: buku langsung ditambahkan saat dipindai. Lanjutkan saja.',
		startingCamera: 'Menyalakan kamera...',
		torchOn: 'Nyalakan senter',
		torchOff: 'Matikan senter',
		manual: {
			label: 'Ketik ISBN',
			placeholder: 'ISBN-10 atau ISBN-13',
			add: 'Tambah',
			invalid: 'ISBN tidak valid. Periksa angkanya lalu coba lagi.'
		},
		cameraUnavailable: {
			title: 'Kamera tidak tersedia',
			denied: 'Akses kamera diblokir atau kamera tidak ditemukan. Izinkan akses kamera di pengaturan browser, atau ketik ISBN di bawah.',
			insecure: 'Kamera hanya berfungsi lewat koneksi aman (HTTPS). Kamu tetap bisa mengetik ISBN di bawah.',
			failed: 'Pemindai tidak bisa dijalankan. Kamu tetap bisa mengetik ISBN di bawah.',
			retry: 'Coba kamera lagi'
		},
		duplicate: {
			title: 'Sudah ada di perpustakaanmu',
			one: 'Kamu sudah punya "{title}". Tambah salinan lagi?',
			many: 'Kamu sudah punya {count} salinan "{title}". Tambah salinan lagi?',
			view: 'Lihat yang ada',
			addCopy: 'Tambah salinan',
			skip: 'Lewati'
		},
		added: '{isbn} ditambahkan',
		addedTitle: '{title} ditambahkan',
		addFailed: 'Gagal menambahkan buku.',
		session: {
			button: 'Sesi ini',
			title: 'Ditambahkan di sesi ini',
			description: 'Buku yang kamu tambahkan sejak membuka pemindai.',
			empty: 'Belum ada yang ditambahkan.',
			count: '{count} ditambahkan'
		}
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
