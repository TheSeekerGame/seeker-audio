// The web: every palette pitch from the base up six octaves, laid on a spiral.
// Angle is position within the octave (the root points up); distance from the
// centre is height. The studio's harmonic field and the listening view both draw it.

import { indexValue, foldHarmonic, ratioLabel, oddPart } from '../tuning.js';

export const OCTAVES = 6;

// Where everything is, in a square of `size` whose first pitch is `inner` from the
// centre and whose last octave ends `margin` from the edge.
export function webLayout(comp, size, inner, margin = 38) {
	const n = comp.palette.length;
	const c = size / 2;
	const outer = c - margin;
	const nodes = [];
	for (let k = 0; k < OCTAVES; k++) {
		for (let d = 0; d < n; d++) {
			const value = indexValue(comp.palette, d);
			const p = k + Math.log2(value);
			const angle = 2 * Math.PI * (p - k) - Math.PI / 2;
			const r = inner + ((outer - inner) * p) / OCTAVES;
			const harmonic = comp.palette[d];
			const simplicity = Math.max(0, 1 - Math.log2(oddPart(harmonic)) / 7);
			nodes.push({
				x: c + r * Math.cos(angle),
				y: c + r * Math.sin(angle),
				r: (1.6 + 2.2 * simplicity) * (0.8 + (0.4 * k) / OCTAVES),
				p,
				k,
				d,
				freq: comp.base * 2 ** k * value,
				index: (k - comp.root) * n + d,
				label: ratioLabel(foldHarmonic(harmonic)),
				root: d === 0,
			});
		}
	}
	return { n, c, inner, outer, root: comp.root, spacing: (outer - inner) / OCTAVES, nodes };
}

// A place on the web's threads for any pitch, `p` octaves above the base.
export function placeOn(web, p) {
	const { nodes } = web;
	let i = 0;
	while (i < nodes.length - 2 && nodes[i + 1].p <= p) i++;
	const a = nodes[i];
	const b = nodes[i + 1];
	const t = Math.max(0, Math.min(1, (p - a.p) / (b.p - a.p)));
	return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, r: a.r + (b.r - a.r) * t };
}

// The still part of the web: rays, threads, and dots.
export function drawWeb(g, web, { font = 10, gap = 17, scale = 1, labels = true } = {}) {
	const { n, c, inner, outer, nodes } = web;
	// Rays, one per palette degree.
	g.lineWidth = 1;
	g.font = `${font}px JetBrains Mono, ui-monospace, monospace`;
	g.textAlign = 'center';
	g.textBaseline = 'middle';
	for (let d = 0; d < n; d++) {
		const node = nodes[d];
		const angle = Math.atan2(node.y - c, node.x - c);
		const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
		g.strokeStyle = d === 0 ? '#2a2a31' : '#141418';
		g.beginPath();
		g.moveTo(c + inner * cos, c + inner * sin);
		g.lineTo(c + (outer + 8) * cos, c + (outer + 8) * sin);
		g.stroke();
		if (!labels) continue;
		g.fillStyle = d === 0 ? '#a9a9b2' : '#5c5c66';
		g.fillText(node.label, c + (outer + gap) * cos, c + (outer + gap) * sin);
	}
	// Nested polygons: each octave's notes joined in order.
	for (let k = 0; k < OCTAVES; k++) {
		const ring = nodes.filter((node) => node.k === k);
		const fade = 0.25 + (0.75 * k) / OCTAVES;
		g.strokeStyle = `rgba(150,150,165,${0.16 * fade})`;
		g.beginPath();
		ring.forEach((node, i) => (i ? g.lineTo(node.x, node.y) : g.moveTo(node.x, node.y)));
		g.closePath();
		g.stroke();
	}
	// The spiral through every pitch in order.
	g.strokeStyle = 'rgba(190,190,205,0.22)';
	g.beginPath();
	nodes.forEach((node, i) => (i ? g.lineTo(node.x, node.y) : g.moveTo(node.x, node.y)));
	g.stroke();
	// The composition's root octave stands out.
	for (const node of nodes) {
		const home = node.k === web.root;
		g.fillStyle = node.root ? (home ? '#ececef' : '#9a9aa4') : home ? '#8a8a94' : '#55555e';
		g.beginPath();
		g.arc(node.x, node.y, node.r * scale, 0, Math.PI * 2);
		g.fill();
	}
}
