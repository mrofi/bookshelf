import { FETCH_TIMEOUT_MS } from './providers.js';

let counter = 0;

/**
 * Loads `url` as a JSONP script (appending `&callback=<name>`) and resolves with the payload.
 * Used only for Google's Dynamic Links endpoint, which sends no CORS headers, so `fetch`
 * cannot read it.
 */
export function jsonp(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<unknown> {
	return new Promise((resolve, reject) => {
		const name = `__bookshelfJsonp${Date.now().toString(36)}_${counter++}`;
		const w = window as unknown as Record<string, unknown>;
		const script = document.createElement('script');
		let timer: ReturnType<typeof setTimeout> | undefined;

		function cleanup(failed: boolean) {
			clearTimeout(timer);
			script.remove();
			if (failed) {
				// A response arriving after a timeout must not throw "is not a function".
				w[name] = () => {};
				setTimeout(() => delete w[name], 60_000);
			} else {
				delete w[name];
			}
		}

		w[name] = (data: unknown) => {
			cleanup(false);
			resolve(data);
		};
		script.onerror = () => {
			cleanup(true);
			reject(new Error('script error'));
		};
		timer = setTimeout(() => {
			cleanup(true);
			reject(new Error('timed out'));
		}, timeoutMs);

		script.src = `${url}${url.includes('?') ? '&' : '?'}callback=${name}`;
		script.async = true;
		document.head.appendChild(script);
	});
}
