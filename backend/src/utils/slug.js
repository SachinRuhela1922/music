import crypto from 'node:crypto';

export function slugify(text) {
  const base = String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f]+/g, '-') // keep Devanagari
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base || 'item';
}

export function uniqueSlug(text) {
  return `${slugify(text)}-${crypto.randomBytes(3).toString('hex')}`;
}

// Lowercased, accent-free, single-spaced: used for anchored prefix search (index friendly).
export function searchKey(text) {
  return String(text || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
