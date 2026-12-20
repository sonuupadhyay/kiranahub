import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Pause, Play, RotateCcw } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useLanguage } from '../../hooks/useLanguage';

export interface Series3DDef {
  key: string;
  label: string;
  color: string;
}

export interface HoverInfo3D {
  x: number;
  y: number;
  title: string;
  subtitle: string;
  valueText: string;
  color: string;
}

function createRoundedSquareShape(w: number, d: number, r: number) {
  const hw = w / 2;
  const hd = d / 2;
  const rad = Math.min(r, hw * 0.45, hd * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + rad, -hd);
  shape.lineTo(hw - rad, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + rad);
  shape.lineTo(hw, hd - rad);
  shape.quadraticCurveTo(hw, hd, hw - rad, hd);
  shape.lineTo(-hw + rad, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - rad);
  shape.lineTo(-hw, -hd + rad);
  shape.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return shape;
}

function downsampleRows(rows: Record<string, unknown>[], maxBars = 16): Record<string, unknown>[] {
  if (rows.length <= maxBars) return rows;
  const step = Math.ceil(rows.length / maxBars);
  const sampled: Record<string, unknown>[] = [];
  for (let i = 0; i < rows.length; i += step) {
    const chunk = rows.slice(i, i + step);
    const merged: Record<string, unknown> = { ...chunk[chunk.length - 1] };
    for (const k of Object.keys(merged)) {
      if (typeof merged[k] === 'number') {
        merged[k] = chunk.reduce((sum, r) => sum + Number(r[k] || 0), 0);
      }
    }
    sampled.push(merged);
  }
  return sampled;
}

function disposeGroup(group: THREE.Object3D) {
  group.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (mesh.material) {
      if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
      else mesh.material.dispose();
    }
  });
}

function Chart3DViewport({
  height = 280,
  cameraPos,
  targetPos = [0, 0.9, 0],
  legendItems,
  xLabels,
  buildScene,
  depsKey,
  defaultAutoRotate = false,
  fallback2D,
}: {
  height?: number;
  cameraPos: [number, number, number];
  targetPos?: [number, number, number];
  legendItems: { label: string; color: string }[];
  xLabels?: string[];
  buildScene: (
    contentGroup: THREE.Group,
    animatedMeshes: Array<{ mesh: THREE.Object3D; targetScaleY?: number; basePos?: THREE.Vector3; popDir?: THREE.Vector3 }>
  ) => void;
  depsKey: string;
  defaultAutoRotate?: boolean;
  fallback2D?: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const { isHindi } = useLanguage();
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const animatedMeshesRef = useRef<
    Array<{ mesh: THREE.Object3D; targetScaleY?: number; basePos?: THREE.Vector3; popDir?: THREE.Vector3 }>
  >([]);
  const buildSceneRef = useRef(buildScene);
  buildSceneRef.current = buildScene;
  const startTimeRef = useRef(performance.now());
  const scheduleRenderRef = useRef<() => void>(() => {});

  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [hoverInfo, setHoverInfo] = useState<HoverInfo3D | null>(null);
  const [autoSpin, setAutoSpin] = useState(Boolean(defaultAutoRotate && !reducedMotion));
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  const autoSpinRef = useRef(autoSpin);
  autoSpinRef.current = autoSpin;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'default' });
    } catch {
      setWebglUnsupported(true);
      return;
    }

    let lastWidth = Math.max(240, el.clientWidth);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(lastWidth, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    el.replaceChildren(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglUnsupported(true);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xf8fafc);
    scene.fog = new THREE.Fog(0xf8fafc, 15, 34);

    const camera = new THREE.PerspectiveCamera(42, lastWidth / height, 0.1, 100);
    camera.position.set(...cameraPos);
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 4;
    controls.maxDistance = 18;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.target.set(...targetPos);
    controls.update();
    controlsRef.current = controls;

    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    scene.add(ambient);

    const hemi = new THREE.HemisphereLight(0xeff6ff, 0xcbd5e1, 0.55);
    scene.add(hemi);

    const dirLight = new THREE.DirectionalLight(0xffffff, 1.2);
    dirLight.position.set(6, 11, 7);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.width = 512;
    dirLight.shadow.mapSize.height = 512;
    dirLight.shadow.camera.near = 1;
    dirLight.shadow.camera.far = 30;
    const d = 7;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    dirLight.shadow.bias = -0.0005;
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    rimLight.position.set(-7, 5, -6);
    scene.add(rimLight);

    const floorGeo = new THREE.PlaneGeometry(24, 24);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.12 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.01;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(12, 12, 0xcbd5e1, 0xe2e8f0);
    grid.position.y = 0;
    scene.add(grid);

    const contentGroup = new THREE.Group();
    scene.add(contentGroup);
    contentGroupRef.current = contentGroup;

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    let hoveredMesh: THREE.Mesh | null = null;
    let isPointerInside = false;
    let isControlsChanging = false;
    let rafId = 0;
    let disposed = false;

    const resetEmissive = (m: THREE.Mesh | null) => {
      if (!m) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat && mat.emissive) mat.emissive.setHex(0x000000);
    };

    const animate = (now: number) => {
      if (disposed) return;
      rafId = 0;
      const elapsed = reducedMotion ? 1 : Math.min(1, (now - startTimeRef.current) / 550);
      const ease = 1 - Math.pow(1 - elapsed, 3);
      let needsAnotherFrame = elapsed < 1;

      for (const item of animatedMeshesRef.current) {
        if (item.targetScaleY !== undefined) {
          const targetY = Math.max(0.01, item.targetScaleY * ease);
          if (Math.abs(item.mesh.scale.y - targetY) > 0.001) {
            item.mesh.scale.y = targetY;
            needsAnotherFrame = true;
          }
        }
        if (item.basePos && item.popDir) {
          const targetOffset = item.mesh === hoveredMesh ? 0.22 : 0;
          const desired = item.basePos.clone().addScaledVector(item.popDir, targetOffset);
          if (item.mesh.position.distanceToSquared(desired) > 0.0001) {
            item.mesh.position.lerp(desired, 0.2);
            needsAnotherFrame = true;
          }
        }
      }

      const spinning = autoSpinRef.current && !isPointerInside && !reducedMotion;
      controls.autoRotate = spinning;
      controls.autoRotateSpeed = 1.4;
      const controlsMoved = controls.update();
      renderer.render(scene, camera);

      if (needsAnotherFrame || spinning || controlsMoved || isControlsChanging) {
        rafId = requestAnimationFrame(animate);
      }
    };

    const scheduleRender = () => {
      if (disposed || rafId) return;
      rafId = requestAnimationFrame(animate);
    };
    scheduleRenderRef.current = scheduleRender;

    const onPointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      isPointerInside = true;

      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(contentGroup.children, true);
      const hitMesh = hits.find((h) => Boolean((h.object as THREE.Mesh).userData?.tooltip))?.object as THREE.Mesh | undefined;

      if (hoveredMesh !== (hitMesh || null)) {
        resetEmissive(hoveredMesh);
        hoveredMesh = hitMesh || null;
        if (hoveredMesh) {
          const mat = hoveredMesh.material as THREE.MeshStandardMaterial;
          if (mat && mat.emissive) mat.emissive.setHex(0x1d4ed8);
        }
        scheduleRender();
      }

      if (hitMesh?.userData?.tooltip) {
        const tip = hitMesh.userData.tooltip as Omit<HoverInfo3D, 'x' | 'y'>;
        setHoverInfo({
          ...tip,
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
        renderer.domElement.style.cursor = 'pointer';
      } else {
        setHoverInfo((prev) => (prev === null ? null : null));
        renderer.domElement.style.cursor = 'grab';
      }
    };

    const onPointerLeave = () => {
      isPointerInside = false;
      if (hoveredMesh) {
        resetEmissive(hoveredMesh);
        hoveredMesh = null;
        scheduleRender();
      }
      setHoverInfo(null);
    };

    const onControlStart = () => {
      isControlsChanging = true;
      scheduleRender();
    };
    const onControlEnd = () => {
      isControlsChanging = false;
    };
    const onControlChange = () => {
      scheduleRender();
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);
    controls.addEventListener('change', onControlChange);

    const ro = new ResizeObserver(() => {
      if (!el || disposed) return;
      const w = Math.max(240, el.clientWidth);
      if (Math.abs(w - lastWidth) < 2) return;
      lastWidth = w;
      camera.aspect = w / height;
      camera.updateProjectionMatrix();
      renderer.setSize(w, height);
      renderer.render(scene, camera);
    });
    ro.observe(el);

    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      disposeGroup(contentGroup);
      floorGeo.dispose();
      floorMat.dispose();
      renderer.dispose();
      contentGroupRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  useEffect(() => {
    const contentGroup = contentGroupRef.current;
    if (!contentGroup) return;
    disposeGroup(contentGroup);
    contentGroup.clear();
    const animatedMeshes: Array<{
      mesh: THREE.Object3D;
      targetScaleY?: number;
      basePos?: THREE.Vector3;
      popDir?: THREE.Vector3;
    }> = [];
    buildSceneRef.current(contentGroup, animatedMeshes);
    animatedMeshesRef.current = animatedMeshes;
    startTimeRef.current = performance.now();
    scheduleRenderRef.current();
  }, [depsKey]);

  useEffect(() => {
    scheduleRenderRef.current();
  }, [autoSpin]);

  const handleResetView = () => {
    if (cameraRef.current && controlsRef.current) {
      cameraRef.current.position.set(...cameraPos);
      controlsRef.current.target.set(...targetPos);
      controlsRef.current.update();
      scheduleRenderRef.current();
    }
  };

  if (webglUnsupported) {
    if (fallback2D) {
      return (
        <div className="space-y-2">
          <div style={{ height }} className="rounded-2xl border border-slate-200/80 bg-white/95 p-2">
            {fallback2D}
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            {legendItems.map((l) => (
              <span key={l.label} className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
                <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: l.color }} />
                {l.label}
              </span>
            ))}
          </div>
        </div>
      );
    }
    return (
      <div className="h-[260px] rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-center text-xs text-slate-500 p-4 text-center">
        {isHindi
          ? 'इस ब्राउज़र में WebGL 3D रेंडरिंग उपलब्ध नहीं है। 2D दृश्य सक्रिय किया गया।'
          : 'WebGL 3D rendering is unavailable in this browser context. Switched to 2D fallback.'}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="relative rounded-2xl overflow-hidden border border-slate-200/80 bg-slate-50">
        <div ref={containerRef} style={{ height }} className="w-full select-none" />

        {/* Interactive Camera Overlay Controls */}
        <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10">
          <button
            type="button"
            onClick={() => setAutoSpin((s) => !s)}
            title={autoSpin ? (isHindi ? '3D रोटेशन रोकें' : 'Pause 3D rotation') : (isHindi ? '3D व्यू ऑटो-रोटेट करें' : 'Auto-rotate 3D view')}
            className="p-1.5 rounded-lg bg-white/90 backdrop-blur-xs border border-slate-200/80 text-slate-600 hover:text-blue-600 shadow-xs"
          >
            {autoSpin ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={handleResetView}
            title={isHindi ? '3D कैमरा रीसेट करें' : 'Reset 3D camera'}
            className="p-1.5 rounded-lg bg-white/90 backdrop-blur-xs border border-slate-200/80 text-slate-600 hover:text-blue-600 shadow-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="absolute bottom-2 left-2.5 px-2 py-0.5 rounded-md bg-white/80 backdrop-blur-xs border border-slate-200/60 text-[10px] font-semibold text-slate-500 pointer-events-none">
          {isHindi ? '3D इंटरैक्टिव • घुमाने के लिए ड्रैग करें • ज़ूम के लिए स्क्रॉल करें' : '3D Interactive • Drag to rotate • Scroll to zoom'}
        </div>

        {/* Floating WebGL Raycast Hover Tooltip */}
        {hoverInfo && (
          <div
            className="pointer-events-none absolute z-20 px-3 py-2 rounded-xl bg-slate-900/95 text-white shadow-xl text-xs min-w-[140px] border border-white/15"
            style={{
              left: Math.min(Math.max(8, hoverInfo.x + 12), 260),
              top: Math.max(8, hoverInfo.y - 54),
            }}
          >
            <div className="flex items-center gap-1.5 font-bold text-[11px] text-slate-200">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: hoverInfo.color }} />
              <span className="truncate">{hoverInfo.title}</span>
            </div>
            <p className="text-[10px] text-slate-400">{hoverInfo.subtitle}</p>
            <p className="text-sm font-black text-white mt-0.5">{hoverInfo.valueText}</p>
          </div>
        )}
      </div>

      {/* X-Axis Labels + Series Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          {legendItems.map((l) => (
            <span key={l.label} className="inline-flex items-center gap-1.5 font-semibold text-slate-600">
              <span className="w-2.5 h-2.5 rounded-xs shrink-0" style={{ backgroundColor: l.color }} />
              {l.label}
            </span>
          ))}
        </div>
        {xLabels && xLabels.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium text-slate-500">
            {xLabels.slice(0, 6).map((lbl) => (
              <span key={lbl} className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                {lbl}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export const Bar3DChart = memo(function Bar3DChart({
  data,
  xKey,
  series,
  valueFormatter,
  height = 270,
}: {
  data: Record<string, unknown>[];
  xKey: string;
  series: Series3DDef[];
  valueFormatter?: (v: number) => string;
  height?: number;
}) {
  const { isHindi } = useLanguage();
  const fmt = valueFormatter ?? ((v: number) => v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN'));
  const rows = useMemo(() => downsampleRows(data, 14), [data]);
  const maxVal = useMemo(() => {
    let m = 1;
    for (const r of rows) {
      for (const s of series) {
        const v = Number(r[s.key] || 0);
        if (v > m) m = v;
      }
    }
    return m;
  }, [rows, series]);

  const depsKey = JSON.stringify({ rows, series, isHindi });

  if (!rows.length) {
    return (
      <div className="h-[260px] rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-center text-xs text-slate-500">
        {isHindi ? 'चयनित तिथि सीमा के लिए कोई रिकॉर्ड उपलब्ध नहीं है।' : 'No records available for the selected date range.'}
      </div>
    );
  }

  return (
    <Chart3DViewport
      height={height}
      cameraPos={[4.6, 4.2, 6.2]}
      targetPos={[0, 1.1, 0]}
      depsKey={depsKey}
      legendItems={series.map((s) => ({ label: s.label, color: s.color }))}
      xLabels={rows.map((r) => String(r[xKey] || ''))}
      fallback2D={
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey={xKey} tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 10 }} />
            <Tooltip formatter={(value: number) => fmt(Number(value || 0))} />
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color} radius={[6, 6, 0, 0]} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      }
      buildScene={(group, animated) => {
        const maxBarH = 3.2;
        const barShape = createRoundedSquareShape(0.55, 0.55, 0.08);
        const unitGeo = new THREE.ExtrudeGeometry(barShape, {
          depth: 1,
          bevelEnabled: true,
          bevelThickness: 0.03,
          bevelSize: 0.03,
          bevelSegments: 2,
        });
        unitGeo.rotateX(-Math.PI / 2);

        const groupSpacing = rows.length === 1 ? 0 : Math.min(1.6, 7.2 / rows.length);
        const seriesSpacing = 0.72;

        rows.forEach((row, rIdx) => {
          const xCenter = (rIdx - (rows.length - 1) / 2) * (series.length > 1 ? Math.max(groupSpacing, series.length * 0.85) : 1.15);
          series.forEach((s, sIdx) => {
            const rawVal = Number(row[s.key] || 0);
            const targetH = Math.max(0.08, (rawVal / maxVal) * maxBarH);
            const mat = new THREE.MeshStandardMaterial({
              color: new THREE.Color(s.color),
              roughness: 0.28,
              metalness: 0.12,
            });
            const mesh = new THREE.Mesh(unitGeo.clone(), mat);
            const zOffset = (sIdx - (series.length - 1) / 2) * seriesSpacing;
            mesh.position.set(xCenter + (series.length > 1 ? zOffset * 0.75 : 0), 0, series.length > 1 ? zOffset : 0);
            mesh.scale.set(1, 0.01, 1);
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            mesh.userData.tooltip = {
              title: `${String(row[xKey] || '')}`,
              subtitle: s.label,
              valueText: fmt(rawVal),
              color: s.color,
            };
            group.add(mesh);
            animated.push({ mesh, targetScaleY: targetH });
          });
        });
      }}
    />
  );
});

export const RibbonSurface3DChart = memo(function RibbonSurface3DChart({
  data,
  xKey,
  series,
  valueFormatter,
  height = 270,
}: {
  data: Record<string, unknown>[];
  xKey: string;
  series: Series3DDef[];
  valueFormatter?: (v: number) => string;
  height?: number;
}) {
  const { isHindi } = useLanguage();
  const fmt = valueFormatter ?? ((v: number) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`);
  const rows = useMemo(() => downsampleRows(data, 18), [data]);

  // If 1 single data point exists, render grouped 3D extruded comparison columns instead of a 1-point ribbon
  if (rows.length <= 1) {
    return <Bar3DChart data={rows} xKey={xKey} series={series} valueFormatter={fmt} height={height} />;
  }

  let maxVal = 1;
  for (const r of rows) {
    for (const s of series) {
      const v = Number(r[s.key] || 0);
      if (v > maxVal) maxVal = v;
    }
  }

  const depsKey = JSON.stringify({ rows, series, isHindi });

  return (
    <Chart3DViewport
      height={height}
      cameraPos={[5.2, 4.4, 6.4]}
      targetPos={[0, 1.1, 0]}
      depsKey={depsKey}
      legendItems={series.map((s) => ({ label: s.label, color: s.color }))}
      xLabels={rows.map((r) => String(r[xKey] || ''))}
      fallback2D={
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey={xKey} tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 10 }} />
            <Tooltip formatter={(value: number) => fmt(Number(value || 0))} />
            {series.map((s) => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={s.color}
                fill={s.color}
                fillOpacity={0.22}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      }
      buildScene={(group, animated) => {
        const spanW = 6.4;
        const maxH = 3.0;
        const stepX = spanW / Math.max(1, rows.length - 1);

        series.forEach((s, sIdx) => {
          const zPos = (sIdx - (series.length - 1) / 2) * 1.1;
          const shape = new THREE.Shape();
          const startX = -spanW / 2;
          shape.moveTo(startX, 0);
          rows.forEach((r, idx) => {
            const x = startX + idx * stepX;
            const y = Math.max(0.08, (Number(r[s.key] || 0) / maxVal) * maxH);
            shape.lineTo(x, y);
          });
          shape.lineTo(startX + (rows.length - 1) * stepX, 0);
          shape.closePath();

          const geo = new THREE.ExtrudeGeometry(shape, {
            depth: 0.35,
            bevelEnabled: true,
            bevelThickness: 0.02,
            bevelSize: 0.02,
            bevelSegments: 2,
          });
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(s.color),
            roughness: 0.3,
            metalness: 0.1,
            transparent: true,
            opacity: 0.92,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.position.set(0, 0, zPos - 0.175);
          mesh.scale.set(1, 0.01, 1);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          const totalSeriesVal = rows.reduce((sum, r) => sum + Number(r[s.key] || 0), 0);
          mesh.userData.tooltip = {
            title: s.label,
            subtitle: isHindi ? `${rows.length} दिन की कुल अवधि` : `${rows.length} day window total`,
            valueText: fmt(totalSeriesVal),
            color: s.color,
          };
          group.add(mesh);
          animated.push({ mesh, targetScaleY: 1 });

          // Node spheres along ribbon ridge for individual point hover
          rows.forEach((r, idx) => {
            const val = Number(r[s.key] || 0);
            const x = startX + idx * stepX;
            const y = Math.max(0.08, (val / maxVal) * maxH);
            const dotGeo = new THREE.SphereGeometry(0.11, 16, 16);
            const dotMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(s.color), roughness: 0.2 });
            const dot = new THREE.Mesh(dotGeo, dotMat);
            dot.position.set(x, y, zPos);
            dot.userData.tooltip = {
              title: String(r[xKey] || ''),
              subtitle: s.label,
              valueText: fmt(val),
              color: s.color,
            };
            group.add(dot);
          });
        });
      }}
    />
  );
});

export const DonutPie3DChart = memo(function DonutPie3DChart({
  data,
  nameKey = 'status',
  valueKey = 'count',
  colors = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'],
  innerRadius = 1.05,
  outerRadius = 2.3,
  height = 270,
  valueFormatter,
}: {
  data: Record<string, unknown>[];
  nameKey?: string;
  valueKey?: string;
  colors?: string[];
  innerRadius?: number;
  outerRadius?: number;
  height?: number;
  valueFormatter?: (v: number) => string;
}) {
  const { isHindi } = useLanguage();
  const fmt = valueFormatter ?? ((v: number) => `${v} ${isHindi ? 'ऑर्डर' : 'orders'}`);
  const total = data.reduce((s, d) => s + Number(d[valueKey] || 0), 0);
  const depsKey = JSON.stringify({ data, innerRadius, outerRadius, isHindi });

  if (!data.length || total === 0) {
    return (
      <div className="h-[260px] rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-center text-xs text-slate-500">
        {isHindi ? 'चयनित अवधि के लिए कोई वितरण रिकॉर्ड नहीं।' : 'No distribution records for selected window.'}
      </div>
    );
  }

  return (
    <Chart3DViewport
      height={height}
      cameraPos={[0, 4.4, 4.6]}
      targetPos={[0, 0.25, 0]}
      depsKey={depsKey}
      fallback2D={
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Tooltip formatter={(value: number) => fmt(Number(value || 0))} />
            <Pie
              data={data}
              dataKey={valueKey}
              nameKey={nameKey}
              innerRadius={innerRadius > 0 ? 45 : 0}
              outerRadius={88}
              paddingAngle={2}
            >
              {data.map((_, idx) => (
                <Cell key={idx} fill={colors[idx % colors.length]} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
      }
      legendItems={data.map((d, i) => ({
        label: `${String(d[nameKey])} (${Number(d[valueKey] || 0)})`,
        color: colors[i % colors.length],
      }))}
      buildScene={(group, animated) => {
        let angle = 0;
        const gap = data.length > 1 ? 0.035 : 0;

        data.forEach((item, idx) => {
          const val = Number(item[valueKey] || 0);
          if (val <= 0) return;
          const sliceAngle = Math.max(0.08, (val / total) * Math.PI * 2 - gap);
          const startA = angle;
          const endA = angle + sliceAngle;
          angle += sliceAngle + gap;

          const shape = new THREE.Shape();
          shape.absarc(0, 0, outerRadius, startA, endA, false);
          if (innerRadius > 0) {
            shape.absarc(0, 0, innerRadius, endA, startA, true);
          } else {
            shape.lineTo(0, 0);
          }
          shape.closePath();

          const geo = new THREE.ExtrudeGeometry(shape, {
            depth: 0.58,
            bevelEnabled: true,
            bevelThickness: 0.04,
            bevelSize: 0.04,
            bevelSegments: 3,
          });
          geo.rotateX(-Math.PI / 2);

          const colorHex = colors[idx % colors.length];
          const mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(colorHex),
            roughness: 0.26,
            metalness: 0.14,
          });
          const mesh = new THREE.Mesh(geo, mat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;

          const midA = (startA + endA) / 2;
          const popDir = new THREE.Vector3(Math.cos(midA), 0.35, -Math.sin(midA)).normalize();
          const basePos = new THREE.Vector3(0, 0.06, 0);
          mesh.position.copy(basePos);
          mesh.scale.set(1, 0.01, 1);

          const pct = Math.round((val * 100) / total);
          mesh.userData.tooltip = {
            title: String(item[nameKey] || '').toUpperCase(),
            subtitle: isHindi ? `कुल का ${pct}%` : `${pct}% of total`,
            valueText: fmt(val),
            color: colorHex,
          };

          group.add(mesh);
          animated.push({ mesh, targetScaleY: 1, basePos, popDir });
        });
      }}
    />
  );
});
