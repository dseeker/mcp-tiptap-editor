/** Heading text with images dropped and links reduced to their label. */
export const withoutLinks = (text: string): string =>
  text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

const slugBase = (text: string) =>
  withoutLinks(text)
    .replace(/<[^>]+>/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');

/** GitHub-style anchors for every heading; duplicates get -1, -2 skipping other headings' own slugs. */
export function slugs(texts: string[]): string[] {
  const bases = texts.map(slugBase);
  const own = new Set(bases);
  const used = new Set<string>();
  return bases.map((base) => {
    let candidate = base;
    for (let n = 1; used.has(candidate) || (candidate !== base && own.has(candidate)); n++) {
      candidate = `${base}-${n}`;
    }
    used.add(candidate);
    return candidate;
  });
}
