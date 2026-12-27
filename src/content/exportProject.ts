import type { Project } from "../types";
import { hydrateProject, isValidProject } from "../state/projectValidation";

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").trim() || "stagedesk-show";
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveProjectFile(project: Project): Promise<{ canceled: boolean; label: string }> {
  // Use Electron native save dialog when available
  if (window.stageDesk?.saveProject) {
    const result = await window.stageDesk.saveProject(project);
    if (result.canceled) return { canceled: true, label: "" };
    return { canceled: false, label: result.filePath };
  }
  const filename = `${sanitizeFileName(project.name)}.stagedesk.json`;
  const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
  downloadBlob(blob, filename);
  return { canceled: false, label: filename };
}

export async function openProjectFile(): Promise<{ canceled: boolean; project?: Project; label?: string }> {
  if (window.stageDesk?.openProject) {
    const result = await window.stageDesk.openProject();
    if (result.canceled) return { canceled: true };
    return { canceled: false, project: hydrateProject(result.project), label: result.project.name };
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.stagedesk.json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) {
        resolve({ canceled: true });
        return;
      }
      try {
        const raw = await file.text();
        const parsed: unknown = JSON.parse(raw);
        if (!isValidProject(parsed)) {
          throw new Error("This file is not a valid StageDesk project.");
        }
        resolve({ canceled: false, project: hydrateProject(parsed), label: file.name });
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Could not open project file."));
      }
    };
    input.click();
  });
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function exportHtmlDeck(project: Project): string {
  const filename = `${sanitizeFileName(project.name)}.html`;
  const slidesJson = JSON.stringify(project.slides).replace(/</g, "\\u003c");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(project.name)} — StageDesk Deck</title>
<style>
  *{box-sizing:border-box}html,body{margin:0;height:100%;background:#0a0d12;color:#fff;font-family:Inter,system-ui,sans-serif;overflow:hidden}
  #stage{position:relative;width:100vw;height:100vh;display:grid;place-items:center;padding:6vh 8vw;transition:background .35s ease}
  #bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0}
  #content{position:relative;z-index:1;max-width:1280px;width:100%;white-space:pre-line;text-shadow:0 4px 28px #0009}
  h1{margin:0 0 2.5vh;font-size:clamp(32px,6vw,92px);line-height:1.1}
  p{margin:0;font-size:clamp(18px,2.8vw,46px);line-height:1.45}
  #hud{position:fixed;bottom:16px;right:20px;z-index:3;display:flex;gap:8px;align-items:center;background:#0008;padding:6px 12px;border-radius:999px;font:12px monospace}
  #hud button{background:#ffffff22;color:#fff;border:0;border-radius:4px;padding:4px 10px;cursor:pointer}
</style>
</head>
<body>
<main id="stage">
  <img id="bg" alt="" hidden>
  <section id="content"><h1></h1><p></p></section>
</main>
<div id="hud">
  <button id="prev">←</button><span id="count"></span><button id="next">→</button>
</div>
<script>
  const slides=${slidesJson};
  let idx=0;
  function render(){
    const s=slides[idx]; if(!s) return;
    const stage=document.getElementById('stage'), bg=document.getElementById('bg'), c=document.getElementById('content');
    stage.style.background=s.backgroundEnd?'linear-gradient('+(s.backgroundAngle||135)+'deg,'+s.background+','+s.backgroundEnd+')':s.background;
    if(s.mediaUrl && s.mediaType!=='video'){bg.src=s.mediaUrl;bg.hidden=false}else{bg.hidden=true}
    c.style.textAlign=s.textAlign||'center';
    c.style.color=s.textColor||'#ffffff';
    c.querySelector('h1').textContent=s.title||'';
    c.querySelector('p').textContent=s.body||'';
    document.getElementById('count').textContent=(idx+1)+' / '+slides.length;
  }
  function go(d){idx=Math.max(0,Math.min(slides.length-1,idx+d));render();}
  document.getElementById('prev').onclick=()=>go(-1);
  document.getElementById('next').onclick=()=>go(1);
  window.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown')go(1);if(e.key==='ArrowLeft'||e.key==='PageUp')go(-1);});
  render();
</script>
</body>
</html>`;
  downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), filename);
  return filename;
}

export function exportTextCueSheet(project: Project): string {
  const filename = `${sanitizeFileName(project.name)}-cues.txt`;
  const lines = [
    `${project.name}`,
    "=".repeat(Math.max(12, project.name.length)),
    "",
  ];
  project.slides.forEach((slide, i) => {
    lines.push(`${String(i + 1).padStart(2, "0")}. [${(slide.kind ?? "slide").toUpperCase()}] ${slide.title}${slide.section ? ` (${slide.section})` : ""}`);
    if (slide.body.trim()) {
      lines.push(slide.body.trim().split("\n").map((l) => `    ${l}`).join("\n"));
    }
    if (slide.notes?.trim()) {
      lines.push(`    NOTES: ${slide.notes.trim()}`);
    }
    lines.push("");
  });
  downloadBlob(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }), filename);
  return filename;
}

export function exportCsvRundown(project: Project): string {
  const filename = `${sanitizeFileName(project.name)}-rundown.csv`;
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = [
    ["#", "Type", "Group", "Section", "Title", "Body", "Notes", "Transition", "DurationMs"].join(","),
    ...project.slides.map((s, i) =>
      [
        i + 1,
        q(s.kind ?? "slide"),
        q(s.songGroup ?? ""),
        q(s.section ?? ""),
        q(s.title),
        q(s.body.replace(/\n/g, " / ")),
        q(s.notes ?? ""),
        q(s.transition ?? "fade"),
        s.transitionMs ?? 350,
      ].join(","),
    ),
  ];
  downloadBlob(new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" }), filename);
  return filename;
}

export function exportBlobDownload(blob: Blob, filename: string): void {
  downloadBlob(blob, filename);
}

