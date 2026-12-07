import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

/** The camera cannot be used (no API, insecure context, denied, no device). The page falls back to manual entry. */
export type CameraUnavailableReason = 'denied' | 'insecure' | 'failed';

export class CameraUnavailableError extends Error {
	constructor(
		message = 'Camera unavailable',
		readonly reason: CameraUnavailableReason = 'failed',
		options?: ErrorOptions
	) {
		super(message, options);
		this.name = 'CameraUnavailableError';
	}
}

export interface ScannerHandle {
	stop(): void;
	/** Present only when the active video track reports torch capability. */
	torch?(on: boolean): Promise<void>;
}

/** Try a frame every ~70 ms (a slow reader is also held back by `busy`, one frame at a time). */
const DETECT_INTERVAL_MS = 70;
/** Every Nth try reads the whole frame, in case the barcode is held outside the box. */
const FULL_FRAME_EVERY = 4;
/** ISBN barcodes are EAN-13 starting 978/979. Manual input covers everything else. */
const FORMATS = ['ean_13'] as const;
/**
 * Thin EAN-13 bars need pixels; only the box around the viewfinder is read, so a sharper
 * frame costs little. The browser picks the nearest size it can.
 */
const VIDEO_SIZE = { width: { ideal: 1920 }, height: { ideal: 1080 } };

interface Detector {
	detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<{ rawValue: string }[]>;
}

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * The part of the camera frame (in video pixels) behind the on-screen viewfinder.
 * The video fills its box with object-fit: cover, so the frame is scaled to cover the
 * element and centred; `box` is the viewfinder as fractions of the element.
 */
export function viewfinderRect(
	video: { width: number; height: number },
	element: { width: number; height: number },
	box: { width: number; height: number }
): Rect {
	const scale = Math.max(element.width / video.width, element.height / video.height);
	// The visible part of the frame, in video pixels.
	const visW = element.width / scale;
	const visH = element.height / scale;
	const width = Math.min(video.width, visW * box.width);
	const height = Math.min(video.height, visH * box.height);
	return {
		x: Math.round((video.width - width) / 2),
		y: Math.round((video.height - height) / 2),
		width: Math.round(width),
		height: Math.round(height)
	};
}

/**
 * The on-screen box is 5/6 wide and 1/3 high; read the full visible width and half the
 * height around it, so a barcode a little outside the frame lines still counts.
 */
const READ_BOX = { width: 1, height: 0.5 };

/**
 * Prefer the browser's native BarcodeDetector (fast, hardware-backed) when it
 * can read EAN-13; otherwise fall back to the zxing-wasm ponyfill. The ponyfill
 * is loaded lazily so browsers with native support never download it, and its
 * WASM is served from our own origin (precached by the PWA) so scanning works
 * offline and never touches a CDN.
 */
let detectorPromise: Promise<Detector> | null = null;

/** One detector for the whole visit: returning to Scan doesn't load the reader again. */
function getDetector(): Promise<Detector> {
	detectorPromise ??= createDetector().catch((e) => {
		detectorPromise = null; // let the next start try again
		throw e;
	});
	return detectorPromise;
}

async function createDetector(): Promise<Detector> {
	// The DOM lib has no BarcodeDetector typing, so describe the bit we use.
	const Native = (
		globalThis as {
			BarcodeDetector?: (new (o: { formats: string[] }) => Detector) & {
				getSupportedFormats(): Promise<string[]>;
			};
		}
	).BarcodeDetector;
	if (Native) {
		try {
			const supported = await Native.getSupportedFormats();
			if (supported.includes('ean_13')) return new Native({ formats: [...FORMATS] });
		} catch {
			// Broken native implementation: fall through to the ponyfill.
		}
	}
	const { BarcodeDetector: Ponyfill, prepareZXingModule } =
		await import('barcode-detector/ponyfill');
	prepareZXingModule({
		overrides: {
			locateFile: (path: string, prefix: string) =>
				path.endsWith('.wasm') ? wasmUrl : prefix + path
		},
		// Start fetching/compiling the WASM now rather than on the first frame.
		fireImmediately: true
	});
	return new Ponyfill({ formats: [...FORMATS] });
}

function acquireError(e: unknown): Error {
	const name = e instanceof DOMException || e instanceof Error ? e.name : '';
	if (name === 'NotAllowedError' || name === 'NotFoundError' || name === 'OverconstrainedError') {
		return new CameraUnavailableError(`Camera unavailable (${name})`, 'denied', { cause: e });
	}
	return e instanceof Error ? e : new Error(String(e));
}

export async function startScanner(
	video: HTMLVideoElement,
	onCode: (raw: string) => void
): Promise<ScannerHandle> {
	if (!globalThis.isSecureContext) {
		throw new CameraUnavailableError('Camera needs a secure context (HTTPS)', 'insecure');
	}
	if (!navigator.mediaDevices?.getUserMedia) {
		throw new CameraUnavailableError('getUserMedia is not supported', 'denied');
	}

	// Load the barcode reader while the camera starts, not after.
	const detecting = getDetector();
	detecting.catch(() => {}); // handled below; don't report it as unhandled meanwhile

	let stream: MediaStream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({
			video: {
				facingMode: 'environment',
				...VIDEO_SIZE
			},
			audio: false
		});
	} catch (e) {
		throw acquireError(e);
	}

	const track = stream.getVideoTracks()[0];
	let stopped = false;
	let rafId = 0;

	function release() {
		stopped = true;
		cancelAnimationFrame(rafId);
		for (const t of stream.getTracks()) t.stop();
		if (video.srcObject === stream) video.srcObject = null;
	}

	let detector: Detector;
	try {
		detector = await detecting;
		video.muted = true; // required for autoplay on iOS
		video.setAttribute('playsinline', '');
		video.srcObject = stream;
		await video.play();
	} catch (e) {
		// Never leave the camera light on after a failed start.
		release();
		throw new CameraUnavailableError('Could not start the scanner', 'failed', { cause: e });
	}

	// Keep refocusing as the book moves closer (Chrome on Android; ignored elsewhere).
	const focusModes = (track?.getCapabilities?.() as { focusMode?: string[] } | undefined)
		?.focusMode;
	const continuousFocus = !!focusModes?.includes('continuous');
	/** null until the torch button is used; then sent every time (leaving it out may not turn it off). */
	let torchOn: boolean | null = null;
	// applyConstraints replaces every constraint set before it, so always send all of them.
	const constraints = (): MediaTrackConstraints => ({
		...VIDEO_SIZE,
		advanced: [
			...(continuousFocus ? [{ focusMode: 'continuous' } as MediaTrackConstraintSet] : []),
			...(torchOn === null ? [] : [{ torch: torchOn } as MediaTrackConstraintSet])
		]
	});
	if (continuousFocus) track?.applyConstraints(constraints()).catch(() => {});

	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	let tries = 0;

	/** The viewfinder area as a canvas, or the whole video when that can't be drawn. */
	function frame(): HTMLVideoElement | HTMLCanvasElement {
		if (!ctx || tries % FULL_FRAME_EVERY === 0) return video;
		const r = viewfinderRect(
			{ width: video.videoWidth, height: video.videoHeight },
			{ width: video.clientWidth, height: video.clientHeight },
			READ_BOX
		);
		if (!r.width || !r.height) return video;
		if (canvas.width !== r.width) canvas.width = r.width;
		if (canvas.height !== r.height) canvas.height = r.height;
		ctx.drawImage(video, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
		return canvas;
	}

	let lastRun = 0;
	let busy = false;
	function tick(ts: number) {
		if (stopped) return;
		rafId = requestAnimationFrame(tick);
		if (busy || ts - lastRun < DETECT_INTERVAL_MS) return;
		// readyState 2+ means the current frame has data; detect() throws on an empty video.
		if (video.readyState < 2) return;
		lastRun = ts;
		busy = true;
		tries++;
		let source: HTMLVideoElement | HTMLCanvasElement;
		try {
			source = frame();
		} catch {
			source = video;
		}
		detector
			.detect(source)
			.then((codes) => {
				if (stopped) return;
				for (const c of codes) if (c.rawValue) onCode(c.rawValue);
			})
			.catch(() => {
				// A failed frame is not fatal; the next tick tries again.
			})
			.finally(() => {
				busy = false;
			});
	}
	rafId = requestAnimationFrame(tick);

	// getCapabilities is missing on some browsers (Safari, Firefox) and torch is not in the TS lib types.
	const caps = (track?.getCapabilities?.() ?? {}) as { torch?: boolean };
	const handle: ScannerHandle = { stop: release };
	if (caps.torch) {
		handle.torch = async (on: boolean) => {
			if (stopped || !track) return;
			const before = torchOn;
			torchOn = on;
			try {
				await track.applyConstraints(constraints());
			} catch (e) {
				torchOn = before;
				throw e;
			}
		};
	}
	return handle;
}
