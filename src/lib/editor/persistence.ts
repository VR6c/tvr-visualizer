'use client';

import { openDB, IDBPDatabase } from 'idb';
import { Asset, Project } from './types';

/**
 * Project persistence (FR-1.3):
 * - Projects: serialized JSON (no blob URLs) in the 'projects' store
 * - Asset binaries: Blobs in the 'blobs' store keyed by assetId
 * - 'current' key in 'projects' = autosave slot
 */

const DB_NAME = 'tvr-visualizer';
const DB_VERSION = 1;

interface TVRDB {
  projects: { key: string; value: { id: string; name: string; data: string; updatedAt: number } };
  blobs: { key: string; value: Blob };
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          db.createObjectStore('projects', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs');
        }
      },
    });
  }
  return dbPromise;
}

export function serializeProject(project: Project): string {
  return JSON.stringify(project);
}

export function deserializeProject(json: string): Project | null {
  try {
    return JSON.parse(json) as Project;
  } catch {
    return null;
  }
}

export async function saveProjectSlot(project: Project, assets: Asset[] = [], slotId: string = 'current') {
  const db = await getDB();
  await db.put('projects', {
    id: slotId,
    name: project.name,
    data: JSON.stringify({ project: serializeProject(project), assets: assets.map(stripRuntimeAsset) }),
    updatedAt: Date.now(),
  });
}

function stripRuntimeAsset(a: Asset) {
  const { url, ...rest } = a;
  void url;
  return rest;
}

export async function listProjects(): Promise<Array<{ id: string; name: string; updatedAt: number }>> {
  const db = await getDB();
  const all = (await db.getAll('projects')) as Array<{ id: string; name: string; updatedAt: number }>;
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadProjectSlot(slotId: string): Promise<Project | null> {
  const loaded = await loadProjectWithAssets(slotId);
  return loaded?.project ?? null;
}

export async function loadProjectWithAssets(
  slotId: string
): Promise<{ project: Project; assets: Asset[] } | null> {
  const db = await getDB();
  const row = (await db.get('projects', slotId)) as
    | { id: string; name: string; data: string; updatedAt: number }
    | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.data);
    // New format: { project: string|Project, assets: Asset[] }
    const project = typeof parsed.project === 'string' ? deserializeProject(parsed.project) : (parsed.project as Project);
    if (!project) return null;
    return { project, assets: Array.isArray(parsed.assets) ? parsed.assets : [] };
  } catch {
    // Legacy format: raw project JSON
    const project = deserializeProject(row.data);
    return project ? { project, assets: [] } : null;
  }
}

export async function deleteProjectSlot(slotId: string) {
  const db = await getDB();
  await db.delete('projects', slotId);
}

/* --------------------------- Asset blobs --------------------------- */

const persistableKinds = new Set(['video', 'audio', 'image']);

export async function persistAssetBlob(asset: Asset, file: Blob): Promise<boolean> {
  if (!persistableKinds.has(asset.kind)) return false;
  try {
    const db = await getDB();
    await db.put('blobs', file, asset.id);
    return true;
  } catch {
    return false;
  }
}

export async function loadAssetBlob(assetId: string): Promise<Blob | null> {
  try {
    const db = await getDB();
    const blob = (await db.get('blobs', assetId)) as Blob | undefined;
    return blob ?? null;
  } catch {
    return null;
  }
}

export async function deleteAssetBlob(assetId: string) {
  try {
    const db = await getDB();
    await db.delete('blobs', assetId);
  } catch {
    /* noop */
  }
}

/** Persist every asset that has a runtime URL but is not yet persisted. */
export async function persistAllAssets(assets: Asset[]): Promise<Asset[]> {
  const updated: Asset[] = [];
  for (const asset of assets) {
    if (!asset.persisted && asset.url && persistableKinds.has(asset.kind)) {
      const blob = await fetch(asset.url).then((r) => r.blob());
      const ok = await persistAssetBlob(asset, blob);
      updated.push({ ...asset, persisted: ok });
    } else {
      updated.push(asset);
    }
  }
  return updated;
}

/** Restore runtime URLs for persisted assets after a project load. */
export async function hydrateAssets(assets: Asset[]): Promise<Asset[]> {
  const out: Asset[] = [];
  for (const asset of assets) {
    if (persistableKinds.has(asset.kind)) {
      const blob = await loadAssetBlob(asset.id);
      if (blob) {
        out.push({ ...asset, url: URL.createObjectURL(blob), persisted: true });
        continue;
      }
    }
    out.push(asset);
  }
  return out;
}

/* --------------------- Portable project files --------------------- */

export interface PortableProject {
  format: 'tvr-visualizer-project';
  version: 1;
  project: Project;
  assets: Asset[];
}

export function exportProjectFile(project: Project, assets: Asset[]): string {
  const portable: PortableProject = {
    format: 'tvr-visualizer-project',
    version: 1,
    project,
    assets: assets.map((a) => {
      const { url, ...rest } = a;
      void url;
      return rest;
    }),
  };
  return JSON.stringify(portable, null, 2);
}

export function parseProjectFile(text: string): PortableProject | null {
  try {
    const parsed = JSON.parse(text);
    if (parsed?.format === 'tvr-visualizer-project' && parsed?.project) return parsed as PortableProject;
    return null;
  } catch {
    return null;
  }
}
