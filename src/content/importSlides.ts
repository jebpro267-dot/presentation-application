import JSZip from "jszip";
import type { ScripturePassage, Slide, SongMeta } from "../types";

const defaultBackground = "#1f3246";
const drawingNamespace = "http://schemas.openxmlformats.org/drawingml/2006/main";
const relNamespace = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

function makeSlide(partial: Partial<Slide> & { title: string; body: string }): Slide {
  return {
    id: crypto.randomUUID(),
    background: defaultBackground,
    backgroundEnd: "#0f1722",
    backgroundAngle: 135,
    textColor: "#f5f8fc",
    fontSize: 54,
    fontWeight: 600,
    textAlign: "center",
    textShadow: true,
    transition: "fade",
    transitionMs: 350,
    kind: "slide",
    ...partial,
  };
}

function guessMimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

function resolveZipTarget(basePath: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = basePath.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") parts.pop();
    else if (segment && segment !== ".") parts.push(segment);
  }
  return parts.join("/");
}

async function parseRels(archive: JSZip, slidePath: string): Promise<Map<string, { type: string; target: string }>> {
  const relsPath = slidePath.replace("ppt/slides/", "ppt/slides/_rels/") + ".rels";
  const entry = archive.file(relsPath);
  const map = new Map<string, { type: string; target: string }>();
  if (!entry) return map;
  try {
    const xml = await entry.async("string");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    for (const rel of Array.from(doc.getElementsByTagName("Relationship"))) {
      const id = rel.getAttribute("Id");
      const type = rel.getAttribute("Type") ?? "";
      const target = rel.getAttribute("Target");
      if (id && target) {
        map.set(id, { type, target: resolveZipTarget(slidePath, target) });
      }
    }
  } catch {
    // Ignore malformed rels
  }
  return map;
}

async function parseNotes(archive: JSZip, rels: Map<string, { type: string; target: string }>): Promise<string | undefined> {
  for (const rel of rels.values()) {
    if (rel.type.includes("notesSlide")) {
      const entry = archive.file(rel.target);
      if (!entry) continue;
      try {
        const xml = await entry.async("string");
        const doc = new DOMParser().parseFromString(xml, "application/xml");
        const text = Array.from(doc.getElementsByTagNameNS(drawingNamespace, "p"))
          .map((p) =>
            Array.from(p.getElementsByTagNameNS(drawingNamespace, "t"))
              .map((t) => t.textContent ?? "")
              .join("")
              .trim(),
          )
          .filter((line) => line && !/^\d+$/.test(line))
          .join("\n");
        if (text) return text;
      } catch {
        // Ignore
      }
    }
  }
  return undefined;
}

async function parseEmbeddedImage(
  archive: JSZip,
  doc: Document,
  rels: Map<string, { type: string; target: string }>,
): Promise<string | undefined> {
  const blips = Array.from(doc.getElementsByTagNameNS(drawingNamespace, "blip"));
  for (const blip of blips) {
    const embedId = blip.getAttributeNS(relNamespace, "embed") || blip.getAttribute("r:embed");
    if (!embedId) continue;
    const target = rels.get(embedId)?.target;
    if (!target) continue;
    const mime = guessMimeFromPath(target);
    if (!mime.startsWith("image/")) continue;
    const file = archive.file(target);
    if (!file) continue;
    try {
      const base64 = await file.async("base64");
      // Keep inline data URLs under ~4MB per slide for smooth web serialization
      if (base64.length < 5_400_000) {
        return `data:${mime};base64,${base64}`;
      }
    } catch {
      // Ignore
    }
  }
  return undefined;
}

async function importPowerPoint(file: File): Promise<Slide[]> {
  let archive: JSZip;
  try {
    archive = await JSZip.loadAsync(file);
  } catch {
    throw new Error("The selected PowerPoint file could not be opened.");
  }

  const slidePaths = Object.keys(archive.files)
    .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((left, right) => {
      const leftNumber = Number(left.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      const rightNumber = Number(right.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      return leftNumber - rightNumber;
    });

  if (slidePaths.length === 0) {
    throw new Error("This PowerPoint file does not contain any slides.");
  }

  const slides: Slide[] = [];
  for (const [index, path] of slidePaths.entries()) {
    const entry = archive.file(path);
    if (!entry) {
      throw new Error(`Could not read slide ${index + 1} from the PowerPoint file.`);
    }
    const xml = await entry.async("string");
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    if (doc.querySelector("parsererror")) {
      throw new Error(`Slide ${index + 1} in this PowerPoint file is malformed.`);
    }

    const paragraphs = Array.from(doc.getElementsByTagNameNS(drawingNamespace, "p"))
      .map((p) =>
        Array.from(p.getElementsByTagNameNS(drawingNamespace, "t"))
          .map((t) => t.textContent ?? "")
          .join(""),
      )
      .map((text) => text.trim())
      .filter(Boolean);

    // Extract optional background color
    let background = defaultBackground;
    let backgroundEnd: string | undefined = "#0f1722";
    const bgNode = doc.getElementsByTagName("p:bg")[0];
    if (bgNode) {
      const srgb = bgNode.getElementsByTagNameNS(drawingNamespace, "srgbClr")[0];
      const val = srgb?.getAttribute("val");
      if (val && /^[0-9a-f]{6}$/i.test(val)) {
        background = `#${val.toLowerCase()}`;
        backgroundEnd = undefined;
      }
    }

    const rels = await parseRels(archive, path);
    const notes = await parseNotes(archive, rels);
    const mediaUrl = await parseEmbeddedImage(archive, doc, rels);

    const [title = `Slide ${index + 1}`, ...body] = paragraphs;
    slides.push(
      makeSlide({
        title,
        body: body.join("\n"),
        background,
        backgroundEnd,
        mediaUrl,
        mediaType: mediaUrl ? "image" : undefined,
        mediaDim: mediaUrl ? 0.45 : undefined,
        notes,
        section: `Slide ${index + 1}`,
      }),
    );
  }
  return slides;
}

export function importChordPro(
  text: string,
  fallbackTitle = "Imported Song",
): { slides: Slide[]; meta: SongMeta } {
  const lines = text.split(/\r?\n/);
  let title = fallbackTitle;
  let author: string | undefined;
  let key: string | undefined;
  let bpm: number | undefined;
  let copyright: string | undefined;
  let ccli: string | undefined;

  const sections: Array<{ section: string; lines: string[] }> = [];
  let current: { section: string; lines: string[] } = { section: "Verse 1", lines: [] };

  const flush = () => {
    const cleaned = current.lines.filter((l) => l.trim().length > 0);
    if (cleaned.length > 0) sections.push({ section: current.section, lines: cleaned });
    current = { section: `Verse ${sections.length + 1}`, lines: [] };
  };

  for (const raw of lines) {
    const line = raw.trim();
    const directive = line.match(/^\{(\w+)\s*:\s*([^}]*)\}$/i);
    if (directive) {
      const k = directive[1].toLowerCase();
      const v = directive[2].trim();
      if (k === "title" || k === "t") title = v || title;
      else if (k === "artist" || k === "subtitle" || k === "st" || k === "author") author = v;
      else if (k === "key") key = v;
      else if (k === "tempo" || k === "bpm") bpm = Number(v) || undefined;
      else if (k === "copyright") copyright = v;
      else if (k === "ccli") ccli = v;
      else if (k === "c" || k === "comment") {
        flush();
        current.section = v || "Section";
      }
      continue;
    }
    const header = line.match(/^\[([A-Za-z][^\]#b0-9]{1,24}|Verse\s*\d*|Chorus\s*\d*|Bridge\s*\d*|Pre-?Chorus\s*\d*|Intro|Outro|Tag)\]\s*$/i);
    if (header) {
      flush();
      current.section = header[1].trim();
      continue;
    }
    if (line === "") {
      if (current.lines.length > 0) flush();
      continue;
    }
    // Strip inline chords like [G] [Am7]
    const lyric = raw.replace(/\[[^\]]*\]/g, "").replace(/\s{2,}/g, " ").trim();
    if (lyric) current.lines.push(lyric);
  }
  flush();

  const slides: Slide[] = sections.map((sec) =>
    makeSlide({
      kind: "song",
      songGroup: title,
      section: sec.section,
      title,
      body: sec.lines.join("\n"),
      background: "#1c2d42",
      backgroundEnd: "#0f1724",
      fontSize: 56,
    }),
  );

  const meta: SongMeta = {
    id: crypto.randomUUID(),
    groupName: title,
    author,
    copyright,
    ccli,
    key,
    bpm,
    arrangements: [
      { id: crypto.randomUUID(), name: "Default", order: slides.map((s) => s.id) },
    ],
  };

  return { slides, meta };
}

function importText(fileName: string, text: string): Slide[] {
  const sections = text.includes("\f")
    ? text.split(/\f/)
    : /\.md$/i.test(fileName) && /^#{1,6}\s+/m.test(text)
      ? text.split(/(?=^#{1,6}\s+)/m)
      : text.split(/\n\s*\n/);

  return sections
    .map((section) => section.trim())
    .filter(Boolean)
    .map((section) => {
      const lines = section.split(/\r?\n/);
      const firstLine = (lines.shift() ?? "").trim();
      const title = firstLine.replace(/^#{1,6}\s+/, "").trim();
      return makeSlide({ title: title || "Untitled slide", body: lines.join("\n").trim() });
    });
}

export async function importSlides(file: File): Promise<{ slides: Slide[]; songMeta?: SongMeta }> {
  if (/\.pptx$/i.test(file.name)) {
    return { slides: await importPowerPoint(file) };
  }
  const text = await file.text();
  if (/\.(cho|chopro|pro|crd|onsong)$/i.test(file.name) || /^\{(title|t):/im.test(text)) {
    const baseName = file.name.replace(/\.[^.]+$/, "");
    const result = importChordPro(text, baseName);
    if (result.slides.length === 0) {
      throw new Error("The selected song file contains no lyrics.");
    }
    return { slides: result.slides, songMeta: result.meta };
  }
  if (/\.(txt|md)$/i.test(file.name)) {
    const slides = importText(file.name, text);
    if (slides.length === 0) {
      throw new Error("The selected file does not contain any slide content.");
    }
    return { slides };
  }
  throw new Error("Choose a PowerPoint (.pptx), ChordPro (.cho/.pro), text (.txt), or Markdown (.md) file.");
}

export async function importBibleFile(file: File): Promise<ScripturePassage[]> {
  const text = await file.text();
  const translation = file.name.replace(/\.[^.]+$/, "").toUpperCase();

  // JSON format
  if (/\.json$/i.test(file.name) || text.trim().startsWith("{") || text.trim().startsWith("[")) {
    const parsed: unknown = JSON.parse(text);
    const map = new Map<string, ScripturePassage>();
    const addVerse = (book: string, chapter: number, verse: number, vText: string, trans = translation) => {
      const key = `${trans}|${book}|${chapter}`;
      let passage = map.get(key);
      if (!passage) {
        passage = { id: crypto.randomUUID(), translation: trans, book, chapter, verses: [] };
        map.set(key, passage);
      }
      passage.verses.push({ verse, text: vText.trim() });
    };

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          if (typeof obj.book === "string" && typeof obj.text === "string") {
            addVerse(obj.book, Number(obj.chapter) || 1, Number(obj.verse) || 1, obj.text, typeof obj.translation === "string" ? obj.translation : translation);
          } else if (typeof obj.name === "string" && Array.isArray(obj.chapters)) {
            obj.chapters.forEach((ch, ci) => {
              if (Array.isArray(ch)) {
                ch.forEach((vt, vi) => {
                  if (typeof vt === "string") addVerse(obj.name as string, ci + 1, vi + 1, vt);
                });
              }
            });
          }
        }
      }
    } else if (parsed && typeof parsed === "object") {
      const root = parsed as Record<string, unknown>;
      const books = Array.isArray(root.books) ? root.books : [];
      const trans = typeof root.translation === "string" ? root.translation : translation;
      for (const book of books) {
        if (book && typeof book === "object") {
          const b = book as Record<string, unknown>;
          const bName = String(b.name ?? b.book ?? "Book");
          if (Array.isArray(b.chapters)) {
            b.chapters.forEach((ch, ci) => {
              if (Array.isArray(ch)) {
                ch.forEach((vt, vi) => {
                  if (typeof vt === "string") addVerse(bName, ci + 1, vi + 1, vt, trans);
                });
              } else if (ch && typeof ch === "object") {
                const c = ch as Record<string, unknown>;
                const cNum = Number(c.chapter) || ci + 1;
                const verses = Array.isArray(c.verses) ? c.verses : [];
                for (const v of verses) {
                  if (v && typeof v === "object") {
                    const vo = v as Record<string, unknown>;
                    addVerse(bName, cNum, Number(vo.verse) || 1, String(vo.text ?? ""), trans);
                  }
                }
              }
            });
          }
        }
      }
    }
    const list = Array.from(map.values());
    if (list.length === 0) throw new Error("Unrecognized JSON Bible format. Expected array of {book, chapter, verse, text} or {books: [...]}.");
    return list;
  }

  // XML format (Zefania / simple <BIBLEBOOK>/<CHAPTER>/<VERS>)
  if (/\.xml$/i.test(file.name) || text.trim().startsWith("<")) {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.querySelector("parsererror")) throw new Error("Invalid XML Bible file.");
    const results: ScripturePassage[] = [];
    for (const bookEl of Array.from(doc.querySelectorAll("BIBLEBOOK, book"))) {
      const bookName = bookEl.getAttribute("bname") || bookEl.getAttribute("name") || "Book";
      for (const chEl of Array.from(bookEl.querySelectorAll("CHAPTER, chapter"))) {
        const chapter = Number(chEl.getAttribute("cnumber") || chEl.getAttribute("number") || 1);
        const verses = Array.from(chEl.querySelectorAll("VERS, verse"))
          .map((v) => ({
            verse: Number(v.getAttribute("vnumber") || v.getAttribute("number") || 1),
            text: (v.textContent ?? "").trim(),
          }))
          .filter((v) => v.text.length > 0);
        if (verses.length > 0) {
          results.push({ id: crypto.randomUUID(), translation, book: bookName, chapter, verses });
        }
      }
    }
    if (results.length === 0) throw new Error("No verses found in XML file.");
    return results;
  }

  // CSV format: Book,Chapter,Verse,Text
  if (/\.csv$/i.test(file.name)) {
    const map = new Map<string, ScripturePassage>();
    const rows = text.split(/\r?\n/).filter((r) => r.trim().length > 0);
    for (const row of rows) {
      const match = row.match(/^"?([^",]+)"?\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*"?(.+?)"?\s*$/);
      if (!match) continue;
      const [, book, ch, v, vText] = match;
      const key = `${book}|${ch}`;
      let passage = map.get(key);
      if (!passage) {
        passage = { id: crypto.randomUUID(), translation, book: book.trim(), chapter: Number(ch), verses: [] };
        map.set(key, passage);
      }
      passage.verses.push({ verse: Number(v), text: vText.replace(/""/g, '"') });
    }
    const list = Array.from(map.values());
    if (list.length === 0) throw new Error("Expected CSV rows formatted as Book,Chapter,Verse,Text.");
    return list;
  }

  throw new Error("Supported Bible formats: JSON, XML, or CSV.");
}
