import type { Project, Scene, StudioScene, StudioSceneCollection } from "../types";

export function getActiveCollection(project: Project): StudioSceneCollection | null {
  const list = project.studioCollections ?? [];
  if (list.length === 0) return null;
  return list.find((c) => c.id === project.activeStudioCollectionId) ?? list[0];
}

export function studioScenesToShowScenes(studioScenes: StudioScene[]): Scene[] {
  return studioScenes.map((sc) => {
    const layoutSrc = sc.sources.find((s) => s.kind === "layout" && s.layoutId);
    return {
      id: sc.id,
      name: sc.name,
      color: sc.color || "#22384c",
      description: layoutSrc ? "From layout" : `${sc.sources.length} source${sc.sources.length === 1 ? "" : "s"}`,
      layoutId: layoutSrc?.layoutId,
    };
  });
}

/**
 * Single source of truth: mirrors the active Studio Collection's scenes into
 * project.scenes and programSceneId into project.currentSceneId so Studio Mixer
 * and Live Desk ALWAYS show the exact same scenes in the exact same order.
 */
export function syncScenesMirror(project: Project): Project {
  const col = getActiveCollection(project);
  if (!col) {
    return { ...project, scenes: [], currentSceneId: "" };
  }
  const mirrored = studioScenesToShowScenes(col.scenes);
  const validProgram =
    col.programSceneId && col.scenes.some((s) => s.id === col.programSceneId)
      ? col.programSceneId
      : "";
  const layoutSrc = col.scenes
    .find((s) => s.id === validProgram)
    ?.sources.find((s) => s.kind === "layout" && s.layoutId);

  return {
    ...project,
    scenes: mirrored,
    currentSceneId: validProgram,
    activeLayoutId: layoutSrc?.layoutId ?? null,
  };
}
