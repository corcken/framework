import { create } from 'zustand';
import * as THREE from 'three';
import { getCatalogItem, PART_COLORS, PIPE_COLORS } from '../data/catalog';
import { PlacedNode, PipeSegment, ProjectFile, ProjectMeta } from '../types/system';
import { getWorldPort } from '../utils/geometry';

export type CameraPreset = 'iso' | 'top' | 'bottom' | 'front' | 'back' | 'left' | 'right';

export interface PendingPortRef {
  nodeUid: string;
  portId: string;
}

interface ConfigState {
  meta: ProjectMeta;
  nodes: PlacedNode[];
  pipes: PipeSegment[];
  selectedDiameter: number;
  selectedReducerPair: [number, number];
  activePartColor: string;
  activePipeColor: string;
  selectedUid: string | null;
  selectedType: 'node' | 'pipe' | null;
  selectedNodeUids: string[];
  selectedPipeUids: string[];
  clipboard: { nodes: PlacedNode[]; pipes: PipeSegment[] } | null;
  pendingPort: PendingPortRef | null;
  showDimensions: boolean;
  xrayMode: boolean;
  cameraPreset: CameraPreset;
  cameraTick: number;
  rotateModalOpen: boolean;

  setMeta: (partial: Partial<ProjectMeta>) => void;
  setSelectedDiameter: (d: number) => void;
  setSelectedReducerPair: (pair: [number, number]) => void;
  setActivePartColor: (hex: string) => void;
  setActivePipeColor: (hex: string) => void;
  setShowDimensions: (v: boolean) => void;
  setXrayMode: (v: boolean) => void;
  setRotateModalOpen: (v: boolean) => void;
  triggerCamera: (preset: CameraPreset) => void;

  selectItem: (uid: string | null, type: 'node' | 'pipe' | null, additive?: boolean) => void;
  copySelected: () => void;
  pasteClipboard: () => void;
  setPendingPort: (ref: PendingPortRef | null) => void;

  addNode: (catalogId: string, position: [number, number, number], diameterMm?: number, secondDiameterMm?: number) => string | null;
  moveNode: (uid: string, position: [number, number, number], allowSnap?: boolean) => { snappedTo?: string };
  movePipe: (uid: string, delta: [number, number, number], allowSnap?: boolean) => void;
  togglePipeEndLock: (pipeUid: string, end: 'start' | 'end') => void;
  rotateNodeAxis: (uid: string, axis: 'x' | 'y' | 'z', deg: number) => void;
  rotatePipeAxis: (uid: string, axis: 'x' | 'y' | 'z', deg: number) => void;
  setItemColor: (uid: string, type: 'node' | 'pipe', color: string) => void;
  deleteSelected: () => void;

  connectPorts: (a: PendingPortRef, b: PendingPortRef) => void;
  addPipeFromPort: (from: PendingPortRef, lengthMm: number) => void;
  addFreePipe: (startPos: [number, number, number], endPos: [number, number, number], diameterMm?: number) => void;
  updatePipeLength: (uid: string, newAxisLengthMm: number) => void;

  loadDemoFrame: () => void;
  clearProject: () => void;
  exportProjectFile: () => ProjectFile;
  importProjectFile: (data: ProjectFile) => void;
}

let uidCounter = 1;
function nextUid(prefix: string): string {
  uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${uidCounter}`;
}

function snapGrid(v: number, step = 10): number {
  return Math.round(v / step) * step;
}

/** Sammelt alle über gelockte (🔒) Verbindungen starr gekoppelten Knoten & Rohre */
function collectLockedGroup(
  seedNodeUids: string[],
  pipes: PipeSegment[]
): { nodeUids: Set<string>; pipeUids: Set<string> } {
  const nodeUids = new Set<string>(seedNodeUids);
  const pipeUids = new Set<string>();
  const queue = [...seedNodeUids];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const p of pipes) {
      const startMatch = p.startNodeUid === cur && p.startLocked !== false;
      const endMatch = p.endNodeUid === cur && p.endLocked !== false;
      if (startMatch || endMatch) {
        pipeUids.add(p.uid);
        if (startMatch && p.endNodeUid && p.endLocked !== false && !nodeUids.has(p.endNodeUid)) {
          nodeUids.add(p.endNodeUid);
          queue.push(p.endNodeUid);
        }
        if (endMatch && p.startNodeUid && p.startLocked !== false && !nodeUids.has(p.startNodeUid)) {
          nodeUids.add(p.startNodeUid);
          queue.push(p.startNodeUid);
        }
      }
    }
  }

  return { nodeUids, pipeUids };
}

const AUTOSAVE_KEY = 'gestell_konfigurator_autosave_v1';

function loadInitialProject(): { meta: ProjectMeta; nodes: PlacedNode[]; pipes: PipeSegment[] } {
  const fallback: { meta: ProjectMeta; nodes: PlacedNode[]; pipes: PipeSegment[] } = {
    meta: {
      name: 'Mein Rohrgestell',
      author: '',
      notes: '',
      createdAt: new Date().toISOString().slice(0, 10),
    },
    nodes: [],
    pipes: [],
  };
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as ProjectFile;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.nodes) && Array.isArray(parsed.pipes)) {
      return {
        meta: parsed.meta ?? fallback.meta,
        nodes: parsed.nodes,
        pipes: parsed.pipes,
      };
    }
  } catch {
    // ignore corrupted localStorage
  }
  return fallback;
}

const initialProject = loadInitialProject();

export const useConfigStore = create<ConfigState>((set, get) => ({
  meta: initialProject.meta,
  nodes: initialProject.nodes,
  pipes: initialProject.pipes,
  selectedDiameter: 25,
  selectedReducerPair: [40, 30],
  activePartColor: PART_COLORS[0].hex,
  activePipeColor: PIPE_COLORS[0].hex,
  selectedUid: null,
  selectedType: null,
  selectedNodeUids: [],
  selectedPipeUids: [],
  clipboard: null,
  pendingPort: null,
  showDimensions: true,
  xrayMode: false,
  cameraPreset: 'iso',
  cameraTick: 0,
  rotateModalOpen: false,

  setMeta: (partial) => set((s) => ({ meta: { ...s.meta, ...partial } })),
  setSelectedDiameter: (d) => set({ selectedDiameter: d }),
  setSelectedReducerPair: (pair) => set({ selectedReducerPair: pair }),
  setActivePartColor: (hex) => set({ activePartColor: hex }),
  setActivePipeColor: (hex) => set({ activePipeColor: hex }),
  setShowDimensions: (v) => set({ showDimensions: v }),
  setXrayMode: (v) => set({ xrayMode: v }),
  setRotateModalOpen: (v) => set({ rotateModalOpen: v }),
  triggerCamera: (preset) => set((s) => ({ cameraPreset: preset, cameraTick: s.cameraTick + 1 })),

  selectItem: (uid, type, additive = false) =>
    set((s) => {
      if (!uid || !type) {
        return { selectedUid: null, selectedType: null, selectedNodeUids: [], selectedPipeUids: [], rotateModalOpen: false };
      }
      if (!additive) {
        return {
          selectedUid: uid,
          selectedType: type,
          selectedNodeUids: type === 'node' ? [uid] : [],
          selectedPipeUids: type === 'pipe' ? [uid] : [],
          rotateModalOpen: false,
        };
      }
      const nextNodes = type === 'node'
        ? (s.selectedNodeUids.includes(uid) ? s.selectedNodeUids.filter((id) => id !== uid) : [...s.selectedNodeUids, uid])
        : s.selectedNodeUids;
      const nextPipes = type === 'pipe'
        ? (s.selectedPipeUids.includes(uid) ? s.selectedPipeUids.filter((id) => id !== uid) : [...s.selectedPipeUids, uid])
        : s.selectedPipeUids;
      return {
        selectedUid: uid,
        selectedType: type,
        selectedNodeUids: nextNodes,
        selectedPipeUids: nextPipes,
        rotateModalOpen: false,
      };
    }),

  copySelected: () =>
    set((s) => {
      const nodeSet = new Set(s.selectedNodeUids);
      const pipeSet = new Set(s.selectedPipeUids);
      if (s.selectedUid && s.selectedType === 'node') nodeSet.add(s.selectedUid);
      if (s.selectedUid && s.selectedType === 'pipe') pipeSet.add(s.selectedUid);
      if (nodeSet.size === 0 && pipeSet.size === 0) return s;

      // Auch alle Rohre mitkopieren, deren beide Enden in nodeSet liegen
      for (const p of s.pipes) {
        if (p.startNodeUid && nodeSet.has(p.startNodeUid) && p.endNodeUid && nodeSet.has(p.endNodeUid)) {
          pipeSet.add(p.uid);
        }
      }

      const copiedNodes = s.nodes.filter((n) => nodeSet.has(n.uid)).map((n) => ({ ...n, position: [...n.position] as [number, number, number], rotationEuler: [...n.rotationEuler] as [number, number, number] }));
      const copiedPipes = s.pipes.filter((p) => pipeSet.has(p.uid)).map((p) => ({ ...p, startPos: [...p.startPos] as [number, number, number], endPos: [...p.endPos] as [number, number, number] }));
      return { clipboard: { nodes: copiedNodes, pipes: copiedPipes } };
    }),

  pasteClipboard: () =>
    set((s) => {
      if (!s.clipboard || (s.clipboard.nodes.length === 0 && s.clipboard.pipes.length === 0)) return s;
      const offset: [number, number, number] = [60, 0, 60];
      const uidMap = new Map<string, string>();

      const newNodes: PlacedNode[] = s.clipboard.nodes.map((n) => {
        const newUid = nextUid('node');
        uidMap.set(n.uid, newUid);
        return {
          ...n,
          uid: newUid,
          position: [n.position[0] + offset[0], n.position[1] + offset[1], n.position[2] + offset[2]],
          rotationEuler: [...n.rotationEuler],
        };
      });

      const newPipes: PipeSegment[] = s.clipboard.pipes.map((p) => {
        const newUid = nextUid('pipe');
        const mappedStart = p.startNodeUid ? uidMap.get(p.startNodeUid) : undefined;
        const mappedEnd = p.endNodeUid ? uidMap.get(p.endNodeUid) : undefined;
        return {
          ...p,
          uid: newUid,
          startPos: [p.startPos[0] + offset[0], p.startPos[1] + offset[1], p.startPos[2] + offset[2]],
          endPos: [p.endPos[0] + offset[0], p.endPos[1] + offset[1], p.endPos[2] + offset[2]],
          startNodeUid: mappedStart,
          startPortId: mappedStart ? p.startPortId : undefined,
          startLocked: mappedStart ? p.startLocked : false,
          endNodeUid: mappedEnd,
          endPortId: mappedEnd ? p.endPortId : undefined,
          endLocked: mappedEnd ? p.endLocked : false,
        };
      });

      const firstNode = newNodes[0];
      const firstPipe = newPipes[0];
      return {
        nodes: [...s.nodes, ...newNodes],
        pipes: [...s.pipes, ...newPipes],
        selectedUid: firstNode?.uid ?? firstPipe?.uid ?? null,
        selectedType: firstNode ? 'node' : firstPipe ? 'pipe' : null,
        selectedNodeUids: newNodes.map((n) => n.uid),
        selectedPipeUids: newPipes.map((p) => p.uid),
      };
    }),

  setPendingPort: (ref) => set({ pendingPort: ref }),

  addNode: (catalogId, position, diameterMm, secondDiameterMm) => {
    const item = getCatalogItem(catalogId);
    if (!item) return null;
    const state = get();
    const d = diameterMm ?? (item.isReducer ? state.selectedReducerPair[0] : state.selectedDiameter);
    const d2 = secondDiameterMm ?? (item.isReducer ? state.selectedReducerPair[1] : undefined);
    const variant = item.getVariant(d, d2);
    const uid = nextUid('node');

    const newNode: PlacedNode = {
      uid,
      catalogId: item.id,
      articleNumber: variant.articleNumber,
      diameterMm: d,
      secondDiameterMm: d2,
      position: [snapGrid(position[0]), Math.max(0, snapGrid(position[1])), snapGrid(position[2])],
      rotationEuler: [0, 0, 0],
      color: state.activePartColor,
      stlPath: variant.stlPath,
      ports: variant.ports,
    };

    set((s) => ({
      nodes: [...s.nodes, newNode],
      selectedUid: uid,
      selectedType: 'node',
    }));
    // Direkt prüfen, ob beim Absetzen ein Snap-In-Punkt in der Nähe ist
    get().moveNode(uid, newNode.position);
    return uid;
  },

  moveNode: (uid, position, allowSnap = true) => {
    const state = get();
    const movingNode = state.nodes.find((n) => n.uid === uid);
    if (!movingNode) return {};

    // Alle über 🔒 starr verbundenen Knoten und Rohre ermitteln
    const { nodeUids: groupNodes, pipeUids: groupPipes } = collectLockedGroup([uid], state.pipes);

    // Snap-In: Prüfe alle Knoten der Gruppe gegen externe offene Rohrenden UND offene Rohrenden der Gruppe gegen externe Ports
    let snappedPos: [number, number, number] = position;
    let snappedPipeUid: string | null = null;
    let snappedPipeEnd: 'start' | 'end' | null = null;
    let snapTargetNodeUid: string = uid;
    let snapTargetPortId: string | undefined = movingNode.ports[0]?.id;
    let snapTargetIns: number = movingNode.ports[0]?.insertionDepthMm ?? 0;
    let bestDist = 80;

    const baseDx = position[0] - movingNode.position[0];
    const baseDy = position[1] - movingNode.position[1];
    const baseDz = position[2] - movingNode.position[2];

    if (allowSnap) {
      // 1) Jeder Knoten in der bewegten Gruppe -> an externes offenes Rohrende
      for (const gUid of groupNodes) {
        const gNode = state.nodes.find((n) => n.uid === gUid);
        if (!gNode) continue;
        const testPos: [number, number, number] = [gNode.position[0] + baseDx, gNode.position[1] + baseDy, gNode.position[2] + baseDz];
        for (const p of state.pipes) {
          if (groupPipes.has(p.uid)) continue;
          const distStart = Math.hypot(testPos[0] - p.startPos[0], testPos[1] - p.startPos[1], testPos[2] - p.startPos[2]);
          if (!p.startNodeUid && distStart < bestDist) {
            bestDist = distStart;
            snappedPos = [
              movingNode.position[0] + (p.startPos[0] - gNode.position[0]),
              movingNode.position[1] + (p.startPos[1] - gNode.position[1]),
              movingNode.position[2] + (p.startPos[2] - gNode.position[2]),
            ];
            snappedPipeUid = p.uid;
            snappedPipeEnd = 'start';
            snapTargetNodeUid = gUid;
            snapTargetPortId = gNode.ports[0]?.id;
            snapTargetIns = gNode.ports[0]?.insertionDepthMm ?? 0;
          }
          const distEnd = Math.hypot(testPos[0] - p.endPos[0], testPos[1] - p.endPos[1], testPos[2] - p.endPos[2]);
          if (!p.endNodeUid && distEnd < bestDist) {
            bestDist = distEnd;
            snappedPos = [
              movingNode.position[0] + (p.endPos[0] - gNode.position[0]),
              movingNode.position[1] + (p.endPos[1] - gNode.position[1]),
              movingNode.position[2] + (p.endPos[2] - gNode.position[2]),
            ];
            snappedPipeUid = p.uid;
            snappedPipeEnd = 'end';
            snapTargetNodeUid = gUid;
            snapTargetPortId = gNode.ports[0]?.id;
            snapTargetIns = gNode.ports[0]?.insertionDepthMm ?? 0;
          }
        }
      }

      // 2) Offene Rohrenden innerhalb der bewegten Gruppe -> an externen Verbinder-Port
      for (const pUid of groupPipes) {
        const gp = state.pipes.find((p) => p.uid === pUid);
        if (!gp) continue;
        for (const extNode of state.nodes) {
          if (groupNodes.has(extNode.uid)) continue;
          for (const port of extNode.ports) {
            const wp = getWorldPort(extNode, port);
            if (!gp.startNodeUid) {
              const testStart: [number, number, number] = [gp.startPos[0] + baseDx, gp.startPos[1] + baseDy, gp.startPos[2] + baseDz];
              const d = Math.hypot(testStart[0] - wp.pos[0], testStart[1] - wp.pos[1], testStart[2] - wp.pos[2]);
              if (d < bestDist) {
                bestDist = d;
                snappedPos = [
                  movingNode.position[0] + (wp.pos[0] - gp.startPos[0]),
                  movingNode.position[1] + (wp.pos[1] - gp.startPos[1]),
                  movingNode.position[2] + (wp.pos[2] - gp.startPos[2]),
                ];
                snappedPipeUid = gp.uid;
                snappedPipeEnd = 'start';
                snapTargetNodeUid = extNode.uid;
                snapTargetPortId = port.id;
                snapTargetIns = port.insertionDepthMm;
              }
            }
            if (!gp.endNodeUid) {
              const testEnd: [number, number, number] = [gp.endPos[0] + baseDx, gp.endPos[1] + baseDy, gp.endPos[2] + baseDz];
              const d = Math.hypot(testEnd[0] - wp.pos[0], testEnd[1] - wp.pos[1], testEnd[2] - wp.pos[2]);
              if (d < bestDist) {
                bestDist = d;
                snappedPos = [
                  movingNode.position[0] + (wp.pos[0] - gp.endPos[0]),
                  movingNode.position[1] + (wp.pos[1] - gp.endPos[1]),
                  movingNode.position[2] + (wp.pos[2] - gp.endPos[2]),
                ];
                snappedPipeUid = gp.uid;
                snappedPipeEnd = 'end';
                snapTargetNodeUid = extNode.uid;
                snapTargetPortId = port.id;
                snapTargetIns = port.insertionDepthMm;
              }
            }
          }
        }
      }
    }

    const oldPos = movingNode.position;
    const dx = snappedPos[0] - oldPos[0];
    const dy = snappedPos[1] - oldPos[1];
    const dz = snappedPos[2] - oldPos[2];

    set((s) => ({
      nodes: s.nodes.map((n) => {
        if (!groupNodes.has(n.uid)) return n;
        return {
          ...n,
          position: [n.position[0] + dx, Math.max(0, n.position[1] + dy), n.position[2] + dz],
        };
      }),
      pipes: s.pipes.map((p) => {
        let next = { ...p };
        if (groupPipes.has(p.uid)) {
          next.startPos = [p.startPos[0] + dx, Math.max(0, p.startPos[1] + dy), p.startPos[2] + dz];
          next.endPos = [p.endPos[0] + dx, Math.max(0, p.endPos[1] + dy), p.endPos[2] + dz];
        } else {
          if (p.startNodeUid && groupNodes.has(p.startNodeUid) && p.startLocked === false) {
            next.startNodeUid = undefined;
            next.startPortId = undefined;
            next.startInsertionMm = 0;
          }
          if (p.endNodeUid && groupNodes.has(p.endNodeUid) && p.endLocked === false) {
            next.endNodeUid = undefined;
            next.endPortId = undefined;
            next.endInsertionMm = 0;
          }
        }
        if (snappedPipeUid === p.uid && snapTargetPortId) {
          if (snappedPipeEnd === 'start') {
            next.startNodeUid = snapTargetNodeUid;
            next.startPortId = snapTargetPortId;
            next.startInsertionMm = snapTargetIns;
            next.startLocked = true;
          } else if (snappedPipeEnd === 'end') {
            next.endNodeUid = snapTargetNodeUid;
            next.endPortId = snapTargetPortId;
            next.endInsertionMm = snapTargetIns;
            next.endLocked = true;
          }
        }
        return next;
      }),
    }));

    return snappedPipeUid ? { snappedTo: snappedPipeUid } : {};
  },

  movePipe: (uid, delta, allowSnap = true) =>
    set((s) => {
      const targetPipe = s.pipes.find((p) => p.uid === uid);
      if (!targetPipe) return s;

      const dx = Math.round(delta[0] / 10) * 10;
      const dy = Math.round(delta[1] / 10) * 10;
      const dz = Math.round(delta[2] / 10) * 10;

      const seedNodes: string[] = [];
      if (targetPipe.startNodeUid && targetPipe.startLocked !== false) seedNodes.push(targetPipe.startNodeUid);
      if (targetPipe.endNodeUid && targetPipe.endLocked !== false) seedNodes.push(targetPipe.endNodeUid);

      const { nodeUids: groupNodes, pipeUids: groupPipes } = collectLockedGroup(seedNodes, s.pipes);
      groupPipes.add(uid);

      const nextNodes = s.nodes.map((n) => {
        if (!groupNodes.has(n.uid)) return n;
        return {
          ...n,
          position: [n.position[0] + dx, Math.max(0, n.position[1] + dy), n.position[2] + dz] as [number, number, number],
        };
      });

      const startIsLocked = Boolean(targetPipe.startNodeUid && targetPipe.startLocked !== false);
      const endIsLocked = Boolean(targetPipe.endNodeUid && targetPipe.endLocked !== false);

      let newStart: [number, number, number] = [
        targetPipe.startPos[0] + dx,
        Math.max(0, targetPipe.startPos[1] + dy),
        targetPipe.startPos[2] + dz,
      ];
      let newEnd: [number, number, number] = [
        targetPipe.endPos[0] + dx,
        Math.max(0, targetPipe.endPos[1] + dy),
        targetPipe.endPos[2] + dz,
      ];

      let startNodeUid = startIsLocked ? targetPipe.startNodeUid : undefined;
      let startPortId = startIsLocked ? targetPipe.startPortId : undefined;
      let startIns = startIsLocked ? targetPipe.startInsertionMm : 0;
      let startLocked = startIsLocked;

      let endNodeUid = endIsLocked ? targetPipe.endNodeUid : undefined;
      let endPortId = endIsLocked ? targetPipe.endPortId : undefined;
      let endIns = endIsLocked ? targetPipe.endInsertionMm : 0;
      let endLocked = endIsLocked;

      if (allowSnap && !startIsLocked) {
        let bestDist = 80;
        let snapShift: [number, number, number] | null = null;
        for (const n of nextNodes) {
          for (const port of n.ports) {
            const wp = getWorldPort(n, port);
            const dist = Math.hypot(newStart[0] - wp.pos[0], newStart[1] - wp.pos[1], newStart[2] - wp.pos[2]);
            if (dist < bestDist) {
              bestDist = dist;
              snapShift = [wp.pos[0] - newStart[0], wp.pos[1] - newStart[1], wp.pos[2] - newStart[2]];
              startNodeUid = n.uid;
              startPortId = port.id;
              startIns = port.insertionDepthMm;
              startLocked = true;
            }
          }
        }
        if (snapShift) {
          newStart = [newStart[0] + snapShift[0], newStart[1] + snapShift[1], newStart[2] + snapShift[2]];
          if (allowSnap && !endIsLocked) {
            newEnd = [newEnd[0] + snapShift[0], newEnd[1] + snapShift[1], newEnd[2] + snapShift[2]];
          }
        }
      }

      if (allowSnap && !endIsLocked) {
        let bestDist = 80;
        let snapShift: [number, number, number] | null = null;
        for (const n of nextNodes) {
          if (n.uid === startNodeUid) continue;
          for (const port of n.ports) {
            const wp = getWorldPort(n, port);
            const dist = Math.hypot(newEnd[0] - wp.pos[0], newEnd[1] - wp.pos[1], newEnd[2] - wp.pos[2]);
            if (dist < bestDist) {
              bestDist = dist;
              snapShift = [wp.pos[0] - newEnd[0], wp.pos[1] - newEnd[1], wp.pos[2] - newEnd[2]];
              endNodeUid = n.uid;
              endPortId = port.id;
              endIns = port.insertionDepthMm;
              endLocked = true;
            }
          }
        }
        if (snapShift) {
          newEnd = [newEnd[0] + snapShift[0], newEnd[1] + snapShift[1], newEnd[2] + snapShift[2]];
          if (!startIsLocked && !startNodeUid) {
            newStart = [newStart[0] + snapShift[0], newStart[1] + snapShift[1], newStart[2] + snapShift[2]];
          }
        }
      }

      return {
        nodes: nextNodes,
        pipes: s.pipes.map((p) => {
          if (p.uid === uid) {
            return {
              ...p,
              startPos: newStart,
              endPos: newEnd,
              startNodeUid,
              startPortId,
              startInsertionMm: startIns,
              startLocked,
              endNodeUid,
              endPortId,
              endInsertionMm: endIns,
              endLocked,
            };
          }
          if (groupPipes.has(p.uid)) {
            return {
              ...p,
              startPos: [p.startPos[0] + dx, Math.max(0, p.startPos[1] + dy), p.startPos[2] + dz],
              endPos: [p.endPos[0] + dx, Math.max(0, p.endPos[1] + dy), p.endPos[2] + dz],
            };
          }
          return p;
        }),
      };
    }),

  togglePipeEndLock: (pipeUid, end) =>
    set((s) => ({
      pipes: s.pipes.map((p) => {
        if (p.uid !== pipeUid) return p;
        if (end === 'start') {
          return { ...p, startLocked: p.startLocked === false ? true : false };
        }
        return { ...p, endLocked: p.endLocked === false ? true : false };
      }),
    })),

  rotateNodeAxis: (uid, axis, deg) =>
    set((s) => {
      const rad = (deg * Math.PI) / 180;
      const idx = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
      const nextNodes = s.nodes.map((n) => {
        if (n.uid !== uid) return n;
        const rot: [number, number, number] = [...n.rotationEuler];
        rot[idx] = rot[idx] + rad;
        return { ...n, rotationEuler: rot };
      });
      // Aktualisiere verbundene Rohrendpunkte
      const nodeMap = new Map(nextNodes.map((n) => [n.uid, n]));
      const nextPipes = s.pipes.map((p) => {
        let updated = { ...p };
        if (p.startNodeUid && p.startPortId) {
          const n = nodeMap.get(p.startNodeUid);
          const port = n?.ports.find((pt) => pt.id === p.startPortId);
          if (n && port) updated.startPos = getWorldPort(n, port).pos;
        }
        if (p.endNodeUid && p.endPortId) {
          const n = nodeMap.get(p.endNodeUid);
          const port = n?.ports.find((pt) => pt.id === p.endPortId);
          if (n && port) updated.endPos = getWorldPort(n, port).pos;
        }
        return updated;
      });
      return { nodes: nextNodes, pipes: nextPipes };
    }),

  rotatePipeAxis: (uid, axis, deg) =>
    set((s) => {
      const target = s.pipes.find((p) => p.uid === uid);
      if (!target) return s;

      const rad = (deg * Math.PI) / 180;
      const axisVec = new THREE.Vector3(
        axis === 'x' ? 1 : 0,
        axis === 'y' ? 1 : 0,
        axis === 'z' ? 1 : 0
      );
      const q = new THREE.Quaternion().setFromAxisAngle(axisVec, rad);
      const pivot = new THREE.Vector3(
        (target.startPos[0] + target.endPos[0]) / 2,
        (target.startPos[1] + target.endPos[1]) / 2,
        (target.startPos[2] + target.endPos[2]) / 2
      );

      const rotatePt = (pt: [number, number, number]): [number, number, number] => {
        const v = new THREE.Vector3(pt[0], pt[1], pt[2]).sub(pivot).applyQuaternion(q).add(pivot);
        return [Math.round(v.x), Math.max(0, Math.round(v.y)), Math.round(v.z)];
      };

      const seedNodes: string[] = [];
      if (target.startNodeUid && target.startLocked !== false) seedNodes.push(target.startNodeUid);
      if (target.endNodeUid && target.endLocked !== false) seedNodes.push(target.endNodeUid);
      const { nodeUids: groupNodes, pipeUids: groupPipes } = collectLockedGroup(seedNodes, s.pipes);
      groupPipes.add(uid);

      return {
        nodes: s.nodes.map((n) => {
          if (!groupNodes.has(n.uid)) return n;
          const curQ = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(n.rotationEuler[0], n.rotationEuler[1], n.rotationEuler[2], 'XYZ')
          );
          const nextQ = q.clone().multiply(curQ);
          const nextEuler = new THREE.Euler().setFromQuaternion(nextQ, 'XYZ');
          return {
            ...n,
            position: rotatePt(n.position),
            rotationEuler: [nextEuler.x, nextEuler.y, nextEuler.z],
          };
        }),
        pipes: s.pipes.map((p) => {
          if (!groupPipes.has(p.uid)) return p;
          return {
            ...p,
            startPos: rotatePt(p.startPos),
            endPos: rotatePt(p.endPos),
          };
        }),
      };
    }),

  setItemColor: (uid, type, color) =>
    set((s) =>
      type === 'node'
        ? { nodes: s.nodes.map((n) => (n.uid === uid ? { ...n, color } : n)) }
        : { pipes: s.pipes.map((p) => (p.uid === uid ? { ...p, color } : p)) }
    ),

  deleteSelected: () =>
    set((s) => {
      if (!s.selectedUid) return s;
      if (s.selectedType === 'node') {
        return {
          nodes: s.nodes.filter((n) => n.uid !== s.selectedUid),
          pipes: s.pipes.filter((p) => p.startNodeUid !== s.selectedUid && p.endNodeUid !== s.selectedUid),
          selectedUid: null,
          selectedType: null,
          pendingPort: null,
        };
      }
      return {
        pipes: s.pipes.filter((p) => p.uid !== s.selectedUid),
        selectedUid: null,
        selectedType: null,
      };
    }),

  connectPorts: (a, b) => {
    if (a.nodeUid === b.nodeUid) return;
    const state = get();
    const nodeA = state.nodes.find((n) => n.uid === a.nodeUid);
    const nodeB = state.nodes.find((n) => n.uid === b.nodeUid);
    const portA = nodeA?.ports.find((p) => p.id === a.portId);
    const portB = nodeB?.ports.find((p) => p.id === b.portId);
    if (!nodeA || !nodeB || !portA || !portB) return;

    const worldA = getWorldPort(nodeA, portA);
    const worldB = getWorldPort(nodeB, portB);
    const dia = Number(portA.profileId.replace('round_', '')) || nodeA.diameterMm;

    const pipe: PipeSegment = {
      uid: nextUid('pipe'),
      profileId: portA.profileId,
      diameterMm: dia,
      startPos: worldA.pos,
      endPos: worldB.pos,
      startNodeUid: nodeA.uid,
      startPortId: portA.id,
      startLocked: true,
      endNodeUid: nodeB.uid,
      endPortId: portB.id,
      endLocked: true,
      startInsertionMm: portA.insertionDepthMm,
      endInsertionMm: portB.insertionDepthMm,
      color: state.activePipeColor,
    };

    set((s) => ({
      pipes: [...s.pipes, pipe],
      pendingPort: null,
      selectedUid: pipe.uid,
      selectedType: 'pipe',
    }));
  },

  addPipeFromPort: (from, lengthMm) => {
    const state = get();
    const node = state.nodes.find((n) => n.uid === from.nodeUid);
    const port = node?.ports.find((p) => p.id === from.portId);
    if (!node || !port) return;

    const world = getWorldPort(node, port);
    const endPos: [number, number, number] = [
      Math.round(world.pos[0] + world.dir[0] * lengthMm),
      Math.round(world.pos[1] + world.dir[1] * lengthMm),
      Math.round(world.pos[2] + world.dir[2] * lengthMm),
    ];
    const dia = Number(port.profileId.replace('round_', '')) || node.diameterMm;

    const pipe: PipeSegment = {
      uid: nextUid('pipe'),
      profileId: port.profileId,
      diameterMm: dia,
      startPos: world.pos,
      endPos,
      startNodeUid: node.uid,
      startPortId: port.id,
      startLocked: true,
      startInsertionMm: port.insertionDepthMm,
      endInsertionMm: 0,
      color: state.activePipeColor,
    };

    set((s) => ({
      pipes: [...s.pipes, pipe],
      pendingPort: null,
      selectedUid: pipe.uid,
      selectedType: 'pipe',
    }));
  },

  addFreePipe: (startPos, endPos, diameterMm) => {
    const state = get();
    const d = diameterMm ?? state.selectedDiameter;
    const pipe: PipeSegment = {
      uid: nextUid('pipe'),
      profileId: `round_${d}`,
      diameterMm: d,
      startPos,
      endPos,
      startInsertionMm: 0,
      endInsertionMm: 0,
      color: state.activePipeColor,
    };
    set((s) => ({
      pipes: [...s.pipes, pipe],
      selectedUid: pipe.uid,
      selectedType: 'pipe',
    }));
  },

  updatePipeLength: (uid, newAxisLengthMm) =>
    set((s) => {
      const target = s.pipes.find((p) => p.uid === uid);
      if (!target) return s;
      const dx = target.endPos[0] - target.startPos[0];
      const dy = target.endPos[1] - target.startPos[1];
      const dz = target.endPos[2] - target.startPos[2];
      const len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const nx = dx / len, ny = dy / len, nz = dz / len;
      const newEndPos: [number, number, number] = [
        Math.round(target.startPos[0] + nx * newAxisLengthMm),
        Math.max(0, Math.round(target.startPos[1] + ny * newAxisLengthMm)),
        Math.round(target.startPos[2] + nz * newAxisLengthMm),
      ];
      const shiftX = newEndPos[0] - target.endPos[0];
      const shiftY = newEndPos[1] - target.endPos[1];
      const shiftZ = newEndPos[2] - target.endPos[2];

      // Falls am End-Ende ein gelockter Verbinder hängt, diesen (ohne Rückkopplung über targetPipe) mitverschieben
      const endLocked = Boolean(target.endNodeUid && target.endLocked !== false);
      const otherPipes = s.pipes.filter((p) => p.uid !== uid);
      const { nodeUids: endGroupNodes, pipeUids: endGroupPipes } = endLocked && target.endNodeUid
        ? collectLockedGroup([target.endNodeUid], otherPipes)
        : { nodeUids: new Set<string>(), pipeUids: new Set<string>() };

      return {
        nodes: s.nodes.map((n) =>
          endGroupNodes.has(n.uid)
            ? { ...n, position: [n.position[0] + shiftX, Math.max(0, n.position[1] + shiftY), n.position[2] + shiftZ] }
            : n
        ),
        pipes: s.pipes.map((p) => {
          if (p.uid === uid) return { ...p, endPos: newEndPos };
          if (endGroupPipes.has(p.uid)) {
            return {
              ...p,
              startPos: [p.startPos[0] + shiftX, Math.max(0, p.startPos[1] + shiftY), p.startPos[2] + shiftZ],
              endPos: [p.endPos[0] + shiftX, Math.max(0, p.endPos[1] + shiftY), p.endPos[2] + shiftZ],
            };
          }
          return p;
        }),
      };
    }),

  loadDemoFrame: () => {
    const d = 25;
    const w = 600;
    const depth = 400;
    const h = 500;
    const itemFuss = getCatalogItem('Fuss')!;
    const itemEck3 = getCatalogItem('Eckverbinder_3fach')!;
    const vFuss = itemFuss.getVariant(d);
    const vEck3 = itemEck3.getVariant(d);

    const f1: PlacedNode = { uid: 'demo_f1', catalogId: 'Fuss', articleNumber: vFuss.articleNumber, diameterMm: d, position: [-w / 2, 0, -depth / 2], rotationEuler: [0, 0, 0], color: '#334155', stlPath: vFuss.stlPath, ports: vFuss.ports };
    const f2: PlacedNode = { uid: 'demo_f2', catalogId: 'Fuss', articleNumber: vFuss.articleNumber, diameterMm: d, position: [w / 2, 0, -depth / 2], rotationEuler: [0, 0, 0], color: '#334155', stlPath: vFuss.stlPath, ports: vFuss.ports };
    const f3: PlacedNode = { uid: 'demo_f3', catalogId: 'Fuss', articleNumber: vFuss.articleNumber, diameterMm: d, position: [-w / 2, 0, depth / 2], rotationEuler: [0, 0, 0], color: '#334155', stlPath: vFuss.stlPath, ports: vFuss.ports };
    const f4: PlacedNode = { uid: 'demo_f4', catalogId: 'Fuss', articleNumber: vFuss.articleNumber, diameterMm: d, position: [w / 2, 0, depth / 2], rotationEuler: [0, 0, 0], color: '#334155', stlPath: vFuss.stlPath, ports: vFuss.ports };

    const c1: PlacedNode = { uid: 'demo_c1', catalogId: 'Eckverbinder_3fach', articleNumber: vEck3.articleNumber, diameterMm: d, position: [-w / 2, h, -depth / 2], rotationEuler: [Math.PI, 0, 0], color: '#f97316', stlPath: vEck3.stlPath, ports: vEck3.ports };
    const c2: PlacedNode = { uid: 'demo_c2', catalogId: 'Eckverbinder_3fach', articleNumber: vEck3.articleNumber, diameterMm: d, position: [w / 2, h, -depth / 2], rotationEuler: [Math.PI, Math.PI / 2, 0], color: '#f97316', stlPath: vEck3.stlPath, ports: vEck3.ports };
    const c3: PlacedNode = { uid: 'demo_c3', catalogId: 'Eckverbinder_3fach', articleNumber: vEck3.articleNumber, diameterMm: d, position: [-w / 2, h, depth / 2], rotationEuler: [Math.PI, -Math.PI / 2, 0], color: '#f97316', stlPath: vEck3.stlPath, ports: vEck3.ports };
    const c4: PlacedNode = { uid: 'demo_c4', catalogId: 'Eckverbinder_3fach', articleNumber: vEck3.articleNumber, diameterMm: d, position: [w / 2, h, depth / 2], rotationEuler: [Math.PI, Math.PI, 0], color: '#f97316', stlPath: vEck3.stlPath, ports: vEck3.ports };

    const ins = 22;
    const mkPipe = (uid: string, a: PlacedNode, b: PlacedNode, insA = ins, insB = ins): PipeSegment => ({
      uid,
      profileId: `round_${d}`,
      diameterMm: d,
      startPos: a.position,
      endPos: b.position,
      startNodeUid: a.uid,
      endNodeUid: b.uid,
      startLocked: true,
      endLocked: true,
      startInsertionMm: insA,
      endInsertionMm: insB,
      color: '#94a3b8',
    });

    set({
      meta: { name: 'Beispiel-Tischgestell (600×400×500)', author: '', notes: 'Demo mit Ø 25 mm Rohren', createdAt: new Date().toISOString().slice(0, 10) },
      nodes: [f1, f2, f3, f4, c1, c2, c3, c4],
      pipes: [
        mkPipe('dp1', f1, c1),
        mkPipe('dp2', f2, c2),
        mkPipe('dp3', f3, c3),
        mkPipe('dp4', f4, c4),
        mkPipe('dp5', c1, c2),
        mkPipe('dp6', c3, c4),
        mkPipe('dp7', c1, c3),
        mkPipe('dp8', c2, c4),
      ],
      selectedUid: null,
      selectedType: null,
      pendingPort: null,
    });
  },

  clearProject: () => set({ nodes: [], pipes: [], selectedUid: null, selectedType: null, pendingPort: null }),

  exportProjectFile: () => {
    const s = get();
    return {
      version: 1,
      meta: s.meta,
      nodes: s.nodes,
      pipes: s.pipes,
    };
  },

  importProjectFile: (data) => {
    if (!data || data.version !== 1 || !Array.isArray(data.nodes) || !Array.isArray(data.pipes)) {
      throw new Error('Ungültiges Projektformat');
    }
    set({
      meta: data.meta ?? { name: 'Importiertes Gestell', author: '', notes: '', createdAt: new Date().toISOString().slice(0, 10) },
      nodes: data.nodes,
      pipes: data.pipes,
      selectedUid: null,
      selectedType: null,
      selectedNodeUids: [],
      selectedPipeUids: [],
      pendingPort: null,
    });
  },
}));

// Automatisches Zwischenspeichern im Browser (localStorage, kein Server)
let saveTimer: ReturnType<typeof setTimeout> | null = null;
useConfigStore.subscribe((state, prev) => {
  if (state.nodes !== prev.nodes || state.pipes !== prev.pipes || state.meta !== prev.meta) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        const payload: ProjectFile = {
          version: 1,
          meta: state.meta,
          nodes: state.nodes,
          pipes: state.pipes,
        };
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
      } catch {
        // ignore quota errors
      }
    }, 300);
  }
});
