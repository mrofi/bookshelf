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
	book: {
		loading: 'Memuat...',
		isbn: 'ISBN',
		notFound: 'Buku tidak ditemukan',
		notFoundBody: 'Buku ini tidak ada atau sudah dihapus.',
		backToLibrary: 'Kembali ke perpustakaan',
		back: 'Kembali',
		edit: 'Ubah',
		delete: 'Hapus',
		deleteTitle: 'Hapus buku ini?',
		deleteBody: 'Buku akan dihapus dari perpustakaanmu.',
		deleteConfirm: 'Hapus',
		cancel: 'Batal',
		deleted: 'Buku dihapus',
		deleteFailed: 'Buku tidak bisa dihapus.',
		untitled: 'Tanpa judul',
		by: 'oleh {authors}',
		pages: '{count} halaman',
		showMore: 'Selengkapnya',
		showLess: 'Ringkas',
		price: 'Harga',
		currency: 'Mata uang',
		purchaseDate: 'Tanggal beli',
		note: 'Catatan',
		tags: 'Tag',
		labels: 'Label',
		photos: 'Foto',
		noPhotos: 'Belum ada foto.',
		details: 'Detail',
		empty: 'Belum diisi',
		status: {
			pending: 'Sedang mencari detail...',
			not_found: 'Detail tidak ditemukan. Isi secara manual.',
			manual: 'Diisi manual'
		},
		retryLookup: 'Coba cari lagi',
		retryStarted: 'Mencari lagi.',
		dup: {
			title: 'Kemungkinan duplikat',
			body: 'Buku ini mirip dengan "{title}" yang sudah ada di perpustakaanmu.',
			view: 'Lihat',
			notDuplicate: 'Bukan duplikat',
			dismissed: 'Ditandai bukan duplikat.',
			failed: 'Gagal menyimpan.'
		},
		photoPrev: 'Foto sebelumnya',
		photoNext: 'Foto berikutnya',
		photoOpen: 'Buka foto {n}',
		photoClose: 'Tutup',
		photoUnsupported: 'Format foto ini tidak didukung di perangkat ini. Coba JPEG atau PNG.',
		photoAddCamera: 'Ambil foto',
		photoAddGallery: 'Tambah dari galeri',
		photoRemove: 'Hapus foto',
		form: {
			title: 'Ubah buku',
			save: 'Simpan',
			saving: 'Menyimpan...',
			saved: 'Buku disimpan',
			savedWithErrors: 'Tersimpan. Perbaiki isian yang ditandai.',
			pageCountInvalid: 'Masukkan bilangan bulat, misalnya 320.',
			saveFailed: 'Buku tidak bisa disimpan.',
			cancel: 'Batal',
			isbn: 'ISBN',
			isbnInvalid: 'ISBN tidak valid, jadi tidak disimpan. Isian lainnya tetap disimpan.',
			isbnDuplicate: 'Kamu sudah punya buku dengan ISBN ini.',
			isbnDuplicateLink: 'Lihat bukunya',
			titleField: 'Judul',
			subtitle: 'Subjudul',
			authors: 'Penulis',
			authorsHint: 'Pisahkan beberapa penulis dengan koma.',
			publisher: 'Penerbit',
			publishedDate: 'Terbit',
			pageCount: 'Halaman',
			language: 'Bahasa',
			description: 'Deskripsi',
			tagsPlaceholder: 'Tulis tag lalu tekan Enter',
			tagAdd: 'Tambah tag "{tag}"',
			tagRemove: 'Hapus tag {tag}',
			pricePlaceholder: '0',
			priceInvalid: 'Masukkan angka, misalnya 150000.',
			currencySearch: 'Cari mata uang',
			currencyEmpty: 'Mata uang tidak ditemukan.',
			labelChoose: 'Pilih...',
			labelSearch: 'Cari atau buat baru',
			labelCreate: 'Buat "{text}"',
			labelClear: 'Kosongkan',
			labelCreateFailed: 'Nilai ini tidak bisa dibuat.',
			notePlaceholder: 'Beli di mana, dari siapa, atau hal lain yang ingin kamu ingat.'
		}
	},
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
		blurb: 'Preferensi dan data.',
		backupError: {
			invalid_zip: 'Berkas ini bukan zip cadangan yang valid.',
			wrong_app: 'Cadangan ini berasal dari aplikasi lain.',
			unsupported_version: 'Cadangan ini dibuat oleh versi Bookshelf yang lebih baru.',
			missing_files: 'Cadangan tidak lengkap: ada berkas yang hilang.',
			corrupt: 'Cadangan ini rusak: ukuran foto tidak sesuai catatan.',
			invalid_data: 'Cadangan ini berisi data yang tidak valid.'
		}
	}
};
