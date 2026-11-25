import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { Edges, Grid, Html, OrbitControls, TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { PlacedNode, PipeSegment } from '../types/system';
import { useConfigStore } from '../store/useConfigStore';
import { getPipeCutLengthMm, getWorldPort } from '../utils/geometry';
import { ViewCube } from './ViewCube';

const stlCache = new Map<string, THREE.BufferGeometry>();
const stlLoader = new STLLoader();

function useStlGeometry(path: string): THREE.BufferGeometry | null {
  const [geom, setGeom] = useState<THREE.BufferGeometry | null>(() => stlCache.get(path) ?? null);

  useEffect(() => {
    let active = true;
    if (stlCache.has(path)) {
      setGeom(stlCache.get(path)!);
      return;
    }
    stlLoader.load(
      path,
      (loaded) => {
        loaded.computeVertexNormals();
        stlCache.set(path, loaded);
        if (active) setGeom(loaded);
      },
      undefined,
      () => {
        // Fallback falls STL noch lädt/fehlt
      }
    );
    return () => {
      active = false;
    };
  }, [path]);

  return geom;
}

const CameraRig: React.FC = () => {
  const { camera } = useThree();
  const controlsRef = useRef<any>(null);
  const cameraPreset = useConfigStore((s) => s.cameraPreset);
  const cameraTick = useConfigStore((s) => s.cameraTick);

  useEffect(() => {
    if (cameraTick === 0) return;
    const dist = 950;
    const target = new THREE.Vector3(0, 180, 0);
    const posMap: Record<string, [number, number, number]> = {
      iso: [700, 560, 700],
      top: [0, dist, 0.01],
      bottom: [0, -dist, 0.01],
      front: [0, 180, dist],
      back: [0, 180, -dist],
      right: [dist, 180, 0],
      left: [-dist, 180, 0],
    };
    const [x, y, z] = posMap[cameraPreset] ?? posMap.iso;
    camera.position.set(x, y, z);
    if (controlsRef.current) {
      controlsRef.current.target.copy(target);
      controlsRef.current.update();
    }
  }, [cameraPreset, cameraTick, camera]);

  return <OrbitControls ref={controlsRef} makeDefault enableDamping dampingFactor={0.08} />;
};

const NodeMesh: React.FC<{ node: PlacedNode }> = ({ node }) => {
  const geom = useStlGeometry(node.stlPath);
  const selectedUid = useConfigStore((s) => s.selectedUid);
  const selectedType = useConfigStore((s) => s.selectedType);
  const selectedNodeUids = useConfigStore((s) => s.selectedNodeUids);
  const xrayMode = useConfigStore((s) => s.xrayMode);
  const selectItem = useConfigStore((s) => s.selectItem);
  const moveNode = useConfigStore((s) => s.moveNode);
  const pendingPort = useConfigStore((s) => s.pendingPort);
  const setPendingPort = useConfigStore((s) => s.setPendingPort);
  const connectPorts = useConfigStore((s) => s.connectPorts);

  const isSelected = (selectedType === 'node' && selectedUid === node.uid) || selectedNodeUids.includes(node.uid);
  const groupRef = useRef<THREE.Group>(null);

  const handlePortClick = (e: any, portId: string) => {
    e.stopPropagation();
    if (!pendingPort) {
      setPendingPort({ nodeUid: node.uid, portId });
      return;
    }
    if (pendingPort.nodeUid === node.uid && pendingPort.portId === portId) {
      setPendingPort(null);
      return;
    }
    connectPorts(pendingPort, { nodeUid: node.uid, portId });
  };

  const content = (
    <group
      ref={groupRef}
      position={node.position}
      rotation={node.rotationEuler}
      onClick={(e) => {
        e.stopPropagation();
        selectItem(node.uid, 'node', e.shiftKey);
      }}
    >
      {geom ? (
        <mesh geometry={geom} rotation={[-Math.PI / 2, 0, 0]} castShadow={!xrayMode} receiveShadow={!xrayMode}>
          <meshStandardMaterial
            color={node.color}
            roughness={0.45}
            metalness={0.1}
            transparent={xrayMode}
            opacity={xrayMode ? 0.16 : 1}
            depthWrite={!xrayMode}
            emissive={isSelected ? '#0284c7' : '#000000'}
            emissiveIntensity={isSelected ? 0.25 : 0}
          />
          {xrayMode && <Edges threshold={20} color={isSelected ? '#0284c7' : '#0f172a'} />}
        </mesh>
      ) : (
        <mesh>
          <sphereGeometry args={[node.diameterMm * 0.7, 16, 16]} />
          <meshStandardMaterial color={node.color} />
        </mesh>
      )}

      {/* Klickbare Snap-Ports */}
      {node.ports.map((port) => {
        const isPending = pendingPort?.nodeUid === node.uid && pendingPort?.portId === port.id;
        const px = port.localPos[0] + port.localDir[0] * (node.diameterMm * 0.75);
        const py = port.localPos[1] + port.localDir[1] * (node.diameterMm * 0.75);
        const pz = port.localPos[2] + port.localDir[2] * (node.diameterMm * 0.75);
        return (
          <mesh
            key={port.id}
            position={[px, py, pz]}
            onClick={(e) => handlePortClick(e, port.id)}
          >
            <sphereGeometry args={[Math.max(5, node.diameterMm * 0.22), 14, 14]} />
            <meshStandardMaterial
              color={isPending ? '#16a34a' : '#0284c7'}
              emissive={isPending ? '#16a34a' : '#0284c7'}
              emissiveIntensity={0.35}
            />
          </mesh>
        );
      })}
    </group>
  );

  if (isSelected && groupRef.current) {
    return (
      <>
        {content}
        <TransformControls
          object={groupRef.current}
          mode="translate"
          onObjectChange={() => {
            if (!groupRef.current) return;
            const p = groupRef.current.position;
            const nx = Math.round(p.x / 10) * 10;
            const ny = Math.max(0, Math.round(p.y / 10) * 10);
            const nz = Math.round(p.z / 10) * 10;
            if (nx !== node.position[0] || ny !== node.position[1] || nz !== node.position[2]) {
              moveNode(node.uid, [nx, ny, nz], false);
            }
          }}
          onMouseUp={() => {
            if (!groupRef.current) return;
            const p = groupRef.current.position;
            moveNode(node.uid, [
              Math.round(p.x / 10) * 10,
              Math.max(0, Math.round(p.y / 10) * 10),
              Math.round(p.z / 10) * 10,
            ], true);
          }}
        />
      </>
    );
  }

  return content;
};

const PipeMesh: React.FC<{ pipe: PipeSegment }> = ({ pipe }) => {
  const selectedUid = useConfigStore((s) => s.selectedUid);
  const selectedType = useConfigStore((s) => s.selectedType);
  const selectedPipeUids = useConfigStore((s) => s.selectedPipeUids);
  const selectItem = useConfigStore((s) => s.selectItem);
  const movePipe = useConfigStore((s) => s.movePipe);
  const togglePipeEndLock = useConfigStore((s) => s.togglePipeEndLock);
  const showDimensions = useConfigStore((s) => s.showDimensions);

  const isSelected = (selectedType === 'pipe' && selectedUid === pipe.uid) || selectedPipeUids.includes(pipe.uid);
  const groupRef = useRef<THREE.Group>(null);

  const { mid, quat, axisLen, startLockPos, endLockPos } = useMemo(() => {
    const start = new THREE.Vector3(...pipe.startPos);
    const end = new THREE.Vector3(...pipe.endPos);
    const diff = new THREE.Vector3().subVectors(end, start);
    const len = diff.length();
    const dir = len > 0.001 ? diff.clone().normalize() : new THREE.Vector3(0, 1, 0);
    const center = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);

    const offset = Math.min(42, len * 0.22);
    const sLock = start.clone().addScaledVector(dir, offset);
    const eLock = end.clone().addScaledVector(dir, -offset);

    return {
      mid: center,
      quat: q,
      axisLen: Math.max(1, Math.round(len)),
      startLockPos: [sLock.x, sLock.y, sLock.z] as [number, number, number],
      endLockPos: [eLock.x, eLock.y, eLock.z] as [number, number, number],
    };
  }, [pipe.startPos, pipe.endPos]);

  const pipeGroup = (
    <group>
      <group
        ref={groupRef}
        position={mid}
        quaternion={quat}
        onClick={(e) => {
          e.stopPropagation();
          selectItem(pipe.uid, 'pipe', e.shiftKey);
        }}
      >
        <mesh castShadow receiveShadow>
          <cylinderGeometry args={[pipe.diameterMm / 2, pipe.diameterMm / 2, axisLen, 24]} />
          <meshStandardMaterial
            color={pipe.color}
            roughness={0.32}
            metalness={0.65}
            emissive={isSelected ? '#0284c7' : '#000000'}
            emissiveIntensity={isSelected ? 0.3 : 0}
          />
        </mesh>
        {showDimensions && (
          <Html center distanceFactor={950} style={{ pointerEvents: 'none' }}>
            <div className="dim-label">
              Ø{pipe.diameterMm} · {axisLen} mm
            </div>
          </Html>
        )}
      </group>

      {/* Lock-Symbol oder offener Snap-Punkt am Start-Ende (entlang des Abgangs versetzt) */}
      {pipe.startNodeUid ? (
        <Html position={startLockPos} center distanceFactor={950}>
          <button
            className={`lock-badge ${pipe.startLocked !== false ? 'locked' : 'open'}`}
            title={pipe.startLocked !== false ? 'Abgang verbunden (Locked) – klicken zum Entsperren' : 'Abgang entsperrt (Open) – klicken zum Sperren'}
            onClick={(e) => {
              e.stopPropagation();
              togglePipeEndLock(pipe.uid, 'start');
            }}
          >
            {pipe.startLocked !== false ? '🔒' : '🔓'}
          </button>
        </Html>
      ) : (
        <mesh position={pipe.startPos}>
          <sphereGeometry args={[Math.max(6, pipe.diameterMm * 0.28), 14, 14]} />
          <meshStandardMaterial color="#f59e0b" emissive="#f59e0b" emissiveIntensity={0.4} transparent opacity={0.85} />
        </mesh>
      )}

      {/* Lock-Symbol oder offener Snap-Punkt am End-Ende (entlang des Abgangs versetzt) */}
      {pipe.endNodeUid ? (
        <Html position={endLockPos} center distanceFactor={950}>
          <button
            className={`lock-badge ${pipe.endLocked !== false ? 'locked' : 'open'}`}
            title={pipe.endLocked !== false ? 'Abgang verbunden (Locked) – klicken zum Entsperren' : 'Abgang entsperrt (Open) – klicken zum Sperren'}
            onClick={(e) => {
              e.stopPropagation();
              togglePipeEndLock(pipe.uid, 'end');
            }}
          >
            {pipe.endLocked !== false ? '🔒' : '🔓'}
          </button>
        </Html>
      ) : (
        <mesh position={pipe.endPos}>
          <sphereGeometry args={[Math.max(6, pipe.diameterMm * 0.28), 14, 14]} />
          <meshStandardMaterial color="#f59e0b" emissive="#f59e0b" emissiveIntensity={0.4} transparent opacity={0.85} />
        </mesh>
      )}
    </group>
  );

  if (isSelected && groupRef.current) {
    return (
      <>
        {pipeGroup}
        <TransformControls
          object={groupRef.current}
          mode="translate"
          onObjectChange={() => {
            if (!groupRef.current) return;
            const p = groupRef.current.position;
            const dx = Math.round((p.x - mid.x) / 10) * 10;
            const dy = Math.round((p.y - mid.y) / 10) * 10;
            const dz = Math.round((p.z - mid.z) / 10) * 10;
            if (Math.abs(dx) >= 10 || Math.abs(dy) >= 10 || Math.abs(dz) >= 10) {
              movePipe(pipe.uid, [dx, dy, dz], false);
            }
          }}
          onMouseUp={() => {
            if (!groupRef.current) return;
            const p = groupRef.current.position;
            const dx = p.x - mid.x;
            const dy = p.y - mid.y;
            const dz = p.z - mid.z;
            movePipe(pipe.uid, [dx, dy, dz], true);
          }}
        />
      </>
    );
  }

  return pipeGroup;
};

export const SceneCanvas: React.FC<{
  onCanvasReady: (canvas: HTMLCanvasElement) => void;
}> = ({ onCanvasReady }) => {
  const nodes = useConfigStore((s) => s.nodes);
  const pipes = useConfigStore((s) => s.pipes);
  const selectItem = useConfigStore((s) => s.selectItem);
  const addNode = useConfigStore((s) => s.addNode);
  const addFreePipe = useConfigStore((s) => s.addFreePipe);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<THREE.Camera | null>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/x-gestell-item');
    if (!raw || !wrapperRef.current || !cameraRef.current) return;

    const payload = JSON.parse(raw) as { kind: 'node' | 'pipe'; catalogId?: string; diameterMm?: number };
    const rect = wrapperRef.current.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );

    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cameraRef.current);
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    raycaster.ray.intersectPlane(groundPlane, hit);

    const x = Math.round(hit.x / 10) * 10;
    const z = Math.round(hit.z / 10) * 10;

    if (payload.kind === 'node' && payload.catalogId) {
      addNode(payload.catalogId, [x, 0, z]);
    } else if (payload.kind === 'pipe') {
      addFreePipe([x - 250, 20, z], [x + 250, 20, z], payload.diameterMm);
    }
  };

  return (
    <div
      ref={wrapperRef}
      className="canvas-wrapper"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <Canvas
        shadows
        gl={{ preserveDrawingBuffer: true, antialias: true }}
        camera={{ position: [700, 560, 700], fov: 45, near: 5, far: 15000 }}
        onCreated={({ gl, camera }) => {
          onCanvasReady(gl.domElement);
          cameraRef.current = camera;
        }}
        onPointerMissed={() => selectItem(null, null)}
      >
        <color attach="background" args={['#f8fafc']} />
        <ambientLight intensity={0.75} />
        <directionalLight position={[600, 1000, 500]} intensity={1.1} castShadow />
        <directionalLight position={[-500, 400, -400]} intensity={0.45} />

        <Grid
          args={[3000, 3000]}
          cellSize={50}
          cellThickness={0.6}
          cellColor="#cbd5e1"
          sectionSize={250}
          sectionThickness={1.2}
          sectionColor="#94a3b8"
          fadeDistance={2600}
          position={[0, -0.5, 0]}
        />

        {nodes.map((n) => (
          <NodeMesh key={n.uid} node={n} />
        ))}
        {pipes.map((p) => (
          <PipeMesh key={p.uid} pipe={p} />
        ))}

        <CameraRig />
      </Canvas>

      <ViewCube />
    </div>
  );
};
