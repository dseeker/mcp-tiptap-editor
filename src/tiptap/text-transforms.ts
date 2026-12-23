/// <reference lib="es2022.intl" />
/** Unicode-aware single-line text transforms and word boundaries */

export type Transformation =
  | 'uppercase'
  | 'lowercase'
  | 'titlecase'
  | 'camelcase'
  | 'snakecase'
  | 'kebabcase'
  | 'slugify'
  | 'reverse';

const capitalize = (word: string): string => {
  const [first = ''] = word;
  return first.toUpperCase() + word.slice(first.length).toLowerCase();
};

const camelCase = (line: string): string =>
  line
    .replace(/(?<![\p{L}\p{M}\p{N}_])[\p{L}\p{N}_]|\p{Lu}/gu, (letter, index) =>
      index === 0 ? letter.toLowerCase() : letter.toUpperCase()
    )
    .replace(/\s+/g, '');

const separatedCase = (line: string, separator: string): string =>
  line
    .replace(/(\p{Lu})/gu, ' $1')
    .trim()
    .replace(/\s+/g, separator)
    .toLowerCase();

const slugify = (line: string): string =>
  line
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-|-$/g, '');

/** Reverse by grapheme, so emoji and combining marks stay intact */
const reverse = (line: string): string => {
  // printable ASCII and tabs are one grapheme each; the segmenter is some 30x slower
  const graphemes = /^[\t -~]*$/.test(line)
    ? line.split('')
    : Array.from(new Intl.Segmenter().segment(line), (s) => s.segment);
  return graphemes.reverse().join('');
};

export const TRANSFORMS: Record<Transformation, (line: string) => string> = {
  uppercase: (line) => line.toUpperCase(),
  lowercase: (line) => line.toLowerCase(),
  titlecase: (line) => line.replace(/[\p{L}\p{N}_]\S*/gu, capitalize),
  camelcase: camelCase,
  snakecase: (line) => separatedCase(line, '_'),
  kebabcase: (line) => separatedCase(line, '-'),
  slugify,
  reverse
};

/**
 * [start, end) of the word at or after `index`; at the end of a line, the word ending there.
 * Words are letters, marks, numbers, underscore and hyphen.
 */
export function wordBounds(line: string, index: number): [number, number] {
  const words = [...line.matchAll(/[\p{L}\p{M}\p{N}_-]+/gu)].map((m): [number, number] => [
    m.index!,
    m.index! + m[0].length
  ]);
  return (
    words.find(([, end]) => end > index) ??
    words.find(([, end]) => end === line.length) ?? [line.length, line.length]
  );
}
