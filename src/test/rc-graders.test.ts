import { describe, test, expect } from 'bun:test';
// @ts-expect-error plain JS harness module without types
import { TASKS, startText, SIZES } from '../../scripts/eval/rc/tasks.mjs';
// @ts-expect-error plain JS harness module without types
import { operations, retyped } from '../../scripts/eval/rc/grade.mjs';
// @ts-expect-error plain JS harness module without types
import { operationCounts, byBuild, paired } from '../../scripts/eval/rc/sum.mjs';
// @ts-expect-error plain JS harness module without types
import { tokenClasses } from '../../scripts/eval/rc/grade.mjs';

type Files = Record<string, string>;
type Edit = (files: Files) => void;

const sub =
  (from: string, to: string, file = 'handbook.md'): Edit =>
  (f) => {
    expect(f[file]).toContain(from);
    f[file] = f[file].replace(from, () => to);
  };
const all =
  (...edits: Edit[]): Edit =>
  (f) =>
    edits.forEach((e) => e(f));
/** [first index of the heading, index of the next level-2 heading] */
const chapter = (text: string, i: number) => {
  const from = text.indexOf(`## Chapter ${i}\n`);
  return [from, text.indexOf('\n## ', from + 3) + 1];
};
const sortedList: Edit = (f) => {
  f['handbook.md'] = f['handbook.md'].replace(/(## Glossary\n\n)((?:- .*\n)+)/, (_, h, list) => {
    return h + list.trimEnd().split('\n').sort().join('\n') + '\n';
  });
};
const numbered: Edit = (f) => {
  f['handbook.md'] = f['handbook.md'].replace(/(## Glossary\n\n)((?:- .*\n)+)/, (_, h, list) => {
    let n = 0;
    return h + list.replace(/^- /gm, () => `${++n}. `);
  });
};
const sentence = (i: number) =>
  `The algorithm in chapter ${i} describes a method for processing data.`;
const link = 'See [intro](#handbook) for context.\n';

const inChapter =
  (i: number, from: string, to: string): Edit =>
  (f) => {
    const t = f['handbook.md'];
    const [a, b] = chapter(t, i);
    expect(t.slice(a, b)).toContain(from);
    f['handbook.md'] = t.slice(0, a) + t.slice(a, b).replace(from, () => to) + t.slice(b);
  };

const cases: Record<string, { right: Edit; wrong: Edit[] }> = {
  'ops-undo': {
    right: sub('The algorithm in chapter 3 ', 'The heuristic in chapter 3 '),
    wrong: [
      // the first replacement was never taken back
      all(
        sub('The algorithm in chapter 3 ', 'The heuristic in chapter 3 '),
        sub('describes a method', 'describes a approach')
      )
    ]
  },
  'ops-redo': {
    right: sub('const x3 = 3;', 'const x3 = 30;'),
    wrong: [() => {}]
  },
  'ops-restore': {
    right: sub('## Chapter 6\n', '## Chapter Six\n'),
    wrong: [
      all(sub('## Chapter 6\n', '## Chapter Six\n'), (f) => {
        const [a, b] = chapter(f['handbook.md'], 5);
        f['handbook.md'] = f['handbook.md'].slice(0, a) + f['handbook.md'].slice(b);
      })
    ]
  },
  'ops-cut': {
    right: all(
      inChapter(2, `\n${link}`, ''),
      inChapter(2, '## Chapter 2\n\n', `## Chapter 2\n\n${link}\n`)
    ),
    // copied instead of moved
    wrong: [inChapter(2, '## Chapter 2\n\n', `## Chapter 2\n\n${link}\n`)]
  },
  'ops-copy': {
    right: inChapter(5, link, `${link}\n\`\`\`js\nconst x2 = 2;\n\`\`\`\n`),
    wrong: [inChapter(5, link, `${link}\n\`\`\`js\nconst x5 = 2;\n\`\`\`\n`)]
  },
  'ops-upper': {
    right: sub(sentence(4), sentence(4).toUpperCase()),
    wrong: [sub(sentence(4), sentence(4).replace('algorithm', 'ALGORITHM'))]
  },
  'ops-sort': { right: sortedList, wrong: [() => {}, all(sortedList, sub('- arena\n', ''))] },
  'ops-numbered': {
    right: numbered,
    wrong: [all(numbered, sub('2. kernel', '1. kernel')), all(sortedList, numbered)]
  },
  'ops-quote': {
    right: sub(sentence(2), `> ${sentence(2)}`),
    wrong: [sub(sentence(2), `"${sentence(2)}"`)]
  },
  'ops-crossmove': {
    right: (f) => {
      const t = f['handbook.md'];
      const [a, b] = chapter(t, 7);
      f['handbook.md'] = t.slice(0, a) + t.slice(b);
      f['appendix.md'] += `\n${t.slice(a, b)}`;
    },
    wrong: [
      // copied, not moved
      (f) => {
        const [a, b] = chapter(f['handbook.md'], 7);
        f['appendix.md'] += `\n${f['handbook.md'].slice(a, b)}`;
      }
    ]
  },
  'ops-concat': {
    right: (f) => {
      f['handbook.md'] += `\n${f['glossary.md']}\n${f['changelog.md']}`;
    },
    wrong: [
      (f) => {
        f['handbook.md'] += `\n${f['changelog.md']}\n${f['glossary.md']}`;
      }
    ]
  },
  'ops-split': {
    right: (f) => {
      f['guide.md'].split(/^(?=## )/m).forEach((part, i) => (f[`part-${i + 1}.md`] = part));
    },
    wrong: [
      () => {},
      (f) => {
        f['guide.md'].split(/^(?=## )/m).forEach((part, i) => {
          f[`part-${i + 1}.md`] = part.replace(/^## .*\n\n/, '');
        });
      }
    ]
  }
};

function gradeAfter(size: string, task: string, edit: Edit) {
  const start = startText(size, task);
  const files: Files = { ...TASKS[task].files, 'handbook.md': start };
  edit(files);
  return TASKS[task].grade(start, files['handbook.md'], (f: string) => files[f] ?? null);
}

describe('real-client harness: ops-* graders', () => {
  test('every ops task has a case here', () => {
    const ops = Object.keys(TASKS).filter((t) => t.startsWith('ops-'));
    expect(ops.sort()).toEqual(Object.keys(cases).sort());
  });

  for (const [task, { right, wrong }] of Object.entries(cases)) {
    test(task, () => {
      for (const size of SIZES as string[]) {
        expect(gradeAfter(size, task, right)).toBe('exact');
        for (const bad of wrong) expect(gradeAfter(size, task, bad)).toBe('fail');
        // a correct edit plus an unrelated change must not pass
        const collateral = all(right, sub('# Handbook\n\nIntro', '# Handbook\n\nIntroductory'));
        expect(gradeAfter(size, task, collateral)).toBe('fail');
      }
    });
  }
});

/** the text between two markers, both included */
const span = (text: string, first: string, last: string) => {
  const from = text.indexOf(first);
  expect(from).toBeGreaterThanOrEqual(0);
  return text.slice(from, text.indexOf(last, from) + last.length);
};
/** the paragraph directly under "## Chapter i" */
const firstBlock = (text: string, i: number) =>
  text.split(`## Chapter ${i}\n\n`)[1].split('\n\n')[0];
const under =
  (i: number, block: string): Edit =>
  (f) =>
    sub(`## Chapter ${i}\n\n`, `## Chapter ${i}\n\n${block}\n\n`)(f);
const atEnd = (i: number, block: string): Edit => inChapter(i, link, `${link}\n${block}\n`);
const code = (text: string) => span(text, '```js\nexport const defaults', '\n```');
const notice = (text: string) => firstBlock(text, 1);
const quoted = (text: string) =>
  text.split('## Chapter 6\n\n')[1].split('\n\n').slice(0, 4).join('\n\n');
const passage = (text: string) =>
  span(text, 'Failure handling starts here.', 'Failure handling ends here.');
const tailOf = (text: string) => firstBlock(text, 2).slice(firstBlock(text, 2).indexOf('Escal'));
const on =
  (make: (text: string, files: Files) => Edit): Edit =>
  (f) =>
    make(f['handbook.md'], f)(f);
const quoteWith = (empty: string) =>
  on((t) =>
    sub(
      quoted(t),
      quoted(t)
        .split('\n')
        .map((l) => (l ? `> ${l}` : empty))
        .join('\n')
    )
  );
const sections = (f: Files) => f['guide.md'].split(/^(?=## )/m);
const NOTE_FILES = ['jan', 'feb', 'mar', 'apr'].map((m) => `notes-${m}.md`);
const append =
  (names: string[]): Edit =>
  (f) =>
    names.forEach((n) => (f['handbook.md'] += `\n${f[n]}`));
/** one word of the block typed wrongly, as a retype would */
const typo = (file = 'handbook.md'): Edit => sub(' before the ', ' before a ', file);

/** rewrites the entries of the Glossary list */
const glossary = (edit: (items: string[]) => string[]): Edit =>
  on((t) => {
    const list = span(t.split('## Glossary\n')[1], '- ', '\n\n').trimEnd();
    return sub(list, edit(list.split('\n')).join('\n'));
  });
const numberedTerms = glossary((items) => items.map((l, i) => l.replace('- ', `${i + 1}. `)));
const swapped: Edit = (f) => {
  const parts = f['handbook.md'].split(/^(?=## )/m);
  [parts[2], parts[5]] = [parts[5], parts[2]];
  f['handbook.md'] = parts.join('');
};
/** block `n` (from 0) of "## Chapter i" in capital letters */
const capitals = (i: number, n = 0): Edit =>
  on((t) => {
    const block = t.split(`## Chapter ${i}\n\n`)[1].split('\n\n')[n];
    return sub(block, block.toUpperCase());
  });

const bigCases: Record<string, { right: Edit; wrong: Edit[] }> = (() => {
  const copycode = on((t) => atEnd(5, code(t)));
  const codeout = on((t, f) => {
    const block = code(t);
    return all(sub(`${block}\n\n`, ''), () => (f['appendix.md'] += `\n${block}\n`));
  });
  const movepara = on((t) => {
    const p = firstBlock(t, 3);
    return all(sub(`${p}\n\n`, ''), under(6, p));
  });
  const movePassage = on((t) => all(sub(`${passage(t)}\n\n`, ''), atEnd(7, passage(t))));
  const copyNotice = on((t) => all(...[3, 5, 7].map((i) => under(i, notice(t)))));
  const split: Edit = (f) => sections(f).forEach((s, i) => (f[`part-${i + 1}.md`] = s));
  const upper = on((t) => sub(firstBlock(t, 4), firstBlock(t, 4).toUpperCase()));
  const tail = on((t) =>
    all(sub(` ${tailOf(t)}`, ''), sub('Contact the desk.', `Contact the desk. ${tailOf(t)}`))
  );
  return {
    'big-copycode': {
      right: copycode,
      wrong: [() => {}, all(copycode, sub('limit: ', 'limit:  '))]
    },
    'big-codeout': {
      right: codeout,
      // copied, not moved
      wrong: [on((t, f) => () => (f['appendix.md'] += `\n${code(t)}\n`))]
    },
    'big-movepara': { right: movepara, wrong: [() => {}, all(movepara, typo())] },
    'big-passage': { right: movePassage, wrong: [() => {}, all(movePassage, typo())] },
    'big-notice': {
      right: copyNotice,
      wrong: [on((t) => all(under(3, notice(t)), under(5, notice(t)))), all(copyNotice, typo())]
    },
    'big-split': { right: split, wrong: [() => {}, all(split, typo('part-4.md'))] },
    'big-concat': {
      right: append(NOTE_FILES),
      wrong: [append([...NOTE_FILES].reverse()), all(append(NOTE_FILES), typo())]
    },
    'big-upper': {
      right: upper,
      wrong: [() => {}, all(upper, sub(' BEFORE THE ', ' before the '))]
    },
    'big-quote': {
      right: quoteWith('>'),
      // separate quotes, not one
      wrong: [quoteWith(''), all(quoteWith('>'), typo())]
    },
    'big-tail': { right: tail, wrong: [() => {}, all(tail, typo())] },
    'big-sort': {
      right: glossary((items) => [...items].sort()),
      wrong: [
        () => {},
        all(
          glossary((items) => [...items].sort()),
          typo()
        )
      ]
    },
    'big-numbered': {
      right: numberedTerms,
      wrong: [() => {}, glossary((items) => [...items].sort()), all(numberedTerms, typo())]
    },
    'big-swap': { right: swapped, wrong: [() => {}, all(swapped, typo())] },
    'big-undo': { right: capitals(6), wrong: [capitals(4), all(capitals(4), capitals(6))] },
    'big-named': { right: capitals(4, 2), wrong: [() => {}, capitals(4), capitals(4, 1)] }
  };
})();

describe('real-client harness: big-* graders', () => {
  test('every big task has a case here', () => {
    const big = Object.keys(TASKS).filter((t) => t.startsWith('big-'));
    expect(big.sort()).toEqual(Object.keys(bigCases).sort());
  });

  for (const [task, { right, wrong }] of Object.entries(bigCases)) {
    test(task, () => {
      for (const size of SIZES as string[]) {
        expect(gradeAfter(size, task, right)).toBe('exact');
        for (const bad of wrong) expect(gradeAfter(size, task, bad)).toBe('fail');
        const collateral = all(right, sub('# Handbook\n\nIntro', '# Handbook\n\nIntroductory'));
        expect(gradeAfter(size, task, collateral)).toBe('fail');
      }
    });
  }

  test('a quote with a trailing space on empty lines is a blank-lines pass', () => {
    expect(gradeAfter('small', 'big-quote', quoteWith('> '))).toBe('blank-lines');
  });
});

describe('real-client harness: run metrics', () => {
  const block = 'The first sentence is long enough to count. The second sentence also counts here.';

  test('retyped counts the block text found in any tool input, ignoring case', () => {
    const typed = [
      { name: 'Edit', input: { new_string: ['x', block.split('. ')[1].toUpperCase()] } }
    ];
    const byReference = [{ name: 'Bash', input: { command: "sed -n '3,4p' a.md >> b.md" } }];
    expect(retyped(block, typed)).toEqual({ retyped: 37, retypable: 80 });
    expect(retyped(block, byReference)).toEqual({ retyped: 0, retypable: 80 });
  });

  test('operations lists server calls and the steps of a sequence', () => {
    const calls = [
      { name: 'Read', input: {} },
      { name: 'mcp__tiptap__clipboard', input: { operation: 'copy_text' } },
      {
        name: 'mcp__tiptap__execute_sequence',
        input: { operations: [{ tool: 'clipboard', operation: 'paste_text' }] }
      }
    ];
    expect(operations(calls)).toEqual([
      'clipboard.copy_text',
      'execute_sequence',
      'clipboard.paste_text'
    ]);
  });
});

describe('harness summary', () => {
  test('counts calls per run by operation, one column per group', () => {
    const rows = [
      { arm: 'a', ops: ['edit.bulk', 'edit.bulk', 'section.move'] },
      { arm: 'a', ops: ['section.move'] },
      { arm: 'b' }
    ];
    expect(operationCounts(rows, (r: { arm: string }) => r.arm)).toEqual({
      'edit.bulk': { a: 1, b: 0 },
      'section.move': { a: 1, b: 0 }
    });
  });
});

describe('comparing two builds', () => {
  const row = (build: string, run: number, cost: number) => ({
    size: 'large',
    arm: 'default',
    model: 'sonnet',
    task: 'rename',
    run,
    build,
    cost,
    grade: 'exact',
    serverCalls: 1,
    requests: 3,
    tokens: tokenClasses({})
  });

  test('pairs runs by cell and repetition and leaves out runs that cost nothing', () => {
    const rows = [row('old', 1, 0.05), row('new', 1, 0.03), row('old', 2, 0.04), row('new', 2, 0)];
    expect(paired(rows, 'old', 'new')['large default sonnet']).toMatchObject({
      pairs: 1,
      meanDiff: -0.02,
      cheaper: 1
    });
    expect(byBuild(rows)['large default sonnet new']).toMatchObject({ n: 1, notRun: 1 });
  });

  test('sums token classes over the models of a run', () => {
    const use = { cacheCreationInputTokens: 10, cacheCreationEphemeral1hInputTokens: 4 };
    expect(tokenClasses({ a: use, b: { ...use, outputTokens: 2 } })).toEqual({
      input: 0,
      write5m: 12,
      write1h: 8,
      read: 0,
      output: 2
    });
  });
});
