import * as THREE from 'three';

let cachedSoftwareGl: boolean | null = null;

/**
 * Inspects an already-created Three.js WebGLRenderer context to detect software
 * rasterizers (SwiftShader, llvmpipe, softpipe) without creating a redundant probe context.
 */
export function detectSoftwareWebGLFromRenderer(renderer: THREE.WebGLRenderer): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  try {
    const gl = renderer.getContext();
    if (!gl) {
      cachedSoftwareGl = true;
      return cachedSoftwareGl;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    cachedSoftwareGl = false;
  }
  return cachedSoftwareGl;
}

/**
 * Probes once per browser session whether WebGL2 is running on a software rasterizer
 * (SwiftShader, llvmpipe, softpipe, etc.) without churning throwaway contexts on every mount.
 */
export function isSoftwareWebGL(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  if (typeof document === 'undefined') {
    cachedSoftwareGl = true;
    return cachedSoftwareGl;
  }
  try {
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) {
      cachedSoftwareGl = true;
      return cachedSoftwareGl;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    cachedSoftwareGl = true;
  }
  return cachedSoftwareGl;
}

export interface WebGLContextGuard {
  isContextAlive: () => boolean;
  detach: () => void;
}

/**
 * Watches for WebGL context loss and ensures no shader compilation or draw calls
 * run against an invalidated/lost WebGL context.
 */
export function attachWebGLContextGuard(
  renderer: THREE.WebGLRenderer,
  onContextLost: () => void
): WebGLContextGuard {
  let lost = false;
  const canvas = renderer.domElement;

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    if (lost) return;
    lost = true;
    onContextLost();
  };

  canvas.addEventListener('webglcontextlost', handleContextLost, false);

  return {
    isContextAlive: () => {
      if (lost) return false;
      try {
        const gl = renderer.getContext();
        return Boolean(gl && !gl.isContextLost());
      } catch {
        return false;
      }
    },
    detach: () => {
      canvas.removeEventListener('webglcontextlost', handleContextLost, false);
    },
  };
}
