import { useMemo, useRef, useState } from "react";
import { importBibleFile, importSlides } from "../content/importSlides";
import type {
  MediaAssetMeta,
  Project,
  ScripturePassage,
  Slide,
  SlideTheme,
  SlideTransition,
  SongMeta,
} from "../types";
import { SlideRenderer } from "./SlideRenderer";

type LibraryTab = "slides" | "songs" | "scripture" | "themes";

type PresentationWorkspaceProps = {
  project: Project;
  mediaAssets: MediaAssetMeta[];
  getMediaUrl: (id: string) => Promise<string | null>;
  onUpdateProject: (updater: (p: Project) => Project, coalesceMs?: number) => void;
  onNotify: (msg: string) => void;
};

function songGroupName(slide: Slide) {
  return slide.songGroup?.trim() || slide.title.trim() || "Untitled song";
}

const FONT_OPTIONS = [
  { label: "Inter / System", value: "Inter, ui-sans-serif, system-ui, sans-serif" },
  { label: "Georgia Serif", value: "Georgia, 'Times New Roman', serif" },
  { label: "Arial / Helvetica", value: "Arial, Helvetica, sans-serif" },
  { label: "Trebuchet", value: "'Trebuchet MS', sans-serif" },
  { label: "Courier Mono", value: "ui-monospace, Menlo, monospace" },
];

export function PresentationWorkspace({
  project,
  mediaAssets,
  getMediaUrl,
  onUpdateProject,
  onNotify,
}: PresentationWorkspaceProps) {
  const [tab, setTab] = useState<LibraryTab>("slides");
  const [search, setSearch] = useState("");
  const [selectedSlideId, setSelectedSlideId] = useState(
    project.liveSlideId ?? project.slides[0]?.id ?? "",
  );
  const [selectedSongGroup, setSelectedSongGroup] = useState("");
  const [selectedPassageId, setSelectedPassageId] = useState(
    project.scriptures?.[0]?.id ?? "",
  );
  const [verseFrom, setVerseFrom] = useState(1);
  const [verseTo, setVerseTo] = useState(2);
  const [scriptureSearch, setScriptureSearch] = useState("");
  const [dragSlideId, setDragSlideId] = useState<string | null>(null);
  const [dragOverSlideId, setDragOverSlideId] = useState<string | null>(null);
  const [newThemeName, setNewThemeName] = useState("");
  const [editingThemeId, setEditingThemeId] = useState("");
  const importRef = useRef<HTMLInputElement>(null);
  const bibleRef = useRef<HTMLInputElement>(null);
  const bgMediaRef = useRef<HTMLInputElement>(null);

  const selectedSlide = useMemo(
    () => project.slides.find((s) => s.id === selectedSlideId) ?? project.slides[0] ?? null,
    [project.slides, selectedSlideId],
  );
  const liveSlide = useMemo(
    () => project.slides.find((s) => s.id === project.liveSlideId) ?? null,
    [project.slides, project.liveSlideId],
  );
  const currentScene = useMemo(
    () => project.scenes.find((s) => s.id === project.currentSceneId) ?? project.scenes[0],
    [project.scenes, project.currentSceneId],
  );
  const songGroups = useMemo(
    () => [...new Set(project.slides.filter((s) => s.kind === "song").map(songGroupName))],
    [project.slides],
  );
  const filteredSlides = useMemo(() => {
    const q = search.trim().toLowerCase();
    return project.slides.filter((s) => {
      if (tab === "songs" && s.kind !== "song") return false;
      if (tab === "songs" && selectedSongGroup && songGroupName(s) !== selectedSongGroup) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.body.toLowerCase().includes(q) ||
        (s.section ?? "").toLowerCase().includes(q) ||
        (s.songGroup ?? "").toLowerCase().includes(q)
      );
    });
  }, [project.slides, search, tab, selectedSongGroup]);

  const scriptures = project.scriptures ?? [];
  const filteredScriptures = useMemo(() => {
    const q = scriptureSearch.trim().toLowerCase();
    if (!q) return scriptures;
    return scriptures.filter(
      (p) =>
        `${p.book} ${p.chapter}`.toLowerCase().includes(q) ||
        p.translation.toLowerCase().includes(q) ||
        p.verses.some((v) => v.text.toLowerCase().includes(q)),
    );
  }, [scriptures, scriptureSearch]);

  const activePassage = useMemo(
    () => scriptures.find((p) => p.id === selectedPassageId) ?? filteredScriptures[0] ?? null,
    [scriptures, selectedPassageId, filteredScriptures],
  );

  const activeSongMeta: SongMeta | undefined = useMemo(() => {
    const group = selectedSongGroup || (selectedSlide?.kind === "song" ? songGroupName(selectedSlide) : "");
    if (!group) return undefined;
    return (project.songMeta ?? []).find((m) => m.groupName === group);
  }, [project.songMeta, selectedSlide, selectedSongGroup]);

  const updateSlide = (id: string, changes: Partial<Slide>) => {
    onUpdateProject(
      (curr) => ({
        ...curr,
        slides: curr.slides.map((s) => (s.id === id ? { ...s, ...changes } : s)),
      }),
      400,
    );
  };

  const addSlide = (kind: Slide["kind"] = "slide") => {
    const newSlide: Slide = {
      id: crypto.randomUUID(),
      kind,
      title: kind === "scripture" ? "Scripture Reference" : kind === "song" ? "New Song" : "New Slide",
      section: kind === "scripture" ? "Reading" : kind === "song" ? "Verse 1" : "Slide",
      songGroup: kind === "song" ? "New Song" : undefined,
      body: kind === "scripture" ? "Paste passage text here." : "Enter your slide content here.",
      background: "#1c2d42",
      backgroundEnd: "#0f1724",
      backgroundAngle: 135,
      textColor: "#f5f8fc",
      fontSize: 54,
      fontWeight: 600,
      textAlign: "center",
      textShadow: true,
      transition: "fade",
      transitionMs: 350,
    };
    onUpdateProject((curr) => ({
      ...curr,
      slides: [...curr.slides, newSlide],
    }));
    setSelectedSlideId(newSlide.id);
    if (kind === "song") setTab("songs");
    else setTab("slides");
  };

  const addSongTemplate = () => {
    const group = `Song ${songGroups.length + 1}`;
    const base = {
      kind: "song" as const,
      songGroup: group,
      title: group,
      background: "#1c2d42",
      backgroundEnd: "#0f1724",
      backgroundAngle: 145,
      textColor: "#f5f8fc",
      fontSize: 56,
      fontWeight: 600 as const,
      textAlign: "center" as const,
      textShadow: true,
      transition: "fade" as const,
      transitionMs: 350,
    };
    const v1: Slide = { ...base, id: crypto.randomUUID(), section: "Verse 1", body: "Line 1 of verse 1\nLine 2 of verse 1" };
    const ch: Slide = { ...base, id: crypto.randomUUID(), section: "Chorus", body: "Line 1 of chorus\nLine 2 of chorus" };
    const br: Slide = { ...base, id: crypto.randomUUID(), section: "Bridge", body: "Line 1 of bridge\nLine 2 of bridge" };
    const meta: SongMeta = {
      id: crypto.randomUUID(),
      groupName: group,
      key: "C",
      bpm: 76,
      arrangements: [
        { id: crypto.randomUUID(), name: "V1 - C - B - C", order: [v1.id, ch.id, br.id, ch.id] },
      ],
    };
    onUpdateProject((curr) => ({
      ...curr,
      slides: [...curr.slides, v1, ch, br],
      songMeta: [...(curr.songMeta ?? []), meta],
    }));
    setSelectedSongGroup(group);
    setSelectedSlideId(v1.id);
    setTab("songs");
    onNotify(`Created song "${group}" with Verse, Chorus, and Bridge.`);
  };

  const duplicateSlide = (slide: Slide) => {
    const copy: Slide = {
      ...slide,
      id: crypto.randomUUID(),
      section: slide.section ? `${slide.section} copy` : undefined,
    };
    onUpdateProject((curr) => {
      const idx = curr.slides.findIndex((s) => s.id === slide.id);
      const next = [...curr.slides];
      next.splice(idx + 1, 0, copy);
      return { ...curr, slides: next };
    });
    setSelectedSlideId(copy.id);
  };

  const deleteSlide = (id: string) => {
    const target = project.slides.find((s) => s.id === id);
    if (!target) return;
    onUpdateProject((curr) => {
      const remaining = curr.slides.filter((s) => s.id !== id);
      return {
        ...curr,
        slides: remaining,
        liveSlideId: curr.liveSlideId === id ? remaining[0]?.id ?? null : curr.liveSlideId,
      };
    });
    if (selectedSlideId === id) {
      const other = project.slides.find((s) => s.id !== id);
      setSelectedSlideId(other?.id ?? "");
    }
    onNotify(`Deleted "${target.title}".`);
  };

  const reorderSlides = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    onUpdateProject((curr) => {
      const list = [...curr.slides];
      const from = list.findIndex((s) => s.id === sourceId);
      const to = list.findIndex((s) => s.id === targetId);
      if (from < 0 || to < 0) return curr;
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      return { ...curr, slides: list };
    });
  };

  const moveSlide = (id: string, delta: -1 | 1) => {
    const idx = project.slides.findIndex((s) => s.id === id);
    const dest = idx + delta;
    if (idx < 0 || dest < 0 || dest >= project.slides.length) return;
    reorderSlides(id, project.slides[dest].id);
  };

  const handleImportDeck = async (file?: File) => {
    if (!file) return;
    try {
      const result = await importSlides(file);
      onUpdateProject((curr) => ({
        ...curr,
        slides: [...curr.slides, ...result.slides],
        songMeta: result.songMeta ? [...(curr.songMeta ?? []), result.songMeta] : curr.songMeta,
      }));
      setSelectedSlideId(result.slides[0].id);
      setTab(result.songMeta ? "songs" : "slides");
      onNotify(`Imported ${result.slides.length} cue${result.slides.length === 1 ? "" : "s"} from ${file.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not import file.");
    } finally {
      if (importRef.current) importRef.current.value = "";
    }
  };

  const handleImportBible = async (file?: File) => {
    if (!file) return;
    try {
      const passages = await importBibleFile(file);
      onUpdateProject((curr) => ({
        ...curr,
        scriptures: [...passages, ...(curr.scriptures ?? [])],
      }));
      setSelectedPassageId(passages[0].id);
      onNotify(`Imported ${passages.length} chapter${passages.length === 1 ? "" : "s"} from ${file.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not import Bible file.");
    } finally {
      if (bibleRef.current) bibleRef.current.value = "";
    }
  };

  const handleBgUpload = (file?: File) => {
    if (!file || !selectedSlide) return;
    if (file.size > 20 * 1024 * 1024) {
      onNotify("Background media must be 20 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateSlide(selectedSlide.id, {
          mediaUrl: reader.result,
          mediaType: file.type.startsWith("video/") ? "video" : "image",
          mediaDim: selectedSlide.mediaDim ?? 0.35,
        });
        onNotify(`Attached ${file.name} as slide background.`);
      }
    };
    reader.readAsDataURL(file);
    if (bgMediaRef.current) bgMediaRef.current.value = "";
  };

  const assignMediaAsset = async (asset: MediaAssetMeta) => {
    if (!selectedSlide) return;
    if (asset.kind === "audio") {
      onNotify("Select an image or video asset for a slide background.");
      return;
    }
    const url = await getMediaUrl(asset.id);
    if (!url) {
      onNotify("Could not read media asset from IndexedDB.");
      return;
    }
    updateSlide(selectedSlide.id, {
      mediaUrl: url,
      mediaAssetId: asset.id,
      mediaType: asset.kind,
      mediaDim: selectedSlide.mediaDim ?? 0.35,
    });
    onNotify(`Applied "${asset.name}" to "${selectedSlide.title}".`);
  };

  const addScriptureRangeToShow = (passage: ScripturePassage, goLive: boolean, perVerse = false) => {
    const lo = Math.min(verseFrom, verseTo);
    const hi = Math.max(verseFrom, verseTo);
    const selectedVerses = passage.verses.filter((v) => v.verse >= lo && v.verse <= hi);
    const verses = selectedVerses.length > 0 ? selectedVerses : passage.verses.slice(0, 2);
    const newSlides: Slide[] = perVerse
      ? verses.map((v) => ({
          id: crypto.randomUUID(),
          kind: "scripture",
          section: "Scripture",
          title: `${passage.book} ${passage.chapter}:${v.verse}`,
          reference: `${passage.book} ${passage.chapter}:${v.verse}`,
          translation: passage.translation,
          body: v.text,
          background: "#2a231c",
          backgroundEnd: "#14110f",
          textColor: "#fdf4e4",
          fontFamily: "Georgia, 'Times New Roman', serif",
          fontSize: 52,
          fontWeight: 500,
          textAlign: "center",
          textShadow: true,
          transition: "fade",
          transitionMs: 400,
        }))
      : [
          {
            id: crypto.randomUUID(),
            kind: "scripture",
            section: "Scripture",
            title:
              verses.length === 1
                ? `${passage.book} ${passage.chapter}:${verses[0].verse}`
                : `${passage.book} ${passage.chapter}:${verses[0].verse}-${verses[verses.length - 1].verse}`,
            reference: `${passage.book} ${passage.chapter}`,
            translation: passage.translation,
            body: verses.map((v) => `${v.verse}  ${v.text}`).join("\n"),
            background: "#2a231c",
            backgroundEnd: "#14110f",
            textColor: "#fdf4e4",
            fontFamily: "Georgia, 'Times New Roman', serif",
            fontSize: 48,
            fontWeight: 500,
            textAlign: "center",
            textShadow: true,
            transition: "fade",
            transitionMs: 400,
          },
        ];

    onUpdateProject((curr) => ({
      ...curr,
      slides: [...curr.slides, ...newSlides],
      liveSlideId: goLive ? newSlides[0].id : curr.liveSlideId,
    }));
    setSelectedSlideId(newSlides[0].id);
    onNotify(`Added ${newSlides.length} scripture slide${newSlides.length === 1 ? "" : "s"}${goLive ? " and put live" : ""}.`);
  };

  const applyTheme = (theme: SlideTheme, applyAll: boolean) => {
    onUpdateProject((curr) => ({
      ...curr,
      liveLayout: theme.layout,
      slides: curr.slides.map((s) =>
        applyAll || s.id === selectedSlide?.id
          ? {
              ...s,
              background: theme.background,
              backgroundEnd: theme.backgroundEnd,
              backgroundAngle: theme.backgroundAngle,
              textColor: theme.textColor,
              fontFamily: theme.fontFamily,
              fontWeight: theme.fontWeight,
              fontSize: theme.fontSize,
              textAlign: theme.textAlign,
              textShadow: theme.textShadow,
              textBoxBg: theme.textBoxBg,
            }
          : s,
      ),
    }));
    onNotify(`Applied "${theme.name}" to ${applyAll ? "all slides" : "selected slide"}.`);
  };

  const saveCurrentAsTheme = () => {
    const name = newThemeName.trim() || `Theme ${(project.themes?.length ?? 0) + 1}`;
    const base = selectedSlide;
    const theme: SlideTheme = {
      id: crypto.randomUUID(),
      name,
      background: base?.background ?? "#17252f",
      backgroundEnd: base?.backgroundEnd,
      backgroundAngle: base?.backgroundAngle ?? 135,
      textColor: base?.textColor ?? "#ffffff",
      fontFamily: base?.fontFamily ?? FONT_OPTIONS[0].value,
      fontWeight: base?.fontWeight ?? 600,
      fontSize: base?.fontSize ?? 54,
      textAlign: base?.textAlign ?? "center",
      textShadow: base ? base.textShadow !== false : true,
      textBoxBg: base?.textBoxBg,
      layout: "center",
    };
    onUpdateProject((curr) => ({
      ...curr,
      themes: [theme, ...(curr.themes ?? [])],
    }));
    setEditingThemeId(theme.id);
    setNewThemeName("");
    onNotify(`Created theme "${name}".`);
  };

  const updateTheme = (id: string, patch: Partial<SlideTheme>) => {
    onUpdateProject(
      (curr) => ({
        ...curr,
        themes: (curr.themes ?? []).map((t) => (t.id === id ? { ...t, ...patch } : t)),
      }),
      200,
    );
  };

  const deleteTheme = (id: string) => {
    onUpdateProject((curr) => ({
      ...curr,
      themes: (curr.themes ?? []).filter((t) => t.id !== id),
    }));
    if (editingThemeId === id) setEditingThemeId("");
    onNotify("Deleted theme.");
  };

  const deleteSongGroup = (groupName: string) => {
    onUpdateProject((curr) => {
      const remaining = curr.slides.filter((s) => !(s.kind === "song" && songGroupName(s) === groupName));
      return {
        ...curr,
        slides: remaining,
        songMeta: (curr.songMeta ?? []).filter((m) => m.groupName !== groupName),
        liveSlideId: curr.liveSlideId && !remaining.some((s) => s.id === curr.liveSlideId) ? (remaining[0]?.id ?? null) : curr.liveSlideId,
      };
    });
    setSelectedSongGroup("");
    onNotify(`Deleted song "${groupName}".`);
  };

  const deletePassage = (id: string) => {
    onUpdateProject((curr) => ({
      ...curr,
      scriptures: (curr.scriptures ?? []).filter((p) => p.id !== id),
    }));
    if (selectedPassageId === id) setSelectedPassageId("");
    onNotify("Removed scripture chapter.");
  };

  const updateSongMeta = (groupName: string, patch: Partial<SongMeta>) => {
    onUpdateProject((curr) => {
      const existing = curr.songMeta ?? [];
      const idx = existing.findIndex((m) => m.groupName === groupName);
      if (idx >= 0) {
        const next = [...existing];
        next[idx] = { ...next[idx], ...patch };
        return { ...curr, songMeta: next };
      }
      return {
        ...curr,
        songMeta: [...existing, { id: crypto.randomUUID(), groupName, ...patch }],
      };
    }, 400);
  };

  const addArrangement = (groupName: string) => {
    const groupSlides = project.slides.filter((s) => s.kind === "song" && songGroupName(s) === groupName);
    const arr = {
      id: crypto.randomUUID(),
      name: `Arrangement ${(activeSongMeta?.arrangements?.length ?? 0) + 1}`,
      order: groupSlides.map((s) => s.id),
    };
    updateSongMeta(groupName, {
      arrangements: [...(activeSongMeta?.arrangements ?? []), arr],
      activeArrangementId: arr.id,
    });
  };

  const applyArrangementOrder = (groupName: string, slideIds: string[]) => {
    onUpdateProject((curr) => {
      const existingMap = new Map(curr.slides.map((s) => [s.id, s]));
      const clones: Slide[] = slideIds
        .map((id) => existingMap.get(id))
        .filter((s): s is Slide => Boolean(s))
        .map((s) => ({
          ...s,
          id: crypto.randomUUID(),
          section: s.section ? `${s.section} (arr)` : undefined,
        }));
      if (clones.length === 0) return curr;
      // Preserve original master slides so arrangements remain reusable
      return { ...curr, slides: [...curr.slides, ...clones] };
    });
    onNotify(`Appended arrangement for "${groupName}" to the rundown (originals preserved).`);
  };

  const liveIndex = project.slides.findIndex((s) => s.id === project.liveSlideId);

  return (
    <div className="pres-layout">
      {/* Left Library Column */}
      <section className="pres-library panel-card">
        <div className="panel-title">
          <div>
            <p className="eyebrow">SHOW &amp; CONTENT LIBRARY</p>
            <h2>Presentations</h2>
          </div>
          <div className="btn-row">
            <input
              ref={importRef}
              className="visually-hidden"
              type="file"
              accept=".pptx,.txt,.md,.cho,.chopro,.pro,.onsong"
              onChange={(e) => void handleImportDeck(e.target.files?.[0])}
            />
            <button className="button small quiet" onClick={() => importRef.current?.click()}>
              Import
            </button>
            <button className="button small primary" onClick={() => addSlide("slide")}>
              ＋ Slide
            </button>
          </div>
        </div>

        <div className="segmented-tabs">
          {(["slides", "songs", "scripture", "themes"] as const).map((t) => (
            <button key={t} className={tab === t ? "active" : ""} onClick={() => setTab(t)}>
              {t === "slides" ? "All Cues" : t === "songs" ? "Songs" : t === "scripture" ? "Bible" : "Themes"}
            </button>
          ))}
        </div>

        {(tab === "slides" || tab === "songs") && (
          <>
            <div className="library-toolbar">
              <input
                type="search"
                placeholder={tab === "songs" ? "Search lyrics or title…" : "Search cues…"}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {tab === "songs" ? (
                <button className="button small" onClick={addSongTemplate}>＋ Song</button>
              ) : (
                <button className="button small" onClick={() => addSlide("scripture")}>＋ Verse</button>
              )}
            </div>

            {tab === "songs" && songGroups.length > 0 && (
              <div className="song-group-chips">
                <button
                  className={!selectedSongGroup ? "active" : ""}
                  onClick={() => setSelectedSongGroup("")}
                >
                  All Songs ({songGroups.length})
                </button>
                {songGroups.map((g) => (
                  <button
                    key={g}
                    className={selectedSongGroup === g ? "active" : ""}
                    onClick={() => {
                      setSelectedSongGroup(g);
                      const first = project.slides.find((s) => s.kind === "song" && songGroupName(s) === g);
                      if (first) setSelectedSlideId(first.id);
                    }}
                  >
                    {g}
                  </button>
                ))}
              </div>
            )}

            <div className="cue-list-scroll">
              {filteredSlides.map((slide) => {
                const idx = project.slides.findIndex((s) => s.id === slide.id);
                const isLive = slide.id === project.liveSlideId;
                const isSelected = slide.id === selectedSlide?.id;
                return (
                  <div
                    key={slide.id}
                    draggable
                    onDragStart={() => setDragSlideId(slide.id)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverSlideId(slide.id);
                    }}
                    onDragLeave={() => setDragOverSlideId((c) => (c === slide.id ? null : c))}
                    onDrop={() => {
                      if (dragSlideId) reorderSlides(dragSlideId, slide.id);
                      setDragSlideId(null);
                      setDragOverSlideId(null);
                    }}
                    onDragEnd={() => {
                      setDragSlideId(null);
                      setDragOverSlideId(null);
                    }}
                    className={`cue-card draggable-item ${isSelected ? "selected" : ""} ${isLive ? "on-air" : ""} ${dragOverSlideId === slide.id ? "is-drag-over" : ""}`}
                  >
                    <span className="drag-grip" aria-hidden="true" style={{ paddingLeft: 5 }}>⋮⋮</span>
                    <button className="cue-card-main" onClick={() => setSelectedSlideId(slide.id)}>
                      <div className="cue-thumb">
                        <SlideRenderer slide={slide} compact />
                      </div>
                      <div className="cue-meta">
                        <div className="cue-meta-top">
                          <b>{String(idx + 1).padStart(2, "0")}</b>
                          <span className={`kind-tag kind-${slide.kind ?? "slide"}`}>
                            {slide.section || slide.kind || "slide"}
                          </span>
                        </div>
                        <strong>{slide.title || "Untitled"}</strong>
                        <small>{slide.body.split("\n")[0] || "Empty cue"}</small>
                      </div>
                    </button>
                    <div className="cue-card-actions">
                      <button
                        className={`cue-live-btn ${isLive ? "active" : ""}`}
                        onClick={() => onUpdateProject((c) => ({ ...c, liveSlideId: slide.id }))}
                        title="Send Live"
                      >
                        {isLive ? "ON AIR" : "LIVE"}
                      </button>
                      <button title="Move up" disabled={idx === 0} onClick={() => moveSlide(slide.id, -1)}>↑</button>
                      <button title="Move down" disabled={idx === project.slides.length - 1} onClick={() => moveSlide(slide.id, 1)}>↓</button>
                      <button title="Duplicate" onClick={() => duplicateSlide(slide)}>⧉</button>
                      <button title="Delete" onClick={() => deleteSlide(slide.id)}>×</button>
                    </div>
                  </div>
                );
              })}
              {filteredSlides.length === 0 && (
                <p className="empty-state">No cues match. Create a slide or import PPTX / ChordPro / TXT / MD.</p>
              )}
            </div>

            {/* Song Metadata & Arrangements */}
            {tab === "songs" && (selectedSongGroup || selectedSlide?.kind === "song") && (() => {
              const gName = selectedSongGroup || (selectedSlide ? songGroupName(selectedSlide) : "");
              if (!gName) return null;
              return (
                <div className="song-meta-panel">
                  <div className="strip-header">
                    <strong>SONG DETAILS · {gName}</strong>
                    <div className="btn-row">
                      <button className="link-btn" onClick={() => addArrangement(gName)}>＋ Arrangement</button>
                      <button className="link-btn danger-text" onClick={() => deleteSongGroup(gName)}>Delete Song</button>
                    </div>
                  </div>
                  <div className="mini-grid-3">
                    <label><span>AUTHOR</span><input value={activeSongMeta?.author ?? ""} onChange={(e) => updateSongMeta(gName, { author: e.target.value })} placeholder="Composer" /></label>
                    <label><span>KEY</span><input value={activeSongMeta?.key ?? ""} onChange={(e) => updateSongMeta(gName, { key: e.target.value })} placeholder="G" /></label>
                    <label><span>BPM</span><input type="number" value={activeSongMeta?.bpm ?? ""} onChange={(e) => updateSongMeta(gName, { bpm: Number(e.target.value) || undefined })} placeholder="72" /></label>
                  </div>
                  {(activeSongMeta?.arrangements ?? []).map((arr) => (
                    <div className="arrangement-row" key={arr.id}>
                      <span>{arr.name} ({arr.order.length} cues)</span>
                      <div className="btn-row">
                        <button className="button small quiet" onClick={() => applyArrangementOrder(gName, arr.order)}>
                          Expand
                        </button>
                        <button
                          className="icon-mini danger-text"
                          title="Delete arrangement"
                          onClick={() =>
                            updateSongMeta(gName, {
                              arrangements: (activeSongMeta?.arrangements ?? []).filter((a) => a.id !== arr.id),
                            })
                          }
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </>
        )}

        {tab === "scripture" && (
          <div className="scripture-browser">
            <div className="library-toolbar">
              <input
                type="search"
                placeholder="Search book, chapter, or text…"
                value={scriptureSearch}
                onChange={(e) => setScriptureSearch(e.target.value)}
              />
              <input
                ref={bibleRef}
                className="visually-hidden"
                type="file"
                accept=".json,.xml,.csv"
                onChange={(e) => void handleImportBible(e.target.files?.[0])}
              />
              <button className="button small" onClick={() => bibleRef.current?.click()}>
                Import Bible
              </button>
            </div>
            <p className="hint-note">
              Includes public-domain KJV sample chapters. Import complete Bible JSON, Zefania XML, or CSV files anytime.
            </p>
            <div className="passage-chips">
              {filteredScriptures.map((p) => (
                <div key={p.id} className={`passage-chip ${activePassage?.id === p.id ? "active" : ""}`} style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <button
                    style={{ border: 0, background: "transparent", padding: 0, textAlign: "left", cursor: "pointer" }}
                    onClick={() => {
                      setSelectedPassageId(p.id);
                      setVerseFrom(p.verses[0]?.verse ?? 1);
                      setVerseTo(p.verses[Math.min(1, p.verses.length - 1)]?.verse ?? 1);
                    }}
                  >
                    <strong style={{ display: "block" }}>{p.book} {p.chapter}</strong>
                    <small>{p.translation}</small>
                  </button>
                  <button className="icon-mini danger-text" title="Delete chapter" onClick={() => deletePassage(p.id)}>×</button>
                </div>
              ))}
              {scriptures.length > 0 && (
                <button
                  className="button small quiet danger-text"
                  onClick={() => {
                    onUpdateProject((c) => ({ ...c, scriptures: [] }));
                    setSelectedPassageId("");
                  }}
                >
                  Clear All
                </button>
              )}
            </div>
            {activePassage && (
              <div className="verse-picker">
                <div className="verse-range-bar">
                  <label><span>FROM V.</span><input type="number" min={1} value={verseFrom} onChange={(e) => setVerseFrom(Number(e.target.value) || 1)} /></label>
                  <label><span>TO V.</span><input type="number" min={1} value={verseTo} onChange={(e) => setVerseTo(Number(e.target.value) || 1)} /></label>
                  <button className="button small" onClick={() => addScriptureRangeToShow(activePassage, false, false)}>＋ Add</button>
                  <button className="button small quiet" onClick={() => addScriptureRangeToShow(activePassage, false, true)}>Split</button>
                  <button className="button small primary" onClick={() => addScriptureRangeToShow(activePassage, true, false)}>Go Live</button>
                </div>
                <div className="verse-list">
                  {activePassage.verses.map((v) => {
                    const lo = Math.min(verseFrom, verseTo);
                    const hi = Math.max(verseFrom, verseTo);
                    return (
                      <button
                        key={v.verse}
                        className={`verse-row ${v.verse >= lo && v.verse <= hi ? "in-range" : ""}`}
                        title="Click for single verse, Shift+Click to extend range"
                        onClick={(e) => {
                          if (e.shiftKey) {
                            setVerseTo(v.verse);
                          } else {
                            setVerseFrom(v.verse);
                            setVerseTo(v.verse);
                          }
                        }}
                      >
                        <b>{v.verse}</b>
                        <span>{v.text}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "themes" && (
          <div className="themes-browser">
            <div className="library-toolbar">
              <input
                placeholder="New theme name…"
                value={newThemeName}
                onChange={(e) => setNewThemeName(e.target.value)}
              />
              <button className="button small primary" onClick={saveCurrentAsTheme}>
                {selectedSlide ? "＋ Save / New Theme" : "＋ New Theme"}
              </button>
            </div>
            <div className="theme-grid">
              {(project.themes ?? []).map((theme) => (
                <div className={`theme-card ${editingThemeId === theme.id ? "selected" : ""}`} key={theme.id} onClick={() => setEditingThemeId(theme.id)} style={{ cursor: "pointer" }}>
                  <div
                    className="theme-swatch"
                    style={{
                      background: theme.backgroundEnd
                        ? `linear-gradient(${theme.backgroundAngle ?? 135}deg, ${theme.background}, ${theme.backgroundEnd})`
                        : theme.background,
                      color: theme.textColor,
                      fontFamily: theme.fontFamily,
                    }}
                  >
                    <strong>{theme.name}</strong>
                    <small>{theme.fontSize}px · {theme.textAlign}</small>
                  </div>
                  <div className="theme-actions" onClick={(e) => e.stopPropagation()}>
                    <button className="button small" onClick={() => applyTheme(theme, false)}>Cue</button>
                    <button className="button small quiet" onClick={() => applyTheme(theme, true)}>All</button>
                    <button className="icon-mini danger-text" title="Delete theme" onClick={() => deleteTheme(theme.id)}>×</button>
                  </div>
                </div>
              ))}
            </div>
            {(project.themes ?? []).length === 0 && (
              <p className="empty-state">No themes yet. Click <strong>＋ New Theme</strong> to create your first reusable presentation theme.</p>
            )}
            {(() => {
              const t = (project.themes ?? []).find((x) => x.id === editingThemeId);
              if (!t) return null;
              return (
                <div className="song-meta-panel">
                  <div className="strip-header">
                    <strong>EDIT THEME</strong>
                    <button className="link-btn danger-text" onClick={() => deleteTheme(t.id)}>Delete</button>
                  </div>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, marginBottom: 6 }}>
                    <span style={{ font: "8px var(--mono)", color: "var(--muted)" }}>NAME</span>
                    <input value={t.name} onChange={(e) => updateTheme(t.id, { name: e.target.value })} />
                  </label>
                  <div className="mini-grid-3">
                    <label className="color-cell"><span>BG 1</span><input type="color" value={t.background} onChange={(e) => updateTheme(t.id, { background: e.target.value })} /></label>
                    <label className="color-cell"><span>BG 2</span><input type="color" value={t.backgroundEnd ?? t.background} onChange={(e) => updateTheme(t.id, { backgroundEnd: e.target.value })} /></label>
                    <label className="color-cell"><span>TEXT</span><input type="color" value={t.textColor} onChange={(e) => updateTheme(t.id, { textColor: e.target.value })} /></label>
                    <label><span>SIZE</span><input type="number" min={16} max={120} value={t.fontSize} onChange={(e) => updateTheme(t.id, { fontSize: Math.max(16, Math.min(120, Number(e.target.value) || 48)) })} /></label>
                    <label><span>ALIGN</span><select value={t.textAlign} onChange={(e) => updateTheme(t.id, { textAlign: e.target.value as SlideTheme["textAlign"] })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
                    <label><span>ANGLE</span><input type="number" min={0} max={360} value={t.backgroundAngle ?? 135} onChange={(e) => updateTheme(t.id, { backgroundAngle: Number(e.target.value) || 0 })} /></label>
                  </div>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 6 }}>
                    <span style={{ font: "8px var(--mono)", color: "var(--muted)" }}>FONT</span>
                    <select value={t.fontFamily} onChange={(e) => updateTheme(t.id, { fontFamily: e.target.value })}>
                      {FONT_OPTIONS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                  </label>
                </div>
              );
            })()}
          </div>
        )}
      </section>

      {/* Right Preview + Full Slide Editor */}
      <section className="pres-editor-col">
        <div className="dual-monitor-strip">
          <div className="monitor-box">
            <div className="monitor-heading">
              <span><i className="monitor-dot emerald" /> ON AIR OUTPUT</span>
              <span>{liveIndex >= 0 ? `Cue ${liveIndex + 1} / ${project.slides.length}` : "BLACK"}</span>
            </div>
            <div className="monitor-frame">
              <SlideRenderer
                projectName={project.name}
                slide={liveSlide}
                sceneColor={currentScene?.color}
                liveLayout={project.liveLayout}
                liveElements={project.liveElements}
                overlays={project.overlays}
                clearState={project.clearState}
                logoText={project.logoText}
                compact
              />
            </div>
          </div>
          <div className="monitor-box">
            <div className="monitor-heading">
              <span><i className="monitor-dot amber" /> SELECTED PREVIEW</span>
              <span>{selectedSlide?.section || selectedSlide?.kind || "None"}</span>
            </div>
            <div className="monitor-frame">
              <SlideRenderer
                projectName={project.name}
                slide={selectedSlide}
                liveLayout={project.liveLayout}
                compact
                emptyLabel="Select a cue to edit"
              />
            </div>
          </div>
        </div>

        {selectedSlide ? (
          <div className="panel-card rich-editor">
            <div className="panel-title">
              <div>
                <p className="eyebrow">CUE INSPECTOR</p>
                <h2>Edit {selectedSlide.kind ?? "slide"}</h2>
              </div>
              <div className="btn-row">
                <button
                  className="button small quiet"
                  disabled={liveIndex <= 0}
                  onClick={() =>
                    onUpdateProject((c) => ({ ...c, liveSlideId: c.slides[Math.max(0, liveIndex - 1)].id }))
                  }
                >
                  ← Prev Live
                </button>
                <button
                  className="button small primary"
                  onClick={() => onUpdateProject((c) => ({ ...c, liveSlideId: selectedSlide.id }))}
                >
                  Send to Air
                </button>
                <button
                  className="button small quiet"
                  disabled={liveIndex < 0 || liveIndex >= project.slides.length - 1}
                  onClick={() =>
                    onUpdateProject((c) => ({
                      ...c,
                      liveSlideId: c.slides[Math.min(c.slides.length - 1, liveIndex + 1)].id,
                    }))
                  }
                >
                  Next Live →
                </button>
              </div>
            </div>

            <div className="editor-grid-2">
              <label>
                <span>TITLE / REFERENCE</span>
                <input
                  value={selectedSlide.title}
                  onChange={(e) => updateSlide(selectedSlide.id, { title: e.target.value })}
                />
              </label>
              <label>
                <span>TYPE</span>
                <select
                  value={selectedSlide.kind ?? "slide"}
                  onChange={(e) => updateSlide(selectedSlide.id, { kind: e.target.value as Slide["kind"] })}
                >
                  <option value="slide">Presentation Slide</option>
                  <option value="song">Song Lyric</option>
                  <option value="scripture">Scripture</option>
                </select>
              </label>
              <label>
                <span>SECTION LABEL</span>
                <input
                  value={selectedSlide.section ?? ""}
                  onChange={(e) => updateSlide(selectedSlide.id, { section: e.target.value })}
                  placeholder="Verse 1, Chorus, Intro…"
                />
              </label>
              {selectedSlide.kind === "song" ? (
                <label>
                  <span>SONG GROUP</span>
                  <input
                    value={selectedSlide.songGroup ?? ""}
                    onChange={(e) => updateSlide(selectedSlide.id, { songGroup: e.target.value })}
                    placeholder="Song name"
                  />
                </label>
              ) : (
                <label>
                  <span>TRANSLATION / SUBLABEL</span>
                  <input
                    value={selectedSlide.translation ?? ""}
                    onChange={(e) => updateSlide(selectedSlide.id, { translation: e.target.value })}
                    placeholder="Optional (e.g. KJV)"
                  />
                </label>
              )}
            </div>

            <label className="full-width-label">
              <span>BODY / LYRICS / PASSAGE</span>
              <textarea
                rows={4}
                value={selectedSlide.body}
                onChange={(e) => updateSlide(selectedSlide.id, { body: e.target.value })}
              />
            </label>

            <label className="full-width-label">
              <span>SPEAKER / STAGE MONITOR NOTES (PRIVATE)</span>
              <textarea
                rows={2}
                value={selectedSlide.notes ?? ""}
                onChange={(e) => updateSlide(selectedSlide.id, { notes: e.target.value })}
                placeholder="Visible only on the Stage / Confidence Monitor and cue sheets…"
              />
            </label>

            <div className="editor-section-label">TYPOGRAPHY &amp; COLORS</div>
            <div className="editor-style-grid">
              <label>
                <span>FONT</span>
                <select
                  value={selectedSlide.fontFamily ?? FONT_OPTIONS[0].value}
                  onChange={(e) => updateSlide(selectedSlide.id, { fontFamily: e.target.value })}
                >
                  {FONT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>SIZE</span>
                <input
                  type="number"
                  min={16}
                  max={120}
                  value={selectedSlide.fontSize ?? 54}
                  onChange={(e) =>
                    updateSlide(selectedSlide.id, { fontSize: Math.min(120, Math.max(16, Number(e.target.value) || 16)) })
                  }
                />
              </label>
              <label>
                <span>WEIGHT</span>
                <select
                  value={selectedSlide.fontWeight ?? 600}
                  onChange={(e) => updateSlide(selectedSlide.id, { fontWeight: Number(e.target.value) as Slide["fontWeight"] })}
                >
                  <option value={400}>Regular</option>
                  <option value={500}>Medium</option>
                  <option value={600}>Semibold</option>
                  <option value={700}>Bold</option>
                  <option value={800}>Extra Bold</option>
                </select>
              </label>
              <label>
                <span>ALIGN</span>
                <select
                  value={selectedSlide.textAlign ?? "center"}
                  onChange={(e) => updateSlide(selectedSlide.id, { textAlign: e.target.value as Slide["textAlign"] })}
                >
                  <option value="left">Left</option>
                  <option value="center">Center</option>
                  <option value="right">Right</option>
                </select>
              </label>
              <label className="color-cell">
                <span>TEXT</span>
                <input
                  type="color"
                  value={selectedSlide.textColor ?? "#ffffff"}
                  onChange={(e) => updateSlide(selectedSlide.id, { textColor: e.target.value })}
                />
              </label>
              <label className="color-cell">
                <span>BG 1</span>
                <input
                  type="color"
                  value={selectedSlide.background}
                  onChange={(e) => updateSlide(selectedSlide.id, { background: e.target.value })}
                />
              </label>
              <label className="color-cell">
                <span>BG 2</span>
                <input
                  type="color"
                  value={selectedSlide.backgroundEnd ?? selectedSlide.background}
                  onChange={(e) => updateSlide(selectedSlide.id, { backgroundEnd: e.target.value })}
                />
              </label>
              <label>
                <span>ANGLE</span>
                <input
                  type="number"
                  min={0}
                  max={360}
                  value={selectedSlide.backgroundAngle ?? 135}
                  onChange={(e) => updateSlide(selectedSlide.id, { backgroundAngle: Number(e.target.value) || 0 })}
                />
              </label>
            </div>

            <div className="editor-section-label">TRANSITION &amp; BACKGROUND MEDIA</div>
            <div className="editor-media-row">
              <label>
                <span>TRANSITION</span>
                <select
                  value={selectedSlide.transition ?? "fade"}
                  onChange={(e) => updateSlide(selectedSlide.id, { transition: e.target.value as SlideTransition })}
                >
                  <option value="cut">Cut</option>
                  <option value="fade">Fade</option>
                  <option value="slide">Slide</option>
                  <option value="zoom">Zoom</option>
                </select>
              </label>
              <label>
                <span>AUTO-ADV (s)</span>
                <input
                  type="number"
                  min={0}
                  max={600}
                  value={selectedSlide.autoAdvanceSec ?? 0}
                  onChange={(e) => updateSlide(selectedSlide.id, { autoAdvanceSec: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
              <label>
                <span>DIM ({Math.round((selectedSlide.mediaDim ?? 0) * 100)}%)</span>
                <input
                  type="range"
                  min={0}
                  max={0.85}
                  step={0.05}
                  value={selectedSlide.mediaDim ?? 0}
                  onChange={(e) => updateSlide(selectedSlide.id, { mediaDim: Number(e.target.value) })}
                />
              </label>
              <label>
                <span>BLUR ({selectedSlide.mediaBlur ?? 0}px)</span>
                <input
                  type="range"
                  min={0}
                  max={16}
                  step={1}
                  value={selectedSlide.mediaBlur ?? 0}
                  onChange={(e) => updateSlide(selectedSlide.id, { mediaBlur: Number(e.target.value) })}
                />
              </label>
              <label className="checkbox-inline">
                <input
                  type="checkbox"
                  checked={selectedSlide.textShadow !== false}
                  onChange={(e) => updateSlide(selectedSlide.id, { textShadow: e.target.checked })}
                />
                <span>Shadow</span>
              </label>
            </div>

            <div className="bg-upload-strip">
              <input
                ref={bgMediaRef}
                className="visually-hidden"
                type="file"
                accept="image/*,video/*"
                onChange={(e) => handleBgUpload(e.target.files?.[0])}
              />
              <button className="button small" onClick={() => bgMediaRef.current?.click()}>
                {selectedSlide.mediaUrl ? "Replace BG media" : "Upload BG image / video"}
              </button>
              {selectedSlide.mediaUrl && (
                <button
                  className="button small quiet"
                  onClick={() => updateSlide(selectedSlide.id, { mediaUrl: undefined, mediaType: undefined, mediaAssetId: undefined })}
                >
                  Clear media
                </button>
              )}
              {mediaAssets.filter((m) => m.kind !== "audio").slice(0, 4).map((m) => (
                <button key={m.id} className="button small quiet" onClick={() => void assignMediaAsset(m)}>
                  Bin: {m.name.slice(0, 14)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="panel-card empty-state">Add a slide to start editing.</div>
        )}
      </section>
    </div>
  );
}

