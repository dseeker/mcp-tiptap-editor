import { describe, test, expect } from 'bun:test';
// @ts-expect-error plain JS harness module without types
import { TASKS, startText, SIZES } from '../../scripts/eval/rc/tasks.mjs';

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
