export function fileResponse(a: { data: Uint8Array; mime: string; fileName: string }) {
  return new Response(Buffer.from(a.data), {
    headers: {
      "Content-Type": a.mime,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(a.fileName)}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
