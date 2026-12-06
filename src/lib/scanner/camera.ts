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

/** Detect at ~8 fps: plenty for a held barcode, and easy on the battery during 100+ scans. */
const DETECT_INTERVAL_MS = 125;
/** ISBN barcodes are EAN-13 starting 978/979. Manual input covers everything else. */
const FORMATS = ['ean_13'] as const;

interface Detector {
	detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

/**
 * Prefer the browser's native BarcodeDetector (fast, hardware-backed) when it
 * can read EAN-13; otherwise fall back to the zxing-wasm ponyfill. The ponyfill
 * is loaded lazily so browsers with native support never download it, and its
 * WASM is served from our own origin (precached by the PWA) so scanning works
 * offline and never touches a CDN.
 */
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

	let stream: MediaStream;
	try {
		stream = await navigator.mediaDevices.getUserMedia({
			video: {
				facingMode: 'environment',
				// Higher resolution helps with thin EAN-13 bars; the browser picks the nearest it can.
				width: { ideal: 1280 },
				height: { ideal: 720 }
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
		detector = await createDetector();
		video.muted = true; // required for autoplay on iOS
		video.setAttribute('playsinline', '');
		video.srcObject = stream;
		await video.play();
	} catch (e) {
		// Never leave the camera light on after a failed start.
		release();
		throw new CameraUnavailableError('Could not start the scanner', 'failed', { cause: e });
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
		detector
			.detect(video)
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
			await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
		};
	}
	return handle;
}
