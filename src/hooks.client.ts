import type { HandleClientError } from '@sveltejs/kit/hooks';

/**
 * Unexpected errors show their real message on the error page, so a user can report what
 * broke (everything runs on their device; there is no server log to look in).
 */
export const handleError: HandleClientError = (input) => {
	if (input.kind !== 'unknown') return;
	const e = input.error;
	console.error(e);
	const message = e instanceof Error ? `${e.name}: ${e.message}` : String(e ?? '');
	if (message) return { message };
};
