<script lang="ts">
	import { i18n } from '#lib/i18n/index.svelte.js';
	import { page } from '$app/state';

	/** Bump with any change to the text below. */
	const UPDATED = { en: '8 December 2026', id: '8 Desember 2026' };

	const TEXT = {
		en: {
			title: 'Sharing terms',
			intro:
				'These terms apply when you share a collection by link, and to anyone viewing a shared page. They are written in plain language.',
			sections: [
				[
					'What sharing does',
					'Sharing makes a view-only copy of a collection at a web address. Anyone with the link can see it and pass it on. Search engines are asked not to list it, but a link is not a password: share it only where you are happy for others to see it.'
				],
				[
					'What is included',
					'The page shows each book’s title, and only the other details you tick before sharing: for example covers, authors and descriptions, or your own tags, labels, prices and notes. Nothing else from your library leaves your device. The copy does not change by itself: it shows the collection as it was when you last tapped Create link or Update page.'
				],
				[
					'Your responsibility',
					'Share only what you have the right to share. Do not use shared pages for anything unlawful, hateful or misleading, or to publish private information about other people. Covers are shown small, to identify the books.'
				],
				[
					'Stopping and removal',
					'You can stop sharing at any time, and deleting a shared collection stops sharing too. The link then stops working, usually within a minute, though copies others already saved, or link previews in chat apps, may remain. Pages that break these terms, or that are needed to keep the service within its limits, may be removed without notice.'
				],
				[
					'Storage and privacy',
					'Shared pages and their cover images are kept on Cloudflare, which hosts this app, until sharing stops. Cloudflare may log visits (such as IP addresses) under its own privacy policy. Shared pages use no cookies, scripts or trackers.'
				],
				[
					'No guarantee',
					'Sharing is a free feature provided as is. Pages may be unavailable for a while, sharing may pause when daily limits are reached, and pages may be lost. Keep your own backup of your library.'
				],
				[
					'Changes',
					'These terms may change; the date below shows the version in effect. Sharing or keeping a page shared after a change means you accept the new terms.'
				]
			],
			updated: 'Last updated',
			back: 'Back'
		},
		id: {
			title: 'Ketentuan berbagi',
			intro:
				'Ketentuan ini berlaku saat kamu membagikan folder lewat tautan, dan bagi siapa pun yang melihat halaman yang dibagikan. Ditulis dengan bahasa sederhana.',
			sections: [
				[
					'Apa yang terjadi saat berbagi',
					'Berbagi membuat salinan folder yang hanya bisa dilihat, di sebuah alamat web. Siapa pun yang punya tautannya bisa melihat dan meneruskannya. Mesin pencari diminta tidak mencantumkannya, tetapi tautan bukan kata sandi: bagikan hanya ke tempat yang kamu rela orang lain melihatnya.'
				],
				[
					'Apa yang disertakan',
					'Halaman menampilkan judul setiap buku, dan hanya detail lain yang kamu centang sebelum berbagi: misalnya sampul, penulis, dan deskripsi, atau tag, label, harga, dan catatanmu sendiri. Selain itu, tidak ada data perpustakaanmu yang keluar dari perangkatmu. Salinan tidak berubah sendiri: isinya sesuai folder saat terakhir kamu mengetuk Buat tautan atau Perbarui halaman.'
				],
				[
					'Tanggung jawabmu',
					'Bagikan hanya yang berhak kamu bagikan. Jangan gunakan halaman berbagi untuk hal yang melanggar hukum, berisi kebencian, atau menyesatkan, atau untuk menyebarkan informasi pribadi orang lain. Sampul ditampilkan kecil, untuk mengenali bukunya.'
				],
				[
					'Berhenti dan penghapusan',
					'Kamu bisa berhenti berbagi kapan saja, dan menghapus folder yang dibagikan juga menghentikan berbagi. Tautan lalu tidak berfungsi, biasanya dalam satu menit, meski salinan yang sudah disimpan orang lain, atau pratinjau tautan di aplikasi chat, mungkin masih ada. Halaman yang melanggar ketentuan ini, atau yang perlu dihapus agar layanan tetap dalam batasnya, dapat dihapus tanpa pemberitahuan.'
				],
				[
					'Penyimpanan dan privasi',
					'Halaman berbagi dan gambar sampulnya disimpan di Cloudflare, yang menjadi host aplikasi ini, sampai berbagi dihentikan. Cloudflare dapat mencatat kunjungan (seperti alamat IP) sesuai kebijakan privasinya sendiri. Halaman berbagi tidak memakai cookie, skrip, atau pelacak.'
				],
				[
					'Tanpa jaminan',
					'Berbagi adalah fitur gratis yang disediakan apa adanya. Halaman bisa sementara tidak tersedia, berbagi bisa berhenti saat batas harian tercapai, dan halaman bisa hilang. Simpan cadangan perpustakaanmu sendiri.'
				],
				[
					'Perubahan',
					'Ketentuan ini bisa berubah; tanggal di bawah menunjukkan versi yang berlaku. Berbagi atau tetap membagikan halaman setelah perubahan berarti kamu menerima ketentuan yang baru.'
				]
			],
			updated: 'Terakhir diperbarui',
			back: 'Kembali'
		}
	};

	/** ?lang= from a shared page's link, for visitors who don't use the app. */
	const lang = $derived.by(() => {
		const q = page.url.searchParams.get('lang');
		return q === 'en' || q === 'id' ? q : i18n.locale;
	});
	const text = $derived(TEXT[lang] ?? TEXT.en);
</script>

<svelte:head><title>{text.title} | Bookshelf</title></svelte:head>

<article {lang} class="mx-auto flex max-w-2xl flex-col gap-5 pb-24">
	<header class="flex flex-col gap-2">
		<h1 class="font-display text-3xl font-semibold tracking-tight">{text.title}</h1>
		<p class="text-muted-foreground">{text.intro}</p>
	</header>
	{#each text.sections as [heading, body] (heading)}
		<section class="flex flex-col gap-1.5">
			<h2 class="text-lg font-semibold">{heading}</h2>
			<p class="leading-relaxed">{body}</p>
		</section>
	{/each}
	<p class="text-sm text-muted-foreground">{text.updated}: {UPDATED[lang] ?? UPDATED.en}</p>
</article>
