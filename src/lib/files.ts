// inline: shown in the page (photos and PDFs only), otherwise downloaded.
export function fileResponse(a: { data: Uint8Array; mime: string; fileName: string }, inline = false) {
  return new Response(Buffer.from(a.data), {
    headers: {
      "Content-Type": a.mime,
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.fileName)}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
