// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	interface ImportMetaEnv {
		/** Optional default Google Books API key baked in at build time. */
		readonly VITE_GOOGLE_BOOKS_API_KEY?: string;
	}
}

export {};
