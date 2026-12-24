import "server-only";
import { Readable } from "node:stream";

export type Rows = { rows: string[][]; nums: number[] }; // nums: the row number in the file
const isText = (name: string) => /\.(csv|txt)$/i.test(name);

async function readCsv(buf: Uint8Array): Promise<Rows> {
  const Papa = (await import("papaparse")).default;
  let text = new TextDecoder().decode(buf).replace(/^\uFEFF/, "");
  // Older Excel versions save CSV files in the Windows alphabet.
  if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(buf);
  const rows = Papa.parse<string[]>(text, { skipEmptyLines: true }).data.map((r) => r.map((c) => String(c ?? "").trim()));
  return { rows, nums: rows.map((_, i) => i + 1) };
}

// An Excel file is a zip of XML files. The parts are read piece by piece, so large files need little memory.
async function openXlsx(buf: Uint8Array) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buf);
  async function* parts(path: string, end: string) {
    const file = zip.file(path);
    if (!file) return;
    const stream = new Readable({ highWaterMark: 1 << 20 }).wrap(file.nodeStream()); // jszip's own stream is of an older kind
    const dec = new TextDecoder();
    let rest = "", stop = end, prefix: RegExp | null | undefined;
    for await (const chunk of stream as AsyncIterable<Uint8Array>) {
      let text = dec.decode(chunk, { stream: true });
      if (prefix === undefined) { // some programs write <x:row> instead of <row>
        const p = text.match(/<(\w+):(?:worksheet|sst|workbook)\b/)?.[1];
        prefix = p ? new RegExp(`<(/?)${p}:`, "g") : null;
        if (p) stop = end.replace("</", `</${p}:`);
      }
      text = rest + text;
      const cut = text.lastIndexOf(stop);
      if (cut < 0) { rest = text; continue; }
      rest = text.slice(cut + stop.length);
      text = text.slice(0, cut);
      for (const piece of (prefix ? text.replace(prefix, "<$1") : text).split(end)) yield piece;
    }
    yield prefix ? rest.replace(prefix, "<$1") : rest;
  }
  const whole = async (path: string) => { const p = []; for await (const x of parts(path, "\u0000")) p.push(x); return p.join(""); };
  const wb = await whole("xl/workbook.xml"), rels = await whole("xl/_rels/workbook.xml.rels");
  const attr = (tag: string, name: string) => decode(tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? "");
  const target = new Map([...rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target")]));
  const sheets = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => {
    const to = target.get(attr(m[0], "\\w+:id")) ?? "";
    return { name: attr(m[0], "name"), path: to.startsWith("/") ? to.slice(1) : `xl/${to.replace(/^\.\//, "")}` };
  }).filter((s) => zip.file(s.path));
  if (!sheets.length && zip.file("xl/worksheets/sheet1.xml")) sheets.push({ name: "Sheet1", path: "xl/worksheets/sheet1.xml" });
  if (!sheets.length) throw new Error("No sheets");

  let shared: string[] | null = null;
  const loadShared = async () => {
    const out: string[] = [];
    for await (const si of parts("xl/sharedStrings.xml", "</si>")) {
      const at = si.search(/<si\b/);
      if (at < 0) continue;
      // Empty entries are written as <si/> and also count.
      const body = si.slice(at).replace(/<si\s*\/>/g, () => { out.push(""); return ""; });
      out.push(decode((body.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("")).trim());
    }
    return out;
  };

  return {
    sheets,
    async read(path: string, max = Infinity): Promise<Rows & { size: number | null }> {
      const strings = (shared ??= await loadShared());
      const rows: string[][] = [], nums: number[] = [], same = new Map<string, string>();
      let size: number | null = null, n = 0;
      for await (const piece of parts(path, "</row>")) {
        if (!n) size = Number(piece.match(/<dimension\b[^>]*ref="[A-Z]+\d+:[A-Z]+(\d+)"/)?.[1]) || null;
        const at = piece.lastIndexOf("<row");
        if (at < 0) continue;
        n = Number(piece.slice(at, at + 200).match(/^<row\b[^>]*?\sr="(\d+)"/)?.[1]) || n + 1;
        const out: string[] = [];
        let any = false;
        for (const m of piece.slice(at).matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
          const ref = m[1].match(/\br="([A-Z]+)/)?.[1];
          let col = out.length;
          if (ref) { col = 0; for (let i = 0; i < ref.length; i++) col = col * 26 + ref.charCodeAt(i) - 64; col--; }
          const type = m[1].match(/\bt="([^"]+)"/)?.[1], body = m[2] ?? "";
          let text: string;
          if (type === "inlineStr") text = decode([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join("")).trim();
          else {
            const v = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/)?.[1] ?? "";
            text = type === "s" ? strings[Number(v)] ?? "" : decode(v).trim();
          }
          if (text) any = true;
          const known = same.get(text); // equal texts are kept once
          if (known === undefined) { if (same.size < 500_000) same.set(text, text); } else text = known;
          out[col] = text;
        }
        if (!any) continue;
        rows.push(Array.from(out, (x) => x ?? ""));
        nums.push(n);
        if (rows.length >= max) break;
      }
      return { rows, nums, size };
    },
  };
}

// All sheets of a file with their first rows, and a function that reads one sheet completely.
export async function openSheets(name: string, buf: Uint8Array) {
  if (isText(name)) {
    const all = await readCsv(buf);
    return { sheets: [{ name: "", size: all.rows.length, first: all.rows.slice(0, 40) }], read: async () => all };
  }
  const x = await openXlsx(buf);
  const sheets: { name: string; size: number | null; first: string[][] }[] = [];
  for (const s of x.sheets) { const r = await x.read(s.path, 40); sheets.push({ name: s.name, size: r.rows.length < 40 ? r.rows.length : r.size, first: r.rows }); }
  return { sheets, read: (i: number, max?: number): Promise<Rows> => x.read(x.sheets[i].path, max) };
}

// Rows of the first sheet of an Excel (.xlsx) or CSV file, as arrays of cell text.
export async function readSheet(file: File): Promise<string[][]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (isText(file.name)) return (await readCsv(buf)).rows;
  const x = await openXlsx(buf);
  return (await x.read(x.sheets[0].path)).rows;
}

const decode = (s: string) => (s.includes("&") ? s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&") : s);

// Excel serial date (e.g. 46387) or text date → Date
export function sheetDate(v: string): Date | null {
  if (!v) return null;
  if (/^\d{4,5}(\.\d+)?$/.test(v)) return new Date(Date.UTC(1899, 11, 30) + Number(v) * 86_400_000);
  const m = v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  const d = m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
