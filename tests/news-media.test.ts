import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectMedia, MediaError } from '../news/media/inspect';
import { enforcePolicy, mediaIdFor } from '../news/media/record';
import { sanitizeSvg } from '../news/media/svg';
import { concat, png, pngChunk } from './helpers';

const code = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (error instanceof MediaError) return error.code;
    throw error;
  }
  return 'accepted';
};
const text = (value: string) => new TextEncoder().encode(value);
const has = (bytes: Uint8Array, value: string) => Buffer.from(bytes).includes(value, 0, 'latin1');
const u16 = (n: number) => new Uint8Array([n >> 8, n & 255]);
const u32le = (n: number) => new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24]);
const tiff = (orientation: number) => concat('II*\0', u32le(8), new Uint8Array([1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0]), u32le(0), 'GPS-37.5665');
const segment = (marker: number, data: Uint8Array) => concat(new Uint8Array([0xff, marker]), u16(data.length + 2), data);
const jpeg = (orientation = 1) =>
  concat(
    new Uint8Array([0xff, 0xd8]), segment(0xe0, concat('JFIF\0', new Uint8Array(9))), segment(0xe1, concat('Exif\0\0', tiff(orientation))),
    segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>')), segment(0xfe, text('comment')), segment(0xe2, concat('ICC_PROFILE\0', 'profile')),
    segment(0xc0, concat(new Uint8Array([8]), u16(300), u16(400), new Uint8Array(6))), segment(0xda, new Uint8Array(4)), new Uint8Array([1, 2, 3, 0xff, 0xd9]), 'TRAILING<script>',
  );
const riff = (type: string, data: Uint8Array) => concat(type, u32le(data.length), data, new Uint8Array(data.length & 1));
const webp = (...chunks: Uint8Array[]) => {
  const body = concat('WEBP', ...chunks);
  return concat('RIFF', u32le(body.length), body);
};
const vp8x = (flags: number, w: number, h: number) => riff('VP8X', concat(new Uint8Array([flags, 0, 0, 0]), u32le(w - 1).slice(0, 3), u32le(h - 1).slice(0, 3)));

test('metadata, location and trailing data are removed without touching pixels', () => {
  const a = inspectMedia(png(10, 6, { extra: [pngChunk('tEXt', text('Author\0secret')), pngChunk('eXIf', tiff(6))] }));
  assert.deepEqual([a.width, a.height, a.orientation, a.ext], [10, 6, 6, 'png']);
  assert.ok(!has(a.clean, 'secret') && !has(a.clean, 'GPS'));
  assert.deepEqual(a.clean, png(10, 6));

  const b = inspectMedia(jpeg(6));
  assert.deepEqual([b.width, b.height, b.orientation, b.contentType], [400, 300, 6, 'image/jpeg']);
  for (const gone of ['GPS', 'xmpmeta', 'comment', 'TRAILING']) assert.ok(!has(b.clean, gone), gone);
  assert.ok(has(b.clean, 'ICC_PROFILE'));

  const c = inspectMedia(webp(vp8x(0x0c, 640, 480), riff('VP8L', new Uint8Array(10)), riff('EXIF', tiff(1)), riff('XMP ', text('<x:xmpmeta>'))));
  assert.deepEqual([c.width, c.height, c.animated], [640, 480, false]);
  assert.ok(!has(c.clean, 'GPS') && !has(c.clean, 'xmpmeta'));
  assert.equal(new DataView(c.clean.buffer, c.clean.byteOffset).getUint32(4, true), c.clean.length - 8);
  assert.deepEqual(inspectMedia(c.clean).clean, c.clean);
});

test('animation is recognised and passes through frame by frame', () => {
  const frame = concat(new Uint8Array([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0]));
  const loop = concat(new Uint8Array([0x21, 0xff, 11]), 'NETSCAPE2.0', new Uint8Array([3, 1, 0, 0, 0]));
  const comment = concat(new Uint8Array([0x21, 0xfe, 6]), 'secret', new Uint8Array([0]));
  const gif = concat('GIF89a', new Uint8Array([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]), loop, comment, frame, frame, new Uint8Array([0x3b]));
  const info = inspectMedia(gif);
  assert.equal(info.animated, true);
  assert.equal(info.clean.length, gif.length - comment.length);
  assert.equal(inspectMedia(webp(vp8x(2, 10, 10), riff('ANIM', new Uint8Array(6)), riff('ANMF', new Uint8Array(20)))).animated, true);
});

test('files are identified by content and disguises are refused', () => {
  assert.equal(code(() => inspectMedia(text('<html><script>alert(1)</script></html>'))), 'media.unsupported');
  assert.equal(code(() => inspectMedia(text('#!/bin/sh\nrm -rf / # image.png'))), 'media.unsupported');
  assert.equal(code(() => inspectMedia(concat('MZ', new Uint8Array(64)))), 'media.unsupported');
  assert.equal(code(() => inspectMedia(png().slice(0, 60))), 'media.corrupt');
  assert.equal(code(() => inspectMedia(jpeg().slice(0, 90))), 'media.corrupt');
  const polyglot = inspectMedia(concat(png(), '<script>alert(1)</script>'));
  assert.ok(!has(polyglot.clean, 'script'));
});

test('captions are normalized UTF-8 and documents with active content are refused', () => {
  const vtt = inspectMedia(text('\uFEFFWEBVTT\r\n\r\n00:00.000 --> 00:01.000\r\n안녕\r\n'));
  assert.equal(new TextDecoder().decode(vtt.clean), 'WEBVTT\n\n00:00.000 --> 00:01.000\n안녕\n');
  assert.equal(inspectMedia(text('1\n00:00:00,000 --> 00:00:01,000\nHi\n')).ext, 'srt');
  assert.equal(code(() => inspectMedia(concat('WEBVTT\n\n', new Uint8Array([0xff, 0xfe, 0xfd])))), 'media.unsupported');
  assert.equal(inspectMedia(text('%PDF-1.7\n1 0 obj\nendobj\n%%EOF')).ext, 'pdf');
  assert.equal(code(() => inspectMedia(text('%PDF-1.7\n<< /OpenAction << /S /JavaScript /JS (x) >> >>\n%%EOF'))), 'media.active_content');
});

test('SVG keeps drawings and refuses anything active or external', () => {
  const svg = (inner: string, attrs = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"${attrs}>${inner}</svg>`;
  const ok = sanitizeSvg('<?xml version="1.0"?><!-- c -->' + svg('<metadata><x:y xmlns:x="z">m</x:y></metadata>\n  <defs><linearGradient id="g"/></defs><path d="M0 0h1" fill="url(#g)"/><use href="#g"/><text>A &amp; B</text>'));
  assert.deepEqual([ok.width, ok.height], [20, 10]);
  assert.doesNotMatch(ok.source, /metadata|<!--|\?xml/);
  assert.ok(ok.source.includes('fill="url(#g)"') && ok.source.includes('A &amp; B'));
  for (const bad of [
    svg('<script>alert(1)</script>'), svg('<path onload="alert(1)"/>'), svg('', ' onload="alert(1)"'), svg('<foreignObject><body/></foreignObject>'),
    svg('<a href="javascript:alert(1)"><path/></a>'), svg('<use href="https://evil.example/x.svg#a"/>'), svg('<use xlink:href="data:image/svg+xml,x"/>'),
    svg('<image href="https://evil.example/p.png"/>'), svg('<style>@import url(https://evil.example)</style>'), svg('<path style="fill:url(https://evil.example)"/>'),
    svg('<path fill="url(https://evil.example/x)"/>'), svg('<animate attributeName="href" to="javascript:x"/>'), svg('<set attributeName="onload" to="x"/>'),
    '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + svg('<text>&x;</text>'), svg('<text>&x;</text>'), svg('<path fill="java&#115;cript:x"/>'),
    svg('<path/>') + '<script/>', '<svg viewBox="0 0 1 1"></svg>', svg('<path>'), svg('<text><![CDATA[<script>]]></text>'),
  ]) assert.throws(() => sanitizeSvg(bad), MediaError, bad);
});

test('comments cannot hide anything in an SVG, nor keep the server busy', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0"/></svg>';
  assert.equal(inspectMedia(text('\n<?xml version="1.0"?>\n<!-- a --> <!-- b -->\n' + svg)).ext, 'svg');
  for (const bad of ['<!-<!-- x -->- --><script/>', '<scr<!-- x -->ipt/>', '<!-- open'])
    assert.throws(() => sanitizeSvg(svg.replace('<path', bad + '<path')), MediaError, bad);
  const started = performance.now();
  assert.equal(code(() => inspectMedia(text('<!--' + '--><!--'.repeat(20_000)))), 'media.unsupported');
  assert.ok(performance.now() - started < 1000, 'a run of comments takes no exponential time');
});

test('the server refuses files that skipped optimization', async () => {
  assert.equal(code(() => enforcePolicy(png(8, 8), 'article')), 'accepted');
  assert.equal(code(() => enforcePolicy(png(4, 4, { declared: [1601, 10] }), 'article')), 'media.not_optimized');
  assert.equal(code(() => enforcePolicy(png(4, 4, { declared: [50_000, 50_000] }), 'cover')), 'media.not_optimized');
  assert.equal(code(() => enforcePolicy(png(8, 8, { extra: [pngChunk('eXIf', tiff(6))] }), 'article')), 'media.not_optimized');
  assert.equal(code(() => enforcePolicy(png(8, 8, { extra: [pngChunk('iCCP', new Uint8Array(300_000))] }), 'thumbnail')), 'media.too_large');
  assert.equal(code(() => enforcePolicy(text('WEBVTT\n\n00:00.000 --> 00:01.000\nx'), 'cover')), 'media.wrong_kind');
  assert.equal(code(() => enforcePolicy(png(), 'clip')), 'media.wrong_kind');
  const [a, b] = [inspectMedia(png()), inspectMedia(png(8, 8, { extra: [pngChunk('tEXt', text('x\0y'))] }))];
  assert.equal(await mediaIdFor(a), await mediaIdFor(b));
});
