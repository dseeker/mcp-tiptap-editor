import { tiptapClient } from '../../src/tiptap/client.js';
const src = [
  '# T',
  '- a',
  '  - nested',
  '```py',
  'def f():',
  '    return  1',
  '```',
  'two  spaces  here',
  'trail  '
].join('\n');
tiptapClient.createDocument('rt', src);
const out = tiptapClient.getContent('rt', 'text') as string;
console.log(out === src ? 'ROUNDTRIP OK' : 'ROUNDTRIP DIFF\n' + JSON.stringify(out));
