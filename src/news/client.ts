import './news.css';

type Entry = {
  url: string; title: string; description: string; category: string; topic?: string;
  date: string; day: string; tags: string[]; thumb: string | null;
  language?: string; languageName?: string;
};

/** Progressive enhancement only: every page is complete without this script. */
for (const block of document.querySelectorAll<HTMLElement>('.code')) {
  const labels = block.closest<HTMLElement>('[data-copy-label]')?.dataset;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = labels?.copyLabel ?? 'Copy';
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(block.querySelector('code')?.textContent ?? '');
    button.textContent = labels?.copiedLabel ?? 'Copied';
    setTimeout(() => (button.textContent = labels?.copyLabel ?? 'Copy'), 1600);
  });
  block.append(button);
}

for (const video of document.querySelectorAll<HTMLElement>('[data-youtube]')) {
  video.addEventListener('click', (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    const frame = document.createElement('iframe');
    frame.src = `https://www.youtube-nocookie.com/embed/${video.dataset.youtube}?autoplay=1`;
    frame.title = video.dataset.title ?? 'YouTube';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    video.replaceChildren(frame);
    frame.focus();
  }, { once: true });
}

const share = document.querySelector<HTMLButtonElement>('[data-share]');
if (share) {
  share.hidden = false;
  share.addEventListener('click', async () => {
    const url = document.querySelector<HTMLLinkElement>('link[rel=canonical]')?.href ?? location.href;
    if (navigator.share) return void navigator.share({ title: document.title, url }).catch(() => {});
    await navigator.clipboard.writeText(url);
    const label = share.textContent;
    share.textContent = document.querySelector<HTMLElement>('[data-copied-label]')?.dataset.copiedLabel ?? 'Copied';
    setTimeout(() => (share.textContent = label), 1600);
  });
}

const input = document.querySelector<HTMLInputElement>('[data-search]');
const results = document.querySelector<HTMLElement>('[data-results]');
const template = document.querySelector<HTMLTemplateElement>('template[data-row]');
const status = document.querySelector<HTMLElement>('[data-search-status]');
if (input && results && template && status) {
  let index: Promise<Entry[] | null> | undefined;
  /** Null when the index could not be loaded. The next keystroke tries again. */
  const load = () =>
    (index ??= fetch(input.dataset.search!)
      .then((response) => (response.ok ? (response.json() as Promise<Entry[]>) : Promise.reject(new Error())))
      .catch(() => {
        index = undefined;
        return null;
      }));
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase();
  const render = async () => {
    const words = normalize(input.value).split(/\s+/).filter(Boolean);
    const loaded = words.length ? await load() : [];
    const entries = loaded ?? [];
    if (words.join() !== normalize(input.value).split(/\s+/).filter(Boolean).join()) return;
    const found = entries
      .map((entry) => {
        const title = normalize(entry.title);
        const rest = normalize([entry.description, entry.topic ?? '', entry.category, ...entry.tags].join(' '));
        if (!words.every((w) => title.includes(w) || rest.includes(w))) return null;
        return { entry, score: words.filter((w) => title.includes(w)).length };
      })
      .filter((hit) => hit !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, 30);
    results.replaceChildren(
      ...found.map(({ entry }) => {
        const row = template.content.cloneNode(true) as DocumentFragment;
        const field = <T extends HTMLElement>(name: string) => row.querySelector<T>(`[data-field=${name}]`)!;
        const link = field<HTMLAnchorElement>('title');
        link.href = entry.url;
        link.textContent = entry.title;
        field('description').textContent = entry.description;
        field('category').textContent = entry.category;
        if (entry.topic) field('topic').textContent = entry.topic;
        else field('topic').remove();
        const time = field<HTMLTimeElement>('date');
        time.dateTime = entry.date;
        time.textContent = entry.day;
        const language = field('language');
        if (entry.language) {
          language.textContent = entry.languageName ?? '';
          for (const part of [language, link, field('description')]) part.lang = entry.language;
          link.hreflang = entry.language;
        } else language.remove();
        const image = field<HTMLImageElement>('thumb');
        if (entry.thumb) image.src = entry.thumb;
        else image.remove();
        return row;
      }),
    );
    const searching = words.length > 0;
    for (const part of document.querySelectorAll<HTMLElement>('[data-listing]')) part.hidden = searching;
    results.hidden = !found.length;
    status.hidden = !searching || found.length > 0;
    status.textContent = status.hidden ? '' : ((loaded ? input.dataset.empty : input.dataset.failed) ?? '');
  };
  input.hidden = false;
  input.addEventListener('focus', () => void load(), { once: true });
  input.addEventListener('input', () => void render());
}
