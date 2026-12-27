import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(path, 'utf8');

// Extract actual href attributes from the controlled React-generated HTML.
const linkUrls = (html) =>
  Array.from(
    html.matchAll(/<(?:a|link)\b(?:[^"'<>]|"[^"]*"|'[^']*')*?\shref="([^"]*)"/gi),
    ([, href]) => new URL(href, 'https://frillab.com/'),
  );

const hasUrl = (urls, expected) => {
  const target = new URL(expected);
  return urls.some((url) => url.href === target.href);
};

const isDomain = (hostname, domain) =>
  hostname === domain || hostname.endsWith('.' + domain);

const isOrgRepo = (url, repo) => {
  const path = '/frillab/' + repo.toLowerCase();
  const pathname = url.pathname.toLowerCase();
  return url.hostname === 'github.com' &&
    (pathname === path || pathname.startsWith(path + '/'));
};

test('URL checks distinguish actual destinations from lookalike text', () => {
  const expected = 'https://studio.frillab.com/';
  const html = [
    '<a href="https://studio.frillab.com.example.invalid/">Wrong host</a>',
    '<a href="https://example.invalid/?next=https://studio.frillab.com/">Wrong query</a>',
    '<a href="https://studio.frillab.com@example.invalid/">Wrong authority</a>',
    '<a data-href="https://studio.frillab.com/">Not a link</a>',
    '<a title="href=&quot;https://studio.frillab.com/&quot;">Not a link</a>',
  ].join('');
  assert.equal(hasUrl(linkUrls(html), expected), false);
  assert.equal(hasUrl(linkUrls('<a href="https://studio.frillab.com">Studio</a>'), expected), true);
  assert.equal(hasUrl(linkUrls('<a href="https://studio.frillab.com/other">Other</a>'), expected), false);
  assert.equal(isDomain('frilab.com', 'frilab.com'), true);
  assert.equal(isDomain('studio.frilab.com', 'frilab.com'), true);
  assert.equal(isDomain('studio.frillab.com', 'frilab.com'), false);
  assert.equal(isDomain('frilab.com.example.invalid', 'frilab.com'), false);
  assert.equal(isOrgRepo(new URL('https://github.com/FrilLab/FrilStudio/issues'), 'frilstudio'), true);
  assert.equal(isOrgRepo(new URL('https://github.com/FrilLab/frilstudio-example'), 'frilstudio'), false);
});
test('English and Korean pages contain prerendered content and canonical metadata', () => {
  for (const [path, lang, canonical] of [
    ['dist/index.html', 'en', 'https://frillab.com/'],
    ['dist/ko.html', 'ko', 'https://frillab.com/ko'],
  ]) {
    const html = read(path);
    assert.ok(html.includes('<html lang="' + lang + '">'));
    assert.ok(html.includes('<h1'));
    assert.ok(html.includes('rel="canonical" href="' + canonical + '"'));
    for (const id of [
      'ecosystem',
      'copc',
      'tools',
      'products',
      'engineering',
      'open-source',
    ])
      assert.ok(html.includes('id="' + id + '"'));
    const urls = linkUrls(html);
    assert.ok(hasUrl(urls, 'https://github.com/FrilLab/frilassets'));
  }
});
test('redirect destinations are fixed HTTPS URLs on approved hosts', () => {
  const paths = new Set();
  for (const line of read('dist/_redirects').trim().split('\n')) {
    const [path, destination, status] = line.split(/\s+/);
    // Renamed articles redirect permanently, and only within the same news section.
    const renamed = /^((?:\/(?:ko|ja))?\/news)\/[a-z0-9-]+$/.exec(path);
    if (renamed) {
      assert.match(destination.slice(renamed[1].length), /^\/[a-z0-9-]+$/);
      assert.ok(destination.startsWith(renamed[1] + '/'));
      assert.equal(status, '301');
      continue;
    }
    // The feed moved once. It stays in its language too.
    const feed = /^((?:\/(?:ko|ja))?\/news)\/rss\.xml$/.exec(path);
    if (feed) {
      assert.deepEqual([destination, status], [feed[1] + '/feed.xml', '301']);
      continue;
    }
    assert.match(path, /^\/[a-z-]+$/);
    assert.ok(!paths.has(path));
    paths.add(path);
    const url = new URL(destination);
    assert.equal(url.protocol, 'https:');
    assert.equal(url.hostname, 'github.com');
    assert.equal(url.username, '');
    assert.equal(url.password, '');
    assert.equal(url.port, '');
    assert.equal(status, '302');
  }
  assert.ok(!paths.has('/studio'));
});
test('security headers, sitemap and real 404 are included', () => {
  assert.ok(read('dist/_headers').includes("frame-ancestors 'none'"));
  const sitemapUrls = Array.from(
    read('dist/sitemap.xml').matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g),
    ([, loc]) => new URL(loc),
  );
  assert.ok(hasUrl(sitemapUrls, 'https://frillab.com/ko'));
  assert.ok(read('dist/404.html').includes('noindex'));
  const config = JSON.parse(read('wrangler.jsonc'));
  assert.equal(config.main, undefined);
  assert.equal(config.assets.not_found_handling, '404-page');
});

test('static delivery preserves defense-in-depth headers and no runtime Worker', () => {
  const headers = read('dist/_headers');
  for (const expected of [
    'Strict-Transport-Security: max-age=31536000',
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy: strict-origin-when-cross-origin',
    "script-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "worker-src 'none'",
    "frame-ancestors 'none'",
    'frame-src https://www.youtube-nocookie.com;',
  ])
    assert.ok(headers.includes(expected), expected);
  assert.ok(!headers.includes("'unsafe-inline'"));
  assert.ok(!headers.includes("'unsafe-eval'"));
  const config = JSON.parse(read('wrangler.jsonc'));
  assert.equal(config.workers_dev, false);
  assert.equal(config.preview_urls, false);
  assert.deepEqual(config.routes, [
    { pattern: 'frillab.com', custom_domain: true },
  ]);
  assert.equal(config.main, undefined);
  assert.equal(config.assets.directory, './dist');
});

test('homepage has distinct groups and no resource catalog or install examples', () => {
  const groups = {
    ecosystem: [
      'FrilAssets',
      'FrilAdd',
      'FrilCraft',
      'FrilRegistry',
      'FrilRemotion',
    ],
    copc: ['COPC Adapter', 'COPC Tiles', 'COPC Tiles Validate'],
    tools: ['FrilLens', 'FrilSub', 'FrilVault', 'DustFril', 'Frilume'],
    products: ['FrilStudio', 'FrilDay'],
  };
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    const html = read(path);
    for (const [id, names] of Object.entries(groups)) {
      const start = html.indexOf('<section id="' + id + '"');
      assert.ok(start >= 0, id);
      const end = html.indexOf('</section>', start);
      assert.ok(end > start, id);
      const section = html.slice(start, end);
      for (const name of names)
        assert.ok(section.includes('>' + name + '<'), name);
      for (const [otherId, otherNames] of Object.entries(groups)) {
        if (otherId !== id)
          for (const name of otherNames)
            assert.ok(!section.includes('>' + name + '<'), name + ' in ' + id);
      }
    }
    for (const removed of [
      'id="resources"',
      'href="#resources"',
      'id="project-search"',
      'Envelope Reveal',
      'Wedding Journey',
      '--dry-run',
      'registry/public/assets.json',
      'Sisyphus Academy',
    ])
      assert.ok(!html.includes(removed), removed);
    assert.ok(html.includes('aria-pressed="true"'));
  }
});

test('only public repository destinations are published', () => {
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    const html = read(path);
    const urls = linkUrls(html);
    assert.ok(!urls.some((url) => isDomain(url.hostname, 'frillab.com') && url.hostname !== 'frillab.com'));
    for (const repo of [
      'frilassets',
      'friladd',
      'frilcraft',
      'frilregistry',
      'frilremotion',
      'frillens',
      'frilsub',
      'frilvault',
      'dustfril',
      'frilume',
      'frilday',
      'copc-adapter',
      'copc-tiles',
      'copc-tiles-validate',
      'Engineering-Standard',
    ])
      assert.ok(
        hasUrl(urls, 'https://github.com/FrilLab/' + repo),
        repo,
      );
    for (const repo of [
      'frilstudio',
      'sisyphus',
      'frilingo',
      'taegeuk-defense',
      'Polity',
      'people-unfold',
      '.github-private',
    ])
      assert.ok(!urls.some((url) => isOrgRepo(url, repo)), repo);
    const productsStart = html.indexOf('<section id="products"');
    const productsEnd = html.indexOf('</section>', productsStart);
    const productsSection = html.slice(productsStart, productsEnd);
    const studioRow = productsSection.slice(
      productsSection.lastIndexOf('<li', productsSection.indexOf('>FrilStudio<')),
      productsSection.indexOf('</li>', productsSection.indexOf('>FrilStudio<')),
    );
    assert.ok(studioRow.includes('>FrilStudio<'));
    assert.ok(studioRow.includes('aria-hidden="true"'));
    assert.ok(studioRow.includes('md:min-h-11'));
    assert.equal(linkUrls(studioRow).length, 0);
    const engineeringStart = html.indexOf('<section id="engineering"');
    const engineeringEnd = html.indexOf('</section>', engineeringStart);
    const engineeringSection = html.slice(engineeringStart, engineeringEnd);
    assert.ok(engineeringSection.includes('class="project-row '));
    assert.ok(engineeringSection.includes('md:justify-end'));
    assert.ok(
      hasUrl(
        linkUrls(engineeringSection),
        'https://github.com/FrilLab/Engineering-Standard',
      ),
    );
    assert.ok(html.includes('id="workflow-detail"'));
    assert.ok(html.includes('aria-controls="workflow-detail"'));
    assert.ok(!urls.some((url) => isDomain(url.hostname, 'frilab.com')));
  }
  for (const [path, labels] of [
    [
      'dist/index.html',
      {
        chromeWebStore: 'Chrome Web Store',
        vsCodeMarketplace: 'VS Code Marketplace',
      },
    ],
    [
      'dist/ko.html',
      {
        chromeWebStore: 'Chrome 웹 스토어',
        vsCodeMarketplace: 'VS Code 마켓플레이스',
      },
    ],
  ]) {
    const html = read(path);
    const toolsStart = html.indexOf('<section id="tools"');
    const toolsEnd = html.indexOf('</section>', toolsStart);
    const toolsSection = html.slice(toolsStart, toolsEnd);
    const rowFor = (name) => {
      const nameIndex = toolsSection.indexOf('>' + name + '<');
      assert.ok(nameIndex >= 0, name);
      return toolsSection.slice(
        toolsSection.lastIndexOf('<li', nameIndex),
        toolsSection.indexOf('</li>', nameIndex),
      );
    };
    for (const [name, repo, storeUrl, storeLabel] of [
      [
        'FrilLens',
        'https://github.com/FrilLab/frillens',
        'https://chromewebstore.google.com/detail/jhjcpojifknlphdkfehdmjlbejgfpdkn',
        labels.chromeWebStore,
      ],
      [
        'FrilSub',
        'https://github.com/FrilLab/frilsub',
        'https://chromewebstore.google.com/detail/frilsub/nnakjafaekccmdndoalljpedkmcmkhfe',
        labels.chromeWebStore,
      ],
      [
        'FrilVault',
        'https://github.com/FrilLab/frilvault',
        'https://marketplace.visualstudio.com/items?itemName=frillab.frilvault',
        labels.vsCodeMarketplace,
      ],
    ]) {
      const row = rowFor(name);
      const rowUrls = linkUrls(row);
      assert.ok(hasUrl(rowUrls, storeUrl), name + ' store');
      assert.ok(hasUrl(rowUrls, repo), name + ' repo');
      assert.ok(
        row.includes('aria-label="' + name + ' — ' + storeLabel + '"'),
        name + ' store aria-label',
      );
      assert.ok(row.includes('>' + storeLabel + '<'), name + ' store label');
    }
    for (const name of ['DustFril', 'Frilume']) {
      const rowUrls = linkUrls(rowFor(name));
      assert.ok(
        !rowUrls.some(
          (url) =>
            url.hostname === 'chromewebstore.google.com' ||
            url.hostname === 'marketplace.visualstudio.com',
        ),
        name + ' should not link external store',
      );
    }
  }
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    assert.ok(!read(path).includes('Website planned'));
    assert.ok(!read(path).includes('웹사이트 준비 중'));
  }
});

test('published packages link to npm, and nothing else does', () => {
  const packages = {
    FrilAdd: 'friladd',
    'COPC Adapter': '@frillab/copc-adapter',
    'COPC Tiles': '@frillab/copc-tiles',
    'COPC Tiles Validate': '@frillab/copc-tiles-validate',
  };
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    const html = read(path);
    for (const [name, pkg] of Object.entries(packages))
      assert.ok(html.includes('<a href="https://www.npmjs.com/package/' + pkg + '" aria-label="' + name + ' — npm"'), name);
    assert.equal(linkUrls(html).filter((url) => url.hostname === 'www.npmjs.com').length, Object.keys(packages).length);
  }
});

test('both locales prerender a static hero, version and support footer', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.packages[''].dependencies.gsap, pkg.dependencies.gsap);
  assert.equal(
    lock.packages['node_modules/gsap'].version,
    pkg.dependencies.gsap,
  );
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    const html = read(path);
    for (const value of [
      'aria-label="FrilLab"',
      'aria-label="Free. Frictionless. Lab. Build. Experiment. Evolve."',
      'data-brand-title',
      'data-brand-word',
      'data-brand-toggle',
      'data-hero-primary',
      'data-hero-secondary',
      'data-scroll-reveal',
      'data-site-version',
      'mailto:support@frillab.com',
      'data-slot="button"',
    ])
      assert.ok(html.includes(value), value);
    assert.match(html, new RegExp('v' + pkg.version.replaceAll('.', '\\.')));
    assert.ok(!html.includes('style="opacity:0'));
  }
  assert.ok(read('dist/index.html').includes('An independent software lab.'));
  assert.ok(read('dist/ko.html').includes('독립적인 소프트웨어 연구소.'));
  const button = read('src/components/ui/button.tsx');
  assert.ok(button.includes('export function Button'));
  assert.ok(button.includes('export const buttonVariants'));
});

test('ecosystem selection spans the row and footer is minimal', () => {
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    const html = read(path);
    assert.match(html, /<li[^>]*data-active="true"[^>]*>/);
    assert.match(
      html,
      /<button[^>]*aria-pressed="true"[^>]*aria-controls="workflow-detail"/,
    );
    const footer = html.slice(
      html.indexOf('<footer'),
      html.indexOf('</footer>'),
    );
    for (const value of [
      'FrilLab',
      'mailto:support@frillab.com',
      'Version v' + JSON.parse(read('package.json')).version,
    ])
      assert.ok(footer.includes(value), value);
    for (const value of [
      'Build. Experiment. Evolve.',
      'Release history',
      '릴리스 기록',
      'Website source',
      '웹사이트 소스',
      '/frillab/releases',
      'https://github.com/',
      'GitHub / FrilLab',
    ])
      assert.ok(!footer.includes(value), value);
    assert.equal((footer.match(/<a\s/g) || []).length, 1);
    assert.ok(footer.includes('class="brand-fril">Fril</span>'));
    assert.ok(footer.includes('class="brand-lab">Lab</span>'));
    assert.ok(
      footer.includes('href="mailto:support@frillab.com" class="project-link"'),
    );
  }
});

test('brand stage and compact visual marks are prerendered', () => {
  const css = read('src/styles.css');
  assert.match(css, /--brand-fril:\s*#1186ce\s*;/i);
  assert.match(css, /--brand-lab:\s*#ffcd49\s*;/i);
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    const html = read(path);
    assert.match(html, /class="hero-stage\s*"/);
    assert.ok(html.includes('class="brand-fril">Fril</span>'));
    assert.ok(html.includes('class="brand-lab">Lab</span>'));
    assert.equal((html.match(/class="section-mark"/g) || []).length, 5);
    assert.ok(html.includes('class="gear-mark"'));
  }
});

test('brand accents stay on text and arrows rather than row fills', () => {
  const css = read('src/styles.css');
  assert.doesNotMatch(
    css,
    /background(?:-color)?:\s*var\(--brand-(?:fril|lab)\)/,
  );
  assert.match(
    css,
    /\.workflow-row\[data-active=["']true["']\]\s*\{\s*background: var\(--muted\)/,
  );
  assert.match(css, /\.workflow-row\[data-active=["']true["']\] \.workflow-number/);
  assert.match(
    css,
    /\.project-link:focus-visible svg\s*\{\s*color: var\(--brand-arrow\)/,
  );
  assert.match(
    css,
    /\.project-link:hover,\s*\.project-link:focus-visible\s*\{\s*color:\s*var\(--brand-arrow\)/,
  );
});


test('hero prerenders a stable brand title and every suffix in order', () => {
  for (const path of ['dist/index.html', 'dist/ko.html']) {
    const html = read(path);
    const hero = html.slice(html.indexOf('<section id="hero"'), html.indexOf('</section>', html.indexOf('<section id="hero"')));
    assert.match(hero, /<h1[^>]*aria-label="FrilLab"[^>]*>/);
    const words = Array.from(hero.matchAll(/<span[^>]*data-brand-word[^>]*>([^<]+)<\/span>/g), (match) => match[1]);
    assert.deepEqual(words, ['Lab', 'Assets', 'Add', 'Craft', 'Registry', 'Remotion', 'Studio']);
    assert.match(hero, /<button[^>]*hidden[^>]*data-brand-toggle/);
    assert.ok(hero.indexOf('href="#ecosystem"') < hero.indexOf('class="hero-slogan"'));
  }
});

test('404 is a self-contained static recovery page with local media and motion controls', () => {
  const html = read('dist/404.html');
  const css = read('dist/404.css');
  const gif = readFileSync('dist/brand/frillab-intro.gif');
  assert.match(gif.subarray(0, 6).toString('ascii'), /^GIF8[79]a$/);
  for (const value of ['content="noindex"', 'href="/404.css"', 'src="/brand/frillab-intro.gif"', 'href="/"', 'mailto:support@frillab.com', 'Lost in the', 'prefers-reduced-motion', 'Hide animation']) assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /<script\b|<style\b|\sstyle=/i);
  assert.match(css, /\.visual-wrap:has\(input:checked\) \.mascot/);
  assert.match(css, /prefers-reduced-motion: reduce/);
});
