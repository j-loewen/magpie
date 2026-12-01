import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { ERROR_CODES } from '@notes/shared';
import { formatMinutes, noteTypeList, pageFactsText } from '@notes/note-types';
import { formatLocale, translateError } from '../../../packages/note-types/src/i18n';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const LOCALES = path.join(ROOT, 'apps/web/src/locales');
const SOURCES = ['apps/web/src', 'packages/note-types/src'].map((dir) => path.join(ROOT, dir));

type Texts = { [key: string]: string | Texts };
const flatten = (texts: Texts, prefix = ''): [string, string][] =>
  Object.entries(texts).flatMap(([k, v]) => (typeof v === 'string' ? [[prefix + k, v] as [string, string]] : flatten(v, `${prefix}${k}.`)));
const readLocale = (file: string) => new Map(flatten(JSON.parse(fs.readFileSync(path.join(LOCALES, file), 'utf8')) as Texts));

const PLURAL = /_(zero|one|two|few|many|other)$/;
const en = readLocale('en.json');
const enKeys = new Set([...en.keys()].map((k) => k.replace(PLURAL, '')));

const source = SOURCES.flatMap((dir) =>
  fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8')),
).join('\n');

/**
 * Keys written out in the code: t('a.b'), and 'a.b' in conditions like t(x ? 'a.b' : 'a.c').
 * Not browser storage keys, which look the same (`key: 'notes.code.wrap'`, `…_KEY = '…'`).
 */
const groups = [...new Set([...enKeys].map((k) => k.split('.')[0]!))];
const literal = new Set([...source.matchAll(new RegExp(`(?<!key: |_KEY = )'((?:${groups.join('|')})(?:\\.[\\w-]+)+)'`, 'g'))].map((m) => m[1]!));
/** Keys with a variable part, t(`a.${x}.b`), as patterns. */
const dynamic = [...new Set([...source.matchAll(/\bt\(\s*`([^`]+)`|key = `(errors\.[^`]+)`/g)].map((m) => (m[1] ?? m[2])!))].map(
  (key) => new RegExp(`^${key.replace(/\./g, '\\.').replace(/\$\{[^}]+\}/g, '[\\w-]+')}$`),
);

describe('English texts', () => {
  it('has every text the code uses', () => {
    expect(literal.size).toBeGreaterThan(300);
    expect([...literal].filter((k) => !enKeys.has(k))).toEqual([]);
    expect(dynamic.filter((re) => ![...enKeys].some((k) => re.test(k)))).toEqual([]);
  });

  it('has no texts the code does not use', () => {
    expect([...enKeys].filter((k) => !literal.has(k) && !dynamic.some((re) => re.test(k)))).toEqual([]);
  });

  it('has both plural forms', () => {
    const plural = [...en.keys()].filter((k) => PLURAL.test(k)).map((k) => k.replace(PLURAL, ''));
    expect(plural.filter((k) => !en.has(`${k}_one`) || !en.has(`${k}_other`))).toEqual([]);
  });

  it('has every error code, note type and note icon', () => {
    expect(ERROR_CODES.filter((code) => !enKeys.has(`errors.${code}`))).toEqual([]);
    const types = noteTypeList.flatMap((t) => [`noteTypes.${t.id}.label`, `noteTypes.${t.id}.description`]);
    expect(types.filter((k) => !enKeys.has(k))).toEqual([]);
    const icons = [...fs.readFileSync(path.join(ROOT, 'apps/web/src/lib/note-icons.ts'), 'utf8').matchAll(/key: '([^']+)'/g)];
    expect(icons.length).toBeGreaterThan(100);
    expect(icons.filter((m) => !enKeys.has(`icons.${m[1]}`))).toEqual([]);
  });
});

describe('other languages', () => {
  it('only translate texts that exist, with the same values in them', () => {
    const values = (text: string) => [...new Set(text.match(/\{\{\w+\}\}/g) ?? [])].sort();
    for (const file of fs.readdirSync(LOCALES).filter((f) => f !== 'en.json')) {
      for (const [key, text] of readLocale(file)) {
        const base = key.replace(PLURAL, '');
        expect(enKeys, `${file}: ${key}`).toContain(base);
        // Plural forms may leave the number out ("one item").
        if (!PLURAL.test(key)) expect(values(text), `${file}: ${key}`).toEqual(values(en.get(base)!));
      }
    }
  });
});

describe('translated texts', () => {
  afterEach(async () => void (await i18next.changeLanguage('en')));

  it('translates errors with their values, and falls back to the server message', () => {
    expect(translateError({ code: 'locked_out', params: { count: 1 } })).toBe('Too many wrong attempts. Try again in 1 minute.');
    expect(translateError({ code: 'locked_out', params: { count: 4 } })).toBe('Too many wrong attempts. Try again in 4 minutes.');
    expect(translateError({ code: 'FST_SOMETHING' }, 'From the server')).toBe('From the server');
    expect(translateError(undefined, 'From the server')).toBe('From the server');
    // A reason that is an error itself, and names that look like i18next syntax.
    expect(
      translateError({ code: 'import_nothing_reason', params: { name: '{{x}} $t(errors.title)', reason: '?', reasonCode: 'mindmap_too_big', max: 5000 } }),
    ).toBe('Nothing could be imported: {{x}} $t(errors.title): A mind map can have at most 5000 topics');
  });

  it('follows the language in texts, numbers and dates', async () => {
    i18next.addResourceBundle('de', 'translation', { facts: { minutes: '{{n}} Min.', songs_one: '{{n}} Titel', songs_other: '{{n}} Titel' } });
    await i18next.changeLanguage('de');
    expect(formatLocale()).toMatch(/^de\b/);
    expect(formatMinutes(10)).toBe('10 Min.');
    const product = { '@type': 'Product', aggregateRating: { ratingValue: 4.6, reviewCount: 1234 } };
    expect(pageFactsText([product])).toBe('★ 4,6 (1.234)');
    const album = { '@type': 'MusicAlbum', byArtist: { name: 'Pink Floyd' }, numTracks: 10 };
    expect(pageFactsText([album])).toBe('Pink Floyd · 10 Titel');
  });
});
