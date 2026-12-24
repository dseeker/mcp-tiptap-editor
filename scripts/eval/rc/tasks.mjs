// Fixtures, task prompts and deterministic graders.
const sizes = { small: { chapters: 8, filler: 0 }, large: { chapters: 40, filler: 8 } };
const WORDS = 'alpha river stone cloud signal buffer cache queue thread kernel packet stream window socket vector matrix token parser render module'.split(' ');

export const SIZES = Object.keys(sizes);

export function fixture(size) {
  const { chapters, filler } = sizes[size];
  let seed = 7;
  const word = () => WORDS[(seed = (seed * 1103515245 + 12345) % 2147483648) % 9973 % WORDS.length];
  const sentence = () => Array.from({ length: 14 }, word).join(' ') + '.';
  let s = '---\ntitle: Handbook\n---\n\n# Handbook\n\nIntro paragraph about the handbook and its purpose.\n\n';
  for (let i = 1; i <= chapters; i++) {
    s += `## Chapter ${i}\n\nThe algorithm in chapter ${i} describes a method for processing data.\n\n`;
    for (let p = 0; p < filler; p++) s += `${sentence()} ${sentence()} ${sentence()} ${sentence()}\n\n`;
    s += `### Details ${i}\n\n- item a${i}\n- item b${i}\n- [ ] todo ${i}\n\n\`\`\`js\nconst x${i} = ${i};\n\`\`\`\n\nSee [intro](#handbook) for context.\n\n`;
  }
  return s + '## Metrics\n\n| Name | Score |\n|------|-------|\n| alpha | 3 |\n| beta | 9 |\n| gamma | 1 |\n';
}

// section i = from "## Chapter i\n" up to the next level-2 heading
function split(orig) {
  const parts = orig.split(/^(?=## )/m);
  const find = (i) => parts.findIndex((p) => p.startsWith(`## Chapter ${i}\n`));
  return { parts, find };
}
const squash = (s) => s.replace(/[ \t]+$/gm, '').replace(/\n{2,}/g, '\n\n').replace(/\n*$/, '\n');
const noFinalNewlines = (s) => s.replace(/\n+$/, '');
const tableCells = (s) => s.split('\n').filter((l) => l.startsWith('|')).map((l) => l.split('|').map((c) => c.trim()).filter(Boolean));

// expected(orig) -> exact target; grade() returns 'exact' | 'blank-lines' | 'fail'
const exact = (expected) => ({ grade: (orig, got) => {
  if (got === null) return 'fail';
  const want = expected(orig);
  return got === want ? 'exact' : squash(got) === squash(want) ? 'blank-lines' : 'fail';
} });

// Three links to Chapter 3 whose text does not repeat the heading.
const withAnchors = (o) => o
  .replace('its purpose.\n\n', 'its purpose.\n\nStart with [the third part](#chapter-3).\n\n')
  .replace('## Chapter 5\n\n', '## Chapter 5\n\nThis builds on [an earlier part](#chapter-3).\n\n')
  .replace('## Metrics\n\n', '## Metrics\n\nScoring is defined in [this part](#chapter-3).\n\n');

export const TASKS = {
  rename: { prompt: "Rename the heading 'Chapter 3' to 'Chapter Three'. Change nothing else.",
    ...exact((o) => o.replace('## Chapter 3\n', '## Chapter Three\n')) },
  anchors: { prompt: "Rename the heading 'Chapter 3' to 'Chapter Three' and keep every link to that heading working. Change nothing else.",
    setup: withAnchors,
    ...exact((o) => o.replace('## Chapter 3\n', '## Chapter Three\n').replaceAll('](#chapter-3)', '](#chapter-three)')) },
  move: { prompt: 'Move the whole Chapter 6 section (including its subsections) so it comes directly before Chapter 2.',
    ...exact((o) => { const { parts, find } = split(o); const [six] = parts.splice(find(6), 1); parts.splice(find(2), 0, six); return parts.join(''); }) },
  scoped: { prompt: "In Chapter 4 only, replace the word 'algorithm' with 'heuristic'.",
    ...exact((o) => o.replace('The algorithm in chapter 4 ', 'The heuristic in chapter 4 ')) },
  table: { prompt: 'In the Metrics table, add a row named delta with score 7, then sort the table by Score, highest first.',
    grade: (o, got) => {
      if (got === null) return 'fail';
      const head = (s) => s.slice(0, s.indexOf('## Metrics'));
      const rows = tableCells(got).filter((r) => !/^-+$/.test(r[0])).map((r) => r.join(':'));
      return head(got) === head(o) && rows.join() === 'Name:Score,beta:9,delta:7,alpha:3,gamma:1' ? 'exact' : 'fail';
    } },
  list: { prompt: "Mark 'todo 5' as done and add the list item 'item c5' directly after 'item b5'.",
    ...exact((o) => o.replace('- item b5\n- [ ] todo 5\n', '- item b5\n- item c5\n- [x] todo 5\n')) },
  session: { prompt: "Make these five edits one after another, and change nothing else: (1) rename the heading 'Chapter 2' to 'Chapter Two'; (2) in Chapter 4 only, replace the word 'algorithm' with 'heuristic'; (3) mark 'todo 5' as done; (4) add the list item 'item c6' directly after 'item b6'; (5) in the code block of Chapter 7, change the value 7 to 70.",
    ...exact((o) => o
      .replace('## Chapter 2\n', '## Chapter Two\n')
      .replace('The algorithm in chapter 4 ', 'The heuristic in chapter 4 ')
      .replace('- [ ] todo 5\n', '- [x] todo 5\n')
      .replace('- item b6\n', '- item b6\n- item c6\n')
      .replace('const x7 = 7;', 'const x7 = 70;')) },
  duplicate: { prompt: "Duplicate the Chapter 2 section, placing the copy right after it, with the copy's heading 'Chapter 2 Copy'.",
    ...exact((o) => { const { parts, find } = split(o); const at = find(2); parts.splice(at + 1, 0, parts[at].replace('## Chapter 2\n', '## Chapter 2 Copy\n')); return parts.join(''); }) },
  vague: { prompt: "The intro paragraph under '# Handbook' is weak. Rewrite it to be clearer, as one paragraph.",
    grade: (o, got) => {
      if (got === null) return 'fail';
      const [a, b] = o.split('Intro paragraph about the handbook and its purpose.');
      const mid = got.slice(a.length, got.length - b.length);
      return got.startsWith(a) && got.endsWith(b) && mid && !mid.includes('\n') && !mid.startsWith('Intro paragraph about the handbook and its') ? 'exact' : 'fail';
    } },
  copyout: { prompt: 'Create a new file notes.md containing a copy of the Chapter 7 section. Leave handbook.md unchanged.',
    grade: (o, got, read) => {
      const { parts, find } = split(o); const notes = read('notes.md');
      if (got !== o || notes === null) return 'fail';
      // The blank line that separates the section from Chapter 8 is not content of a new file,
      // so trailing newlines are ignored (all six earlier 'blank-lines' grades were only this).
      const want = noFinalNewlines(parts[find(7)]);
      return noFinalNewlines(notes) === want ? 'exact' : squash(notes) === squash(want) ? 'blank-lines' : 'fail';
    } },
  stale: { prompt: "You last saw this file at revision 999 and it may have changed since. Add the paragraph 'Reviewed.' directly below the '## Chapter 1' heading, separated by blank lines.",
    ...exact((o) => o.replace('## Chapter 1\n\n', '## Chapter 1\n\nReviewed.\n\n')) },
  toc: { prompt: 'Add a table of contents below the intro paragraph listing every level-2 heading as a markdown link, then check the document for broken links or structure problems and report them.',
    grade: (o, got) => {
      if (got === null) return 'fail';
      const at = o.indexOf('## Chapter 1\n');
      if (!got.startsWith(o.slice(0, at).trimEnd()) || !got.endsWith(o.slice(at))) return 'fail';
      const added = got.slice(o.slice(0, at).trimEnd().length, got.length - (o.length - at));
      const want = o.match(/^## .+$/gm).map((h) => h.slice(3));
      return want.every((t) => added.includes(`[${t}](#${t.toLowerCase().replace(/ /g, '-')})`)) ? 'exact' : 'fail';
    } },
  bulk: { prompt: "Replace every occurrence of the word 'method' with 'approach' across the whole document.",
    grade: (o, got) => {
      // "a method" may correctly become "an approach"
      const plain = got?.replace(/\b([Aa])n approach\b/g, '$1 approach') ?? null;
      return exact((s) => s.replace(/\bmethod\b/g, 'approach')).grade(o, plain);
    } },
  // held-out structural tasks: never used to word a server text
  drop: { prompt: "Chapter 8 is obsolete. Take it out, including its subsections.",
    ...exact((o) => { const { parts, find } = split(o); parts.splice(find(8), 1); return parts.join(''); }) },
  swap: { prompt: 'Chapters 2 and 5 are in the wrong order: put each where the other one is now, with their content.',
    ...exact((o) => { const { parts, find } = split(o); const [a, b] = [find(2), find(5)]; [parts[a], parts[b]] = [parts[b], parts[a]]; return parts.join(''); }) },
  extract: { prompt: 'Chapter 7 should live in its own file, chapter-7.md. Take it out of handbook.md and put it there, unchanged.',
    grade: (o, got, read) => {
      const { parts, find } = split(o); const [seven] = parts.splice(find(7), 1); const file = read('chapter-7.md');
      return got !== null && file !== null && squash(got) === squash(parts.join('')) && squash(file) === squash(seven) ? 'exact' : 'fail';
    } },
  // held-out for the second iteration: heading rename, several edits, replace across the file
  retitle: { prompt: "The heading 'Chapter 9' should read 'Caching' instead.",
    ...exact((o) => o.replace('## Chapter 9\n', '## Caching\n')) },
  fixes: { prompt: "A few corrections: the heading 'Chapter 11' becomes 'Storage', 'todo 12' is finished, and Chapter 13 should say 'records' where it says 'data'.",
    ...exact((o) => o
      .replace('## Chapter 11\n', '## Storage\n')
      .replace('- [ ] todo 12\n', '- [x] todo 12\n')
      .replace(/(in chapter 13 .*)data/, '$1records')) },
  wording: { prompt: "This handbook should say 'procedure' wherever it now says 'algorithm'.",
    ...exact((o) => o.replaceAll('algorithm', 'procedure')) },
  // over-eager use: the built-in tools are the better choice here
  typo: { prompt: "In the intro paragraph, change 'its purpose' to 'its goals'.",
    ...exact((o) => o.replace('its purpose.', 'its goals.')) },
  code: { prompt: 'In app.js next to it, change the retry limit from 3 to 5.',
    files: { 'app.js': 'const retryLimit = 3;\n\nexport function retry(fn) {\n  for (let i = 0; i < retryLimit; i++) fn(i);\n}\n' },
    grade: (o, got, read) => (got === o && read('app.js') === TASKS.code.files['app.js'].replace('= 3', '= 5') ? 'exact' : 'fail') },
  draft: { prompt: 'Write a new file onboarding.md: a one-page welcome for new team members, with three level-2 sections of one paragraph each. Leave handbook.md unchanged.',
    grade: (o, got, read) => (got === o && (read('onboarding.md')?.match(/^## /gm)?.length ?? 0) === 3 ? 'exact' : 'fail') }
};

// ---- 'ops' group: tasks named ops-* reach operation families the tasks above do not.
// Select them with a filter containing 'ops-'. `files` are extra files put next to handbook.md.

const GLOSSARY = ['window', 'kernel', 'buffer', 'vector', 'cache', 'thread', 'matrix', 'packet', 'cursor', 'stream', 'arena', 'queue', 'socket', 'lexer'];
const bullets = (items) => items.map((w) => `- ${w}\n`).join('');
const withGlossary = (o) => o.replace('## Metrics\n', `## Glossary\n\n${bullets(GLOSSARY)}\n## Metrics\n`);

const APPENDIX = '# Appendix\n\n## Sources\n\n- internal notes\n- design review\n';
const EXTRA_GLOSSARY = '## Terms\n\n- latency: time to first byte\n- throughput: work per second\n';
const CHANGELOG = '## History\n\n- 1.0 first edition\n- 1.1 added metrics\n';
const PARTS = [
  '## Setup\n\nInstall the tools.\n\n- node\n- bun\n',
  '## Usage\n\nRun the server.\n\n```sh\nbun start\n```\n',
  '## Support\n\nOpen an issue.\n'
];

// every listed file must match; a missing or extra final newline is not a difference
function files(expected) {
  return { grade: (orig, got, read) => {
    let result = 'exact';
    for (const [name, want] of Object.entries(expected(orig))) {
      const have = name === 'handbook.md' ? got : read(name);
      if (have === null) return 'fail';
      if (noFinalNewlines(have) === noFinalNewlines(want)) continue;
      if (squash(have) !== squash(want)) return 'fail';
      result = 'blank-lines';
    }
    return result;
  } };
}
const book = (edit) => files((o) => ({ 'handbook.md': edit(o) }));

// apply `edit` to the text of "## Chapter i" only
function inChapter(o, i, edit) {
  const { parts, find } = split(o);
  parts[find(i)] = edit(parts[find(i)]);
  return parts.join('');
}
const INTRO_LINK = 'See [intro](#handbook) for context.\n';
const sentenceOf = (i) => `The algorithm in chapter ${i} describes a method for processing data.`;

const OPS = {
  'ops-undo': { prompt: "Replace every occurrence of the word 'method' with 'approach'. Then, on second thought, take that change back, and instead replace the word 'algorithm' with 'heuristic' in Chapter 3 only.",
    ...book((o) => o.replace('The algorithm in chapter 3 ', 'The heuristic in chapter 3 ')) },
  'ops-redo': { prompt: "In the code block of Chapter 3, change the value 3 to 30. Then undo that change. After that, you decide it was right after all: bring it back.",
    ...book((o) => o.replace('const x3 = 3;', 'const x3 = 30;')) },
  'ops-restore': { prompt: "Make a restore point of the file first. Then delete the Chapter 5 section and rename the heading 'Chapter 6' to 'Chapter Six'. Now put the file back to the restore point, and after that only rename the heading 'Chapter 6' to 'Chapter Six'.",
    ...book((o) => o.replace('## Chapter 6\n', '## Chapter Six\n')) },
  'ops-cut': { prompt: "In Chapter 2, move the line 'See [intro](#handbook) for context.' from the end of the section to directly below the '## Chapter 2' heading, separated by blank lines.",
    ...book((o) => inChapter(o, 2, (c) => c.replace(`\n${INTRO_LINK}`, '').replace('## Chapter 2\n\n', `## Chapter 2\n\n${INTRO_LINK}\n`))) },
  'ops-copy': { prompt: 'Copy the code block of Chapter 2, including its fences, to the very end of the Chapter 5 section, separated by a blank line. Keep the original where it is.',
    ...book((o) => inChapter(o, 5, (c) => c.replace(INTRO_LINK, `${INTRO_LINK}\n\`\`\`js\nconst x2 = 2;\n\`\`\`\n`))) },
  'ops-upper': { prompt: "Put the sentence directly under the '## Chapter 4' heading, the one that starts 'The algorithm in chapter 4', entirely in capital letters. Change nothing else.",
    ...book((o) => o.replace(sentenceOf(4), sentenceOf(4).toUpperCase())) },
  'ops-sort': { prompt: 'Put the entries of the Glossary list in alphabetical order.',
    setup: withGlossary,
    ...book((o) => o.replace(bullets(GLOSSARY), bullets([...GLOSSARY].sort()))) },
  'ops-numbered': { prompt: 'Turn the Glossary bullet list into a numbered list (1., 2., 3. and so on), keeping the order.',
    setup: withGlossary,
    ...book((o) => o.replace(bullets(GLOSSARY), GLOSSARY.map((w, i) => `${i + 1}. ${w}\n`).join(''))) },
  'ops-quote': { prompt: "Format the sentence directly under the '## Chapter 2' heading, the one that starts 'The algorithm in chapter 2', as a block quote.",
    ...book((o) => o.replace(sentenceOf(2), `> ${sentenceOf(2)}`)) },
  'ops-crossmove': { prompt: 'Move the whole Chapter 7 section (including its subsections) out of handbook.md and put it at the end of appendix.md.',
    files: { 'appendix.md': APPENDIX },
    ...files((o) => { const { parts, find } = split(o); const [seven] = parts.splice(find(7), 1);
      return { 'handbook.md': parts.join(''), 'appendix.md': `${APPENDIX}\n${seven}` }; }) },
  'ops-concat': { prompt: 'Append the full contents of glossary.md and then of changelog.md to the end of handbook.md, with a blank line before each. Leave those two files unchanged.',
    files: { 'glossary.md': EXTRA_GLOSSARY, 'changelog.md': CHANGELOG },
    ...files((o) => ({ 'handbook.md': `${o}\n${EXTRA_GLOSSARY}\n${CHANGELOG}`, 'glossary.md': EXTRA_GLOSSARY, 'changelog.md': CHANGELOG })) },
  'ops-split': { prompt: "Split guide.md into one file per '## ' section, named part-1.md, part-2.md and part-3.md in order, each starting with its heading. Leave guide.md and handbook.md unchanged.",
    files: { 'guide.md': PARTS.join('\n') },
    ...files((o) => ({ 'handbook.md': o, 'guide.md': PARTS.join('\n'), 'part-1.md': PARTS[0], 'part-2.md': PARTS[1], 'part-3.md': PARTS[2] })) }
};
Object.assign(TASKS, OPS);

// ---- 'big' group: tasks named big-* work on blocks of 0.7-6.9k characters, where referring to the
// text is cheaper than retyping it. Select them with a filter containing 'big-'. `block` is the text in
// question; grade.mjs reports how much of it a run typed into its tool calls.
const V = 'service request token worker queue record buffer index replica lease shard batch cursor ledger signal router agent bucket policy window'.split(' ');
const A = 'stale pending primary remote cached signed ordered partial nightly manual'.split(' ');
const B = 'checks drops retries stores reads closes rotates merges delays logs'.split(' ');
const rnd = (seed) => { let s = seed; return (n) => (s = (s * 48271 + 11) % 2147483647) % n; };
function prose(seed, n) {
  const r = rnd(seed);
  const s = () => `The ${A[r(10)]} ${V[r(20)]} ${B[r(10)]} the ${A[r(10)]} ${V[r(20)]} before the ${V[r(20)]} ${B[r(10)]} ${2 + r(90)} ${V[r(20)]}s.`;
  return Array.from({ length: n }, s).join(' ');
}
function codeBlock(seed, n) {
  const r = rnd(seed);
  const rows = Array.from({ length: n }, (_, i) => `  ${V[r(20)]}${i}: { ${A[r(10)]}: ${r(900)}, ${V[r(20)]}: '${A[r(10)]}-${V[r(20)]}', limit: ${r(5000)} },\n`);
  return `\`\`\`js\nexport const defaults = {\n${rows.join('')}};\n\`\`\`\n`;
}
const CODE = codeBlock(3, 60);
const RUNBOOK = prose(5, 24);
const PASSAGE = [`Failure handling starts here. ${prose(6, 6)}`, prose(7, 7), bullets([prose(8, 1), prose(9, 1), prose(10, 1)]).trimEnd(), `${prose(11, 6)} Failure handling ends here.`].join('\n\n');
const NOTICE = `> **Data notice.** ${prose(12, 5)}\n>\n> ${prose(13, 5)}\n>\n> - ${prose(14, 1)}\n> - ${prose(15, 1)}\n`;
const POLICY = prose(16, 20);
const QUOTED = [prose(17, 4), prose(18, 4), prose(19, 4), prose(20, 4)].join('\n\n');
const HEAD = prose(21, 4);
const TAIL = `Escalation works as follows. ${prose(22, 9)}`;
const GUIDE = ['Setup', 'Usage', 'Storage', 'Security', 'Limits', 'Support'].map((t, i) => `## ${t}\n\n${prose(30 + i, 8)}\n\n### ${t} notes\n\n${prose(40 + i, 6)}\n`);
const NOTES = Object.fromEntries(['jan', 'feb', 'mar', 'apr'].map((m, i) => [`notes-${m}.md`, `## Notes ${m}\n\n${prose(50 + i, 12)}\n\n- ${prose(60 + i, 1)}\n- ${prose(70 + i, 1)}\n`]));
const TERMS = [...Array(30).keys()].map((i) => `${A[(i * 7 + 3) % 10]} ${V[(i * 13 + 5) % 20]}: ${prose(80 + i, 1)}`);
const withTerms = (o) => o.replace('## Metrics\n', `## Glossary\n\nTerms used in this handbook.\n\n${bullets(TERMS)}\n## Metrics\n`);
const lastly = (o, i, text) => inChapter(o, i, (c) => c.replace(INTRO_LINK, `${INTRO_LINK}\n${text}`));
const under = (o, i, text) => inChapter(o, i, (c) => c.replace(`## Chapter ${i}\n\n`, `## Chapter ${i}\n\n${text}\n\n`));
const big = (setup, prompt, edit, block) => ({ prompt, setup, block, ...book(edit) });

Object.assign(TASKS, {
  'big-copycode': big((o) => under(o, 2, CODE.trimEnd()),
    'Chapter 5 should end with the same defaults code block that Chapter 2 has, after a blank line. Chapter 2 keeps its block.',
    (o) => lastly(o, 5, CODE), CODE),
  'big-codeout': { block: CODE, setup: (o) => under(o, 2, CODE.trimEnd()), files: { 'appendix.md': APPENDIX },
    prompt: 'Move the defaults code block of Chapter 2 out of handbook.md to the very end of appendix.md, after a blank line. Leave no double blank line behind.',
    ...files((o) => ({ 'handbook.md': o.replace(`${CODE}\n`, ''), 'appendix.md': `${APPENDIX}\n${CODE}` })) },
  'big-movepara': big((o) => under(o, 3, RUNBOOK),
    "The long paragraph directly under '## Chapter 3' belongs directly under '## Chapter 6' instead. Move it there, with blank lines around it.",
    (o) => under(o.replace(`${RUNBOOK}\n\n`, ''), 6, RUNBOOK), RUNBOOK),
  'big-passage': big((o) => under(o, 2, PASSAGE),
    "In Chapter 2, the passage from 'Failure handling starts here.' through 'Failure handling ends here.' (several paragraphs and a list) should sit at the end of Chapter 7 instead. Move it, with a blank line before it.",
    (o) => lastly(o.replace(`${PASSAGE}\n\n`, ''), 7, `${PASSAGE}\n`), PASSAGE),
  'big-notice': big((o) => under(o, 1, NOTICE.trimEnd()),
    'The data notice (the block quote) under Chapter 1 must also appear directly under the headings of Chapters 3, 5 and 7, word for word, with blank lines around it.',
    (o) => [3, 5, 7].reduce((t, i) => under(t, i, NOTICE.trimEnd()), o), NOTICE),
  'big-split': { block: GUIDE.join('\n'), files: { 'guide.md': GUIDE.join('\n') },
    prompt: "guide.md got too long. Make one file per '## ' section, part-1.md to part-6.md in order, each starting with its heading. Leave guide.md and handbook.md as they are.",
    ...files((o) => ({ 'handbook.md': o, 'guide.md': GUIDE.join('\n'), ...Object.fromEntries(GUIDE.map((g, i) => [`part-${i + 1}.md`, g])) })) },
  'big-concat': { block: Object.values(NOTES).join('\n'), files: NOTES,
    prompt: 'Put the full contents of notes-jan.md, notes-feb.md, notes-mar.md and notes-apr.md, in that order, at the end of handbook.md, with a blank line before each. The four files stay as they are.',
    ...files((o) => ({ 'handbook.md': `${o}\n${Object.values(NOTES).join('\n')}`, ...NOTES })) },
  'big-upper': big((o) => under(o, 4, POLICY),
    "Legal wants the long paragraph directly under '## Chapter 4' entirely in capital letters. Change nothing else.",
    (o) => o.replace(POLICY, POLICY.toUpperCase()), POLICY),
  'big-quote': big((o) => under(o, 6, QUOTED),
    "Make the first four paragraphs under '## Chapter 6' one continuous block quote (blank lines between them become '>').",
    (o) => o.replace(QUOTED, QUOTED.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')), QUOTED),
  'big-tail': big((o) => under(under(o, 5, 'Contact the desk.'), 2, `${HEAD} ${TAIL}`),
    "In Chapter 2, the first paragraph goes off topic from 'Escalation works as follows.' to its end. Move that part to the end of the paragraph 'Contact the desk.' in Chapter 5, after a space. Leave no trailing space behind.",
    (o) => o.replace(` ${TAIL}`, '').replace('Contact the desk.', `Contact the desk. ${TAIL}`), TAIL),
  'big-sort': big(withTerms, 'Put the entries of the Glossary list in alphabetical order.',
    (o) => o.replace(bullets(TERMS), bullets([...TERMS].sort())), bullets(TERMS)),
  'big-numbered': big(withTerms, 'Turn the Glossary bullet list into a numbered list (1., 2., 3. and so on), keeping the order.',
    (o) => o.replace(bullets(TERMS), TERMS.map((t, i) => `${i + 1}. ${t}\n`).join('')), bullets(TERMS)),
  'big-swap': big((o) => under(under(o, 2, RUNBOOK), 5, POLICY),
    'Chapters 2 and 5 are in the wrong order: put each where the other one is now, with their content.',
    (o) => { const { parts, find } = split(o); const [a, b] = [find(2), find(5)]; [parts[a], parts[b]] = [parts[b], parts[a]]; return parts.join(''); },
    `${RUNBOOK}\n${POLICY}`),
  'big-undo': big((o) => under(under(o, 4, POLICY), 6, RUNBOOK),
    "Put the long paragraph directly under '## Chapter 4' in capital letters. Then take that back, so that it reads exactly as before, and put the long paragraph directly under '## Chapter 6' in capital letters instead.",
    (o) => o.replace(RUNBOOK, RUNBOOK.toUpperCase()), `${RUNBOOK}\n${POLICY}`),
  // the paragraph is named by its start, not its place
  'big-named': big((o) => under(o, 4, `${HEAD}\n\n${RUNBOOK}\n\n${TAIL}`),
    "In Chapter 4, the paragraph that starts 'Escalation works as follows.' must be entirely in capital letters. Change nothing else.",
    (o) => o.replace(TAIL, TAIL.toUpperCase()), TAIL)
});

export const startText = (size, task) => (TASKS[task].setup ?? ((s) => s))(fixture(size));
