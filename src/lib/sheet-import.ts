import "server-only";

// Rows of the first sheet of an Excel (.xlsx) or CSV file, as arrays of cell text.
export async function readSheet(file: File): Promise<string[][]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (/\.csv$/i.test(file.name) || /\.txt$/i.test(file.name)) {
    const Papa = (await import("papaparse")).default;
    const text = new TextDecoder().decode(buf).replace(/^\uFEFF/, "");
    return Papa.parse<string[]>(text, { skipEmptyLines: true }).data.map((r) => r.map((c) => String(c ?? "").trim()));
  }
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buf);
  const shared: string[] = [];
  const ss = await zip.file("xl/sharedStrings.xml")?.async("string");
  if (ss) for (const si of ss.match(/<si>[\s\S]*?<\/si>/g) ?? []) shared.push(decode((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => t.replace(/<[^>]+>/g, "")).join("")));
  const wb = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const rels = (await zip.file("xl/_rels/workbook.xml.rels")?.async("string")) ?? "";
  const firstRid = wb.match(/<sheet\b[^>]*r:id="([^"]+)"/)?.[1];
  const target = firstRid ? rels.match(new RegExp(`Id="${firstRid}"[^>]*Target="([^"]+)"`))?.[1] ?? rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${firstRid}"`))?.[1] : null;
  const path = target ? (target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`) : "xl/worksheets/sheet1.xml";
  const sheet = (await zip.file(path)?.async("string")) ?? "";
  const rows: string[][] = [];
  for (const row of sheet.match(/<row\b[\s\S]*?<\/row>/g) ?? []) {
    const out: string[] = [];
    for (const cell of row.match(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
      const ref = cell.match(/r="([A-Z]+)\d+"/)?.[1] ?? "";
      const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : out.length;
      const type = cell.match(/\bt="([^"]+)"/)?.[1];
      const v = cell.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "";
      let text = type === "s" ? shared[Number(v)] ?? "" : type === "inlineStr" ? decode((cell.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? "")) : decode(v);
      // Excel stores dates as serial numbers when the cell has a date style; we accept them in "valid until".
      text = text.trim();
      out[col] = text;
    }
    rows.push(Array.from(out, (x) => x ?? ""));
  }
  return rows.filter((r) => r.some((c) => c));
}

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// Excel serial date (e.g. 46387) or text date → Date
export function sheetDate(v: string): Date | null {
  if (!v) return null;
  if (/^\d{4,5}(\.\d+)?$/.test(v)) return new Date(Date.UTC(1899, 11, 30) + Number(v) * 86_400_000);
  const m = v.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  const d = m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])) : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
