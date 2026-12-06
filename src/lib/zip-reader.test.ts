import { describe, expect, it } from 'vitest';
import { zipSync, strToU8, Zip, ZipPassThrough } from 'fflate';
import { entryBytes, entryBlob, readZipEntries, ZipFormatError } from '#lib/zip-reader.js';

const blobOf = (u: Uint8Array) => new Blob([u as BlobPart]);

describe('zip-reader', () => {
	it('reads stored and deflated entries exactly', async () => {
		const stored = crypto.getRandomValues(new Uint8Array(1000));
		const text = strToU8('hello '.repeat(500));
		const zip = zipSync({ 'a.bin': [stored, { level: 0 }], 'b.txt': [text, { level: 6 }] });
		const m = await readZipEntries(blobOf(zip));
		expect(m.get('a.bin')!.method).toBe(0);
		expect(m.get('b.txt')!.method).toBe(8);
		expect(await entryBytes(m.get('a.bin')!)).toEqual(stored);
		expect(Array.from(await entryBytes(m.get('b.txt')!))).toEqual(Array.from(text));
		expect(new Uint8Array(await (await entryBlob(m.get('a.bin')!, 'x/y')).arrayBuffer())).toEqual(
			stored
		);
	});

	it('reads streaming-zip (data descriptor) entries holding signature bytes', async () => {
		const data = new Uint8Array([1, 2, 0x50, 0x4b, 0x07, 0x08, 3, 0x50, 0x4b, 0x01, 0x02, 4]);
		const chunks: Uint8Array[] = [];
		const z = new Zip((_e, c) => chunks.push(c));
		const f = new ZipPassThrough('s.bin');
		z.add(f);
		f.push(data, true);
		z.end();
		const m = await readZipEntries(
			blobOf(new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer()))
		);
		expect(await entryBytes(m.get('s.bin')!)).toEqual(data);
	});

	it('rejects a truncated file', async () => {
		const zip = zipSync({ 'a.bin': new Uint8Array(500) });
		await expect(readZipEntries(blobOf(zip.slice(0, zip.length - 30)))).rejects.toBeInstanceOf(
			ZipFormatError
		);
		await expect(readZipEntries(blobOf(zip.slice(0, 10)))).rejects.toBeInstanceOf(ZipFormatError);
	});

	it('rejects a zip64 marker', async () => {
		const zip = zipSync({ 'a.bin': new Uint8Array(10) });
		const dv = new DataView(zip.buffer, zip.byteOffset);
		dv.setUint32(zip.length - 22 + 16, 0xffffffff, true);
		await expect(readZipEntries(blobOf(zip))).rejects.toThrow(/zip64/);
	});
});
