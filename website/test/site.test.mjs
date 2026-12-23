import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from '../build.mjs';
import { openItems, site } from '../site.config.mjs';
import { pages } from '../src/pages/index.mjs';

build();
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const html = Object.fromEntries(pages.map((p) => [p.path, readFileSync(join(dist, p.path.endsWith('/') ? `${p.path}index.html` : p.path), 'utf8')]));
const words = (s) => s.replace(/<script type="application[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ');

test('every local link, file and anchor exists', () => {
  for (const [path, page] of Object.entries(html)) {
    for (const [, ref] of page.matchAll(/(?:href|src)="([^"]+)"/g)) {
      if (/^(https:|mailto:)/.test(ref)) continue;
      const [file, id] = (ref.startsWith('#') ? path + ref : ref).split('#');
      const target = file.endsWith('/') ? `${file}index.html` : file;
      assert.ok(existsSync(join(dist, target)), `${path}: ${ref}`);
      if (id) assert.ok(html[file].includes(`id="${id}"`), `${path}: no anchor ${ref}`);
    }
  }
});

test('pages hold nothing the security headers would block', () => {
  for (const [path, page] of Object.entries(html)) {
    assert.doesNotMatch(page, /\sstyle=|<style|\son[a-z]+=|<script(?![^>]*src="\/assets\/)(?! type="application\/ld\+json")/, path);
  }
});

test('no two elements on a page share an id, and each page has one h1', () => {
  for (const [path, page] of Object.entries(html)) {
    const ids = [...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, path);
    assert.equal(page.match(/<h1/g).length, 1, path);
  }
});

test('no claim we cannot support', () => {
  const never = /certified by|IRD approved|100 ?%|world.class|revolutionary|trusted by|surge/i;
  for (const [path, page] of Object.entries(html)) assert.doesNotMatch(words(page), never, path);
  // The marketplace is designed, not open: wherever it is named, the page says so.
  for (const path of ['/', '/ai-and-people/']) {
    const at = html[path].search(/marketplace of/);
    assert.match(html[path].slice(at - 200, at), /class="tag">Coming</, path);
  }
  // What is not built may appear only in the "not yet" list.
  for (const [path, page] of Object.entries(html)) {
    const text = page.replace(/<(section|div)[^>]*id="not-yet"[\s\S]*?<\/\1>/, '');
    assert.doesNotMatch(words(text), /payroll|manufactur|\bHR\b|hotel/i, path);
  }
});

test('wholesale prices and costs never reach the public site', () => {
  for (const [path, page] of Object.entries(html)) assert.doesNotMatch(words(page), /wholesale|\b1,650\b|\b16,500\b|margin/i, path);
});

test('prices come from the settings', () => {
  assert.match(html['/prices/'], new RegExp(site.price.month.licence.toLocaleString('en-US')));
  assert.equal(site.price.year.licence, site.price.month.licence * 10);
});

test('a public build stops while something is unfinished', () => {
  if (openItems().length) assert.throws(() => build({ release: true }), /Not ready/);
  assert.deepEqual(openItems({ emailWorks: true, legalReviewed: true, legalName: 'x', legalAddress: 'y' }), []);
});

const read = (file) => readFileSync(join(dist, file), 'utf8');

test('search titles and descriptions are unique and fit', () => {
  const shown = pages.filter((p) => !p.hidden);
  for (const p of shown) {
    const title = html[p.path].match(/<title>(.*?)<\/title>/)[1];
    assert.ok(title.length <= 60, `${title.length}: ${title}`);
    assert.ok(p.description.length >= 70 && p.description.length <= 160, `${p.path} ${p.description.length}`);
  }
  assert.equal(new Set(shown.map((p) => p.description)).size, shown.length);
});

test('what search engines and AI assistants read matches the page', () => {
  for (const p of pages.filter((x) => !x.hidden)) {
    const graph = JSON.parse(html[p.path].match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph'];
    const app = graph.find((x) => x['@type'] === 'SoftwareApplication');
    assert.deepEqual(app.offers.map((o) => o.price), [site.price.month.licence, site.price.year.licence]);
    assert.ok(!JSON.stringify(graph).match(/aggregateRating|"review"/), 'no invented ratings');
    for (const q of graph.find((x) => x['@type'] === 'FAQPage')?.mainEntity ?? []) {
      assert.ok(html[p.path].includes(`<dt>${q.name}</dt><dd>${q.acceptedAnswer.text}</dd>`), q.name);
    }
    const md = read(`${p.path}index.md`);
    assert.match(md, /^# /m, p.path);
    assert.doesNotMatch(md, /<[a-z]/, p.path);
  }
  for (const file of ['llms.txt', 'llms-full.txt']) assert.doesNotMatch(read(file), /IRD approved|trusted by|surge|wholesale|1,650/i, file);
  assert.match(read('llms.txt'), new RegExp(site.price.month.licence.toLocaleString('en-US')));
});

test('tax invoice wording follows the setting', () => {
  // BookOne may not be called compliant with the gazette while its invoice number differs from it.
  if (!site.taxInvoiceNumberReady) for (const p of ['/standards/', '/questions/']) assert.match(html[p], /number is being changed to the pattern in gazette 2481/);
});
