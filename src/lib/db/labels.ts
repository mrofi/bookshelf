import { db, type Label, type LabelValue } from '#lib/db/schema.js';

async function nextLabelOrder(): Promise<number> {
	const all = await db.labels.toArray();
	return all.reduce((m, l) => Math.max(m, l.order), -1) + 1;
}

export const isNumberLabel = (l: Pick<Label, 'kind'>) => l.kind === 'number';

export async function createLabel(
	name: string,
	multiple = false,
	kind: 'choice' | 'number' = 'choice'
): Promise<Label> {
	const now = Date.now();
	const label: Label = {
		id: crypto.randomUUID(),
		name,
		multiple,
		...(kind === 'number' ? { kind, summary: 'none' as const } : {}),
		order: await nextLabelOrder(),
		createdAt: now,
		updatedAt: now,
		deletedAt: null
	};
	await db.labels.add(label);
	return label;
}

export async function seedLabelsIfEmpty(names: {
	seller: string;
	category: string;
}): Promise<void> {
	await db.transaction('rw', db.labels, async () => {
		if ((await db.labels.count()) > 0) return;
		const now = Date.now();
		const mk = (name: string, order: number): Label => ({
			id: crypto.randomUUID(),
			name,
			multiple: false,
			order,
			createdAt: now,
			updatedAt: now,
			deletedAt: null
		});
		await db.labels.bulkAdd([mk(names.seller, 0), mk(names.category, 1)]);
	});
}

export async function updateLabel(
	id: string,
	patch: Partial<Pick<Label, 'name' | 'multiple' | 'order' | 'summary'>>
): Promise<void> {
	const { name, multiple, order, summary } = patch;
	const clean: Partial<Label> = {};
	if (summary !== undefined) clean.summary = summary;
	if (name !== undefined) clean.name = name;
	if (multiple !== undefined) clean.multiple = multiple;
	if (order !== undefined) clean.order = order;
	await db.labels.update(id, { ...clean, updatedAt: Date.now() });
}

export async function deleteLabel(id: string): Promise<void> {
	await db.transaction('rw', [db.labels, db.labelValues, db.books], async () => {
		const now = Date.now();
		await db.labels.update(id, { deletedAt: now, updatedAt: now });
		await db.labelValues
			.where('labelId')
			.equals(id)
			.modify((v: LabelValue) => {
				v.deletedAt = now;
				v.updatedAt = now;
			});
		await db.books
			.filter((b) => id in b.labels || (!!b.numbers && id in b.numbers))
			.modify((b) => {
				delete b.labels[id];
				if (b.numbers) delete b.numbers[id];
				b.updatedAt = now;
			});
	});
}

export async function createLabelValue(labelId: string, name: string): Promise<LabelValue> {
	const now = Date.now();
	const siblings = await db.labelValues.where('labelId').equals(labelId).toArray();
	const value: LabelValue = {
		id: crypto.randomUUID(),
		labelId,
		name,
		order: siblings.reduce((m, v) => Math.max(m, v.order), -1) + 1,
		createdAt: now,
		updatedAt: now,
		deletedAt: null
	};
	await db.labelValues.add(value);
	return value;
}

export async function renameLabelValue(id: string, name: string): Promise<void> {
	await db.labelValues.update(id, { name, updatedAt: Date.now() });
}

export async function listLabels(): Promise<Label[]> {
	const rows = await db.labels.orderBy('order').toArray();
	return rows.filter((l) => l.deletedAt === null);
}

export async function listLabelValues(labelId?: string): Promise<LabelValue[]> {
	const rows = labelId
		? await db.labelValues.where('labelId').equals(labelId).toArray()
		: await db.labelValues.toArray();
	return rows.filter((v) => v.deletedAt === null).sort((a, b) => a.order - b.order);
}

export async function countBooksWithValue(valueId: string): Promise<number> {
	return db.books
		.filter(
			(b) => b.deletedAt === null && Object.values(b.labels).some((ids) => ids.includes(valueId))
		)
		.count();
}

export async function deleteLabelValue(id: string): Promise<number> {
	return db.transaction('rw', [db.labelValues, db.books], async () => {
		const now = Date.now();
		await db.labelValues.update(id, { deletedAt: now, updatedAt: now });
		let live = 0;
		// Strips from every book, soft-deleted included; returns only the live count.
		await db.books
			.filter((b) => Object.values(b.labels).some((ids) => ids.includes(id)))
			.modify((b) => {
				if (b.deletedAt === null) live++;
				for (const k of Object.keys(b.labels)) b.labels[k] = b.labels[k].filter((x) => x !== id);
				b.updatedAt = now;
			});
		return live;
	});
}
