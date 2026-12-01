import { constants, inflateSync } from 'node:zlib';

type Operand = string | number | Operand[];
const WIN = new TextDecoder('windows-1252'); // WinAnsi: \200 is €
const ESC: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
// Anything but a literal string: spaces, a comment, a hex string, << >>, [ ], a name, a number or an operator.
const TOKEN = /\s+|%[^\r\n]*|<([0-9a-fA-F\s]*)>|<<|>>|[[\]{}]|\/[^\s()<>[\]{}/%]*|[^\s()<>[\]{}/%]+|[\s\S]/y;
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
export const PDF_MAX_BYTES = 10 << 20; // a bigger PDF is not read (unreadable)
const STREAM_MAX = 1 << 20, WORK_MAX = 2 << 20; // inflated bytes: per stream (more is skipped), in all (then stop)

// The text a person reads in a PDF: what each content stream shows (Tj, ', ", TJ), a new line where the text moves to one.
// Never throws, and every cost is bounded (a hostile PDF runs in the server's only thread). Garbled text reads as ''.
// ponytail: naive extractor, CID/Type0 fonts (Identity-H, subset glyph ids) come out unreadable and the order is the
// stream's; upgrade: pdf.js if allowed.
export function pdfText(pdf: Buffer, max = 3000): string {
  try {
    if (pdf.length > PDF_MAX_BYTES) return '';
    const s = pdf.toString('latin1'), re = />>\s*stream\r?\n/g; // one character per byte; a stream follows its dictionary
    let out = '', end = 0, work = 0;
    for (let m; (m = re.exec(s));) {
      const from = m.index + m[0].length, to = s.indexOf('endstream', from);
      if (to < 0) break; // nothing ends after this: no more streams
      const w = s.slice(Math.max(end, m.index - 1024), m.index), head = w.slice(Math.max(0, w.lastIndexOf('obj')));
      end = re.lastIndex = to + 9; // streams never overlap: every byte is scanned once
      if (/\/Subtype\s*\/Image|\/Length1/.test(head)) continue; // a picture, an embedded font: no text
      if (!head.includes('/FlateDecode') && head.includes('/Filter')) continue; // DCT, LZW…: no text a reader gets
      try {
        const data = head.includes('/FlateDecode')
          ? inflateSync(pdf.subarray(from, to), { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: STREAM_MAX })
          : pdf.subarray(from, to);
        if ((work += data.length) > WORK_MAX) break;
        out += '\n' + shown(data.toString('latin1'));
      } catch { continue; } // a broken stream, or one that inflates past STREAM_MAX
      if (out.length > max) break;
    }
    const text = out.split('\n').map((l) => l.replace(/[\s\p{Cc}]+/gu, ' ').trim()).filter(Boolean).join('\n').slice(0, max);
    // Glyph ids read as letters (« 7 D U L I V ») have no words: fewer than 30 % of the tokens with letters hold 3 in a row.
    const lettered = text.split(/\s+/).filter((t) => /\p{L}/u.test(t));
    return lettered.filter((t) => /\p{L}{3}/u.test(t)).length >= 0.3 * lettered.length ? text : '';
  } catch { return ''; }
}

function shown(c: string): string {
  let out = '', ops: Operand[] = [], arr: Operand[] | undefined;
  const put = (v: Operand) => (arr ?? ops).push(v);
  for (let i = 0; i < c.length;) {
    if (c[i] === '(') { // a literal string: balanced parentheses, escapes, octal codes
      let b = '', depth = 1;
      for (i++; i < c.length; i++) {
        const ch = c[i];
        if (ch === '\\') {
          const oct = /^[0-7]{1,3}/.exec(c.slice(i + 1, i + 4))?.[0];
          if (oct) { b += String.fromCharCode(parseInt(oct, 8) & 255); i += oct.length; }
          else if (c[i + 1] === '\r' || c[i + 1] === '\n') i += c[i + 1] === '\r' && c[i + 2] === '\n' ? 2 : 1; // continued line
          else { i++; b += ESC[c[i]] ?? c[i] ?? ''; }
        } else if (ch === '(') { depth++; b += ch; }
        else if (ch === ')' && --depth === 0) { i++; break; }
        else b += ch;
      }
      put(WIN.decode(Buffer.from(b, 'latin1')));
      continue;
    }
    TOKEN.lastIndex = i;
    const [t, hex] = TOKEN.exec(c)!;
    i = TOKEN.lastIndex;
    if (hex !== undefined) { const h = hex.replace(/\s/g, ''); put(WIN.decode(Buffer.from(h.length % 2 ? h + '0' : h, 'hex'))); }
    else if (t === '[') arr = [];
    else if (t === ']') { if (arr) ops.push(arr); arr = undefined; }
    else if (NUMBER.test(t)) put(Number(t));
    else if (!/^[\s%/<>[\]{}()]/.test(t)) { // an operator (spaces, comments, names and dict bounds are skipped)
      const last = ops.at(-1);
      if (t === 'Tj' && typeof last === 'string') out += last;
      else if ((t === '\'' || t === '"') && typeof last === 'string') out += '\n' + last;
      else if (t === 'TJ' && Array.isArray(last)) out += last.map((x) => typeof x === 'string' ? x : typeof x === 'number' && x < -200 ? ' ' : '').join('');
      else if (t === 'Td' || t === 'TD') out += last === 0 ? ' ' : '\n'; // moved down: a new line
      else if (t === 'T*' || t === 'BT') out += '\n';
      else if (t === 'Tm') out += ' ';
      ops = [];
    }
  }
  return out;
}
