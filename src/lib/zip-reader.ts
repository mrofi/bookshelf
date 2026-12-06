import { inflateSync } from 'fflate';

/**
 * Minimal zip reader driven by the central directory. Unlike streaming parsers it never guesses
 * where an entry ends, so stored (uncompressed) binary data containing zip signature bytes is safe.
 */
export class ZipFormatError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ZipFormatError';
	}
}

export interface ZipEntry {
	name: string;
	method: number;
	size: number;
	/** The raw (still compressed when method is 8) bytes of the entry. */
	raw: Blob;
}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

async function read(file: Blob, start: number, end: number): Promise<DataView> {
	if (start < 0 || end > file.size || start > end) throw new ZipFormatError('range outside file');
	const buf = await file.slice(start, end).arrayBuffer();
	if (buf.byteLength !== end - start) throw new ZipFormatError('short read');
	return new DataView(buf);
}

export async function readZipEntries(file: Blob): Promise<Map<string, ZipEntry>> {
	const tailLen = Math.min(file.size, 22 + 0xffff);
	if (tailLen < 22) throw new ZipFormatError('too small');
	const tail = await read(file, file.size - tailLen, file.size);
	let eocd = -1;
	for (let i = tailLen - 22; i >= 0; i--) {
		if (tail.getUint32(i, true) === EOCD_SIG) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) throw new ZipFormatError('end of central directory not found');
	const count = tail.getUint16(eocd + 10, true);
	const cenSize = tail.getUint32(eocd + 12, true);
	const cenOffset = tail.getUint32(eocd + 16, true);
	if (count === 0xffff || cenSize === 0xffffffff || cenOffset === 0xffffffff)
		throw new ZipFormatError('zip64 not supported');

	const cen = await read(file, cenOffset, cenOffset + cenSize);
	const bytes = new Uint8Array(cen.buffer);
	const entries = new Map<string, ZipEntry>();
	let p = 0;
	for (let i = 0; i < count; i++) {
		if (p + 46 > cen.byteLength || cen.getUint32(p, true) !== CEN_SIG)
			throw new ZipFormatError('bad central directory entry');
		const method = cen.getUint16(p + 10, true);
		const csize = cen.getUint32(p + 20, true);
		const size = cen.getUint32(p + 24, true);
		const nameLen = cen.getUint16(p + 28, true);
		const extraLen = cen.getUint16(p + 30, true);
		const commentLen = cen.getUint16(p + 32, true);
		const localOffset = cen.getUint32(p + 42, true);
		if (csize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff)
			throw new ZipFormatError('zip64 not supported');
		if (p + 46 + nameLen > cen.byteLength) throw new ZipFormatError('bad entry name');
		const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
		p += 46 + nameLen + extraLen + commentLen;
		if (method !== 0 && method !== 8)
			throw new ZipFormatError(`unsupported compression method ${method}`);

		const loc = await read(file, localOffset, localOffset + 30);
		if (loc.getUint32(0, true) !== LOC_SIG) throw new ZipFormatError('bad local header');
		const dataStart = localOffset + 30 + loc.getUint16(26, true) + loc.getUint16(28, true);
		if (dataStart + csize > file.size) throw new ZipFormatError('entry extends past end of file');
		if (method === 0 && csize !== size) throw new ZipFormatError('stored size mismatch');
		entries.set(name, { name, method, size, raw: file.slice(dataStart, dataStart + csize) });
	}
	return entries;
}

export async function entryBytes(e: ZipEntry): Promise<Uint8Array> {
	const raw = new Uint8Array(await e.raw.arrayBuffer());
	if (e.method === 0) return raw;
	try {
		const out = inflateSync(raw);
		if (out.length !== e.size) throw new ZipFormatError('inflated size mismatch');
		return out;
	} catch (err) {
		throw err instanceof ZipFormatError ? err : new ZipFormatError('corrupt deflate data');
	}
}

/** Stored entries are returned as a zero-copy slice of the file. */
export async function entryBlob(e: ZipEntry, type: string): Promise<Blob> {
	if (e.method === 0) return e.raw.slice(0, e.size, type);
	return new Blob([(await entryBytes(e)) as BlobPart], { type });
}
