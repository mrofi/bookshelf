import { describe, expect, it } from 'vitest';
import { viewfinderRect } from './camera.js';

describe('viewfinderRect', () => {
	it('maps the on-screen box to frame pixels when a landscape frame covers a portrait box', () => {
		// 1920x1080 frame shown in a 300x400 element: scaled by 400/1080, sides cropped.
		const r = viewfinderRect(
			{ width: 1920, height: 1080 },
			{ width: 300, height: 400 },
			{
				width: 1,
				height: 0.5
			}
		);
		// Visible frame part is 810x1080; read its full width and half its height, centred.
		expect(r).toEqual({ x: 555, y: 270, width: 810, height: 540 });
	});

	it('portrait frame (phones usually report one) in a portrait box', () => {
		const r = viewfinderRect(
			{ width: 1080, height: 1920 },
			{ width: 300, height: 400 },
			{
				width: 1,
				height: 0.5
			}
		);
		// Scale 300/1080: visible part 1080x1440.
		expect(r).toEqual({ x: 0, y: 600, width: 1080, height: 720 });
	});
});
