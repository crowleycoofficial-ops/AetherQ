import React, { useEffect, useRef, useState } from 'react';
import { RotateCw, Play, Pause, ZoomIn, ZoomOut, Maximize2 } from 'lucide-react';

import { WinningModelId } from '../types';

interface PhaseSpaceCanvas3DProps {
  trajectory: [number, number, number][];
  tau: number;
  isChaotic: boolean;
  lambdaMax: number;
  winningModel: WinningModelId;
  recommendedMinM: number;
}

export const PhaseSpaceCanvas3D: React.FC<PhaseSpaceCanvas3DProps> = ({
  trajectory,
  tau,
  isChaotic,
  lambdaMax,
  winningModel,
  recommendedMinM,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [pointSize, setPointSize] = useState<number>(2.5);
  const [showTrajectoryLine, setShowTrajectoryLine] = useState<boolean>(true);
  const [zoom, setZoom] = useState<number>(1.1);

  // Rotation angles (Euler angles in radians)
  const rotRef = useRef({ rotX: 0.45, rotY: 0.65, rotZ: 0.0 });
  const isDraggingRef = useRef(false);
  const lastMousePosRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;

    const render = () => {
      // Resize handling
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      ctx.clearRect(0, 0, width, height);

      // Background subtle grid
      ctx.fillStyle = '#0a0d14';
      ctx.fillRect(0, 0, width, height);

      if (autoRotate && !isDraggingRef.current) {
        rotRef.current.rotY += 0.007;
        rotRef.current.rotX += 0.002;
      }

      const { rotX, rotY } = rotRef.current;
      const cx = width / 2;
      const cy = height / 2;
      const scale = Math.min(width, height) * 0.38 * zoom;

      // Find bounding normalization for points
      if (trajectory.length === 0) return;

      // Project 3D to 2D with camera rotation
      const cosX = Math.cos(rotX), sinX = Math.sin(rotX);
      const cosY = Math.cos(rotY), sinY = Math.sin(rotY);

      // Draw 3D Coordinate Axes
      const axisLength = 1.35;
      const axes: { label: string; vec: [number, number, number]; color: string }[] = [
        { label: `x(t)`, vec: [axisLength, 0, 0], color: '#38bdf8' },
        { label: `x(t+${tau})`, vec: [0, axisLength, 0], color: '#a855f7' },
        { label: `x(t+${2 * tau})`, vec: [0, 0, axisLength], color: '#34d399' },
      ];

      const project = (x: number, y: number, z: number) => {
        // Rotate around Y
        const x1 = x * cosY + z * sinY;
        const z1 = -x * sinY + z * cosY;
        // Rotate around X
        const y2 = y * cosX - z1 * sinX;
        const z2 = y * sinX + z1 * cosX;
        // Perspective factor
        const distance = 4.0;
        const perspective = distance / (distance + z2 * 0.6);
        return {
          px: cx + x1 * scale * perspective,
          py: cy - y2 * scale * perspective,
          pz: z2,
        };
      };

      // Draw Axes
      const origin2D = project(0, 0, 0);
      axes.forEach(({ label, vec, color }) => {
        const tip2D = project(vec[0], vec[1], vec[2]);
        ctx.beginPath();
        ctx.moveTo(origin2D.px, origin2D.py);
        ctx.lineTo(tip2D.px, tip2D.py);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Label
        ctx.fillStyle = color;
        ctx.font = '11px ui-monospace, monospace';
        ctx.fillText(label, tip2D.px + 6, tip2D.py + 4);
      });

      // Max amplitude normalization
      let maxAbs = 0.001;
      for (let i = 0; i < trajectory.length; i++) {
        const [x, y, z] = trajectory[i];
        maxAbs = Math.max(maxAbs, Math.abs(x), Math.abs(y), Math.abs(z));
      }
      const normFactor = 1.0 / maxAbs;

      // Project all points
      const projectedPoints: { px: number; py: number; pz: number; idx: number }[] = [];
      for (let i = 0; i < trajectory.length; i++) {
        const [x, y, z] = trajectory[i];
        const proj = project(x * normFactor, y * normFactor, z * normFactor);
        projectedPoints.push({ ...proj, idx: i });
      }

      // Draw continuous trajectory ribbon / line if enabled
      if (showTrajectoryLine && projectedPoints.length > 1) {
        ctx.beginPath();
        ctx.moveTo(projectedPoints[0].px, projectedPoints[0].py);
        for (let i = 1; i < projectedPoints.length; i++) {
          ctx.lineTo(projectedPoints[i].px, projectedPoints[i].py);
        }
        ctx.strokeStyle = isChaotic
          ? 'rgba(239, 68, 68, 0.22)'
          : 'rgba(56, 189, 248, 0.18)';
        ctx.lineWidth = 1.0;
        ctx.stroke();
      }

      // Sort points back-to-front (depth buffer emulation)
      projectedPoints.sort((a, b) => a.pz - b.pz);

      // Render 3D point cloud with glow and speed-dependent palette
      for (let i = 0; i < projectedPoints.length; i++) {
        const pt = projectedPoints[i];
        const pointRatio = pt.idx / projectedPoints.length;

        // Color coding
        let pointColor = '#38bdf8';
        if (isChaotic) {
          // Gradient from violet to hot orange/crimson
          const r = Math.floor(220 + 35 * Math.sin(pointRatio * Math.PI));
          const g = Math.floor(70 + 80 * pointRatio);
          const b = Math.floor(90 + 120 * (1 - pointRatio));
          pointColor = `rgb(${r}, ${g}, ${b})`;
        } else {
          // Cool cyan to electric blue
          const g = Math.floor(180 - 60 * pointRatio);
          pointColor = `rgb(56, ${g}, 248)`;
        }

        const depthAlpha = Math.max(0.25, Math.min(1.0, 0.65 + pt.pz * 0.3));
        ctx.fillStyle = pointColor;
        ctx.globalAlpha = depthAlpha;

        ctx.beginPath();
        ctx.arc(pt.px, pt.py, pointSize, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1.0;

      // Holographic corner reticle
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
      ctx.lineWidth = 1;
      const cornerSize = 14;
      // Top-left
      ctx.strokeRect(10, 10, cornerSize, cornerSize);
      // Bottom-right
      ctx.strokeRect(width - 24, height - 24, cornerSize, cornerSize);

      animationFrameId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationFrameId);
    };
  }, [trajectory, autoRotate, pointSize, showTrajectoryLine, zoom, isChaotic, tau]);

  // Mouse drag listeners for 3D rotation
  const handleMouseDown = (e: React.MouseEvent) => {
    isDraggingRef.current = true;
    lastMousePosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDraggingRef.current) return;
    const dx = e.clientX - lastMousePosRef.current.x;
    const dy = e.clientY - lastMousePosRef.current.y;
    lastMousePosRef.current = { x: e.clientX, y: e.clientY };

    rotRef.current.rotY += dx * 0.009;
    rotRef.current.rotX += dy * 0.009;
  };

  const handleMouseUp = () => {
    isDraggingRef.current = false;
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    setZoom((prev) => Math.max(0.5, Math.min(2.5, prev - e.deltaY * 0.001)));
  };

  const resetView = () => {
    rotRef.current = { rotX: 0.45, rotY: 0.65, rotZ: 0.0 };
    setZoom(1.1);
  };

  return (
    <div className="relative w-full h-full min-h-[380px] bg-slate-950 rounded-xl overflow-hidden border border-slate-800 shadow-2xl flex flex-col">
      {/* Top Overlay Badge */}
      <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2">
        <span className="px-2.5 py-1 text-xs font-mono rounded bg-slate-900/80 border border-slate-700 text-slate-300 backdrop-blur-md">
          Projection 3D Takens [m=3{recommendedMinM > 3 ? ` < m_min=${recommendedMinM}` : ''}, &tau;={tau}]
        </span>
        <span
          className={`px-2 py-0.5 text-xs font-mono font-semibold rounded backdrop-blur-md ${
            winningModel === 'M2_DETERMINISTIC_NONLINEAR'
              ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
              : winningModel === 'M1_NON_MARKOVIAN_LINEAR'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
              : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
          }`}
        >
          {winningModel === 'M2_DETERMINISTIC_NONLINEAR'
            ? 'M2 : DYNAMIQUE NON LINÉAIRE'
            : winningModel === 'M1_NON_MARKOVIAN_LINEAR'
            ? 'M1 : BAIN LINÉAIRE COLORÉ'
            : 'M0 : STOCHASTIQUE MARKOVIEN'}
        </span>
      </div>

      {/* Control Buttons */}
      <div className="absolute top-3 right-3 z-10 flex items-center space-x-1.5 bg-slate-900/80 p-1 rounded-lg border border-slate-800 backdrop-blur-md">
        <button
          onClick={() => setAutoRotate(!autoRotate)}
          className={`p-1.5 rounded transition ${
            autoRotate ? 'bg-cyan-500/20 text-cyan-400' : 'text-slate-400 hover:text-slate-200'
          }`}
          title={autoRotate ? 'Pause rotation' : 'Auto-rotation active'}
        >
          {autoRotate ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
        </button>
        <button
          onClick={() => setShowTrajectoryLine(!showTrajectoryLine)}
          className={`px-2 py-1 text-xs font-mono rounded transition ${
            showTrajectoryLine ? 'bg-indigo-500/20 text-indigo-300' : 'text-slate-400 hover:text-slate-200'
          }`}
          title="Afficher le fil d'orbite"
        >
          Fil
        </button>
        <button
          onClick={() => setZoom((z) => Math.min(2.5, z + 0.15))}
          className="p-1.5 text-slate-400 hover:text-slate-200 rounded transition"
          title="Zoom avant"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          onClick={() => setZoom((z) => Math.max(0.5, z - 0.15))}
          className="p-1.5 text-slate-400 hover:text-slate-200 rounded transition"
          title="Zoom arrière"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          onClick={resetView}
          className="p-1.5 text-slate-400 hover:text-slate-200 rounded transition"
          title="Réinitialiser l'angle de vue"
        >
          <RotateCw className="w-4 h-4" />
        </button>
      </div>

      {/* Main Interactive Canvas */}
      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
        className="w-full h-full flex-1 cursor-grab active:cursor-grabbing"
      />

      {/* Bottom Status Bar */}
      <div className="px-4 py-2 bg-slate-900/90 border-t border-slate-800 text-xs font-mono text-slate-400 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center space-x-4">
          <span>Trajectoire : {trajectory.length} points</span>
          <span>
            &lambda;<sub>max</sub> :{' '}
            <strong className={isChaotic ? 'text-rose-400' : 'text-cyan-400'}>
              {lambdaMax > 0 ? `+${lambdaMax.toFixed(4)}` : lambdaMax.toFixed(4)}
            </strong>
          </span>
        </div>
        <div className="flex items-center space-x-2">
          <span>Taille des points :</span>
          <input
            type="range"
            min="1.0"
            max="5.0"
            step="0.5"
            value={pointSize}
            onChange={(e) => setPointSize(parseFloat(e.target.value))}
            className="w-20 accent-cyan-500 cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
};
