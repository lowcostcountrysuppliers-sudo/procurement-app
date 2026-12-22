"use client";

import { useRef, useState } from "react";

// Type your name or draw your signature. Fills the hidden inputs "kind", "typedName" and "signatureImage".
export function SignaturePad({ defaultName }: { defaultName: string }) {
  const [kind, setKind] = useState<"typed" | "drawn">("typed");
  const [name, setName] = useState(defaultName);
  const [image, setImage] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height] as const;
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = e.currentTarget.getContext("2d")!;
    drawing.current = true; e.currentTarget.setPointerCapture(e.pointerId);
    ctx.lineWidth = 3; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#1e3a8a";
    ctx.beginPath(); ctx.moveTo(...pos(e));
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    ctx.lineTo(...pos(e)); ctx.stroke();
  };
  const up = () => { drawing.current = false; if (canvas.current) setImage(canvas.current.toDataURL("image/png")); };
  const clear = () => { const c = canvas.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); setImage(""); };
  const tab = (k: "typed" | "drawn", label: string) => (
    <button type="button" onClick={() => setKind(k)} className={`rounded-lg px-3 py-1.5 text-sm ${kind === k ? "bg-white font-medium shadow-sm" : "text-slate-600"}`}>{label}</button>
  );
  return (
    <div className="space-y-2">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="signatureImage" value={kind === "drawn" ? image : ""} />
      <div className="inline-flex gap-1 rounded-xl bg-slate-100 p-1">{tab("typed", "Type my name")}{tab("drawn", "Draw my signature")}</div>
      {kind === "typed" ? (
        <div className="space-y-2">
          <input name="typedName" value={name} onChange={(e) => setName(e.target.value)} aria-label="Your full name" className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          <div className="flex h-20 items-center rounded-lg border border-dashed border-slate-300 bg-white px-4 text-3xl text-blue-900" style={{ fontFamily: "'Brush Script MT', 'Segoe Script', 'Snell Roundhand', cursive" }}>{name}</div>
        </div>
      ) : (
        <div className="space-y-1">
          <canvas ref={canvas} width={600} height={160} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up} aria-label="Draw your signature here" className="h-40 w-full touch-none rounded-lg border border-dashed border-slate-300 bg-white" />
          <button type="button" onClick={clear} className="text-xs text-slate-500 hover:underline">Clear</button>
        </div>
      )}
    </div>
  );
}
