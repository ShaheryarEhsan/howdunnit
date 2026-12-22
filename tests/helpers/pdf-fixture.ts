import { createHash } from 'node:crypto';

const PAD = Buffer.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00,
  0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function padPassword(password: string): Buffer {
  const raw = Buffer.from(password, 'latin1');
  return Buffer.concat([raw, PAD]).subarray(0, 32);
}

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const out = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let n = 0; n < data.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = data[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

function md5(data: Buffer): Buffer {
  return createHash('md5').update(data).digest();
}

/** A one-page PDF with a Helvetica text run. Offsets are computed so the xref is valid. */
export function pdfWithText(pages: string[]): Buffer {
  const objs: string[] = [];
  const kids: string[] = [];
  let next = 3;
  const pageObjs: { page: number; content: number; font: number }[] = [];
  for (let i = 0; i < pages.length; i++) {
    const page = next++;
    const content = next++;
    const font = next++;
    pageObjs.push({ page, content, font });
    kids.push(`${page} 0 R`);
  }
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`;
  pages.forEach((text, i) => {
    const { page, content, font } = pageObjs[i];
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
    objs[page] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${content} 0 R /Resources << /Font << /F1 ${font} 0 R >> >> >>`;
    objs[content] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    objs[font] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  });
  return assemble(objs, next - 1);
}

/** A page with no text operators: counted as having no text layer. */
export function pdfImageOnly(): Buffer {
  const objs: string[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>';
  objs[4] = '<< /Length 0 >>\nstream\n\nendstream';
  return assemble(objs, 4);
}

/** A PDF that requires a user password, so extraction without it fails closed. */
export function pdfEncrypted(): Buffer {
  const fileId = Buffer.from('howdunnitfixture', 'latin1');
  const user = 'user-secret';
  const owner = 'owner-secret';
  const P = -4;
  const o = rc4(md5(padPassword(owner)).subarray(0, 5), padPassword(user));
  const pBuf = Buffer.alloc(4);
  pBuf.writeInt32LE(P);
  const key = md5(Buffer.concat([padPassword(user), o, pBuf, fileId])).subarray(0, 5);
  const u = rc4(key, PAD);
  const hex = (b: Buffer): string => b.toString('hex');
  const objs: string[] = [];
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = '<< /Type /Pages /Kids [3 0 R] /Count 1 >>';
  objs[3] =
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>';
  const stream = 'BT /F1 12 Tf 72 720 Td (secret page) Tj ET';
  objs[4] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  objs[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objs[6] = `<< /Filter /Standard /V 1 /R 2 /O <${hex(o)}> /U <${hex(u)}> /P ${P} >>`;
  return assemble(objs, 6, `/Encrypt 6 0 R /ID [<${hex(fileId)}> <${hex(fileId)}>]`);
}

function assemble(objs: string[], last: number, trailerExtra = ''): Buffer {
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i <= last; i++) {
    offsets[i] = Buffer.byteLength(out, 'latin1');
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${last + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= last; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${last + 1} /Root 1 0 R ${trailerExtra} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
