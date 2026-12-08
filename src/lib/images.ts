export function fitWithin(w: number, h: number, max: number): { width: number; height: number } {
	const longest = Math.max(w, h);
	if (longest <= max) return { width: w, height: h };
	const s = max / longest;
	return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

/** Resize to a JPEG whose longest edge is at most `max` (never upscales). Honors EXIF orientation. */
export async function resizeImage(file: Blob, max: number, quality = 0.8): Promise<Blob> {
	const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
	try {
		const { width, height } = fitWithin(bmp.width, bmp.height, max);
		if (typeof OffscreenCanvas !== 'undefined') {
			const canvas = new OffscreenCanvas(width, height);
			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('2d context unavailable');
			ctx.drawImage(bmp, 0, 0, width, height);
			return await canvas.convertToBlob({ type: 'image/jpeg', quality });
		}
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('2d context unavailable');
		ctx.drawImage(bmp, 0, 0, width, height);
		return await new Promise<Blob>((resolve, reject) =>
			canvas.toBlob(
				(b) => (b ? resolve(b) : reject(new Error('JPEG encoding failed'))),
				'image/jpeg',
				quality
			)
		);
	} finally {
		bmp.close();
	}
}

/** A centred square crop of an image as a small JPEG data URL (profile pictures). */
export async function squareImage(file: Blob, size = 192, quality = 0.8): Promise<string> {
	const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
	try {
		const side = Math.min(bmp.width, bmp.height);
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = Math.min(size, side);
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('2d context unavailable');
		ctx.drawImage(
			bmp,
			(bmp.width - side) / 2,
			(bmp.height - side) / 2,
			side,
			side,
			0,
			0,
			canvas.width,
			canvas.height
		);
		return canvas.toDataURL('image/jpeg', quality);
	} finally {
		bmp.close();
	}
}

export function photoUrl(blob: Blob): string {
	return URL.createObjectURL(blob);
}

/**
 * Plain function (not a rune/.svelte.ts) so it works anywhere. In a component:
 *   $effect(() => { const h = useObjectUrl(blob); url = h.url; return h.revoke; });
 * `revoke` is idempotent.
 */
export function useObjectUrl(blob: Blob): { url: string; revoke: () => void } {
	const url = photoUrl(blob);
	let revoked = false;
	return {
		url,
		revoke() {
			if (revoked) return;
			revoked = true;
			URL.revokeObjectURL(url);
		}
	};
}
