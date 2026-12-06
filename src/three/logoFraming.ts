export interface LogoBounds {
  width: number;
  height: number;
  depth: number;
}

export interface LogoFramingInput {
  containerWidth: number;
  containerHeight: number;
  viewportWidth?: number;
  viewportHeight?: number;
  bounds: LogoBounds;
  fovDeg?: number;
  compact?: boolean;
  baseDistance?: number;
  baseCameraY?: number;
}

export interface LogoFramingResult {
  aspect: number;
  cameraDistance: number;
  cameraY: number;
  near: number;
  far: number;
  logoScale: number;
  shadowY: number;
  projectedFaceWidthFraction: number;
  projectedMaxWidthFraction: number;
  projectedMaxHeightFraction: number;
}

/**
 * Computes responsive PerspectiveCamera framing and safe bounds for the rotating 3D CRESCENT logo.
 * Accounts for full 360-degree Y-axis rotation so the logo stays centered, undistorted,
 * and unclipped across portrait phones, landscape phones, tablets, laptops, and large monitors.
 */
export function computeResponsiveLogoFraming(input: LogoFramingInput): LogoFramingResult {
  const {
    containerWidth,
    containerHeight,
    viewportWidth,
    bounds,
    fovDeg = 34,
    compact = false,
    baseDistance = 5.4,
    baseCameraY = 0.25,
  } = input;

  const w = Math.max(1, Number.isFinite(containerWidth) ? containerWidth : 320);
  const h = Math.max(1, Number.isFinite(containerHeight) ? containerHeight : 180);
  const aspect = Math.max(0.25, w / h);
  const vw = Math.max(1, Number.isFinite(viewportWidth) ? (viewportWidth as number) : w);

  const halfW = Math.max(0.1, bounds.width * 0.5);
  const halfH = Math.max(0.05, bounds.height * 0.5);
  const halfD = Math.max(0.02, bounds.depth * 0.5);
  const radiusXZ = Math.hypot(halfW, halfD);

  const fovRad = (fovDeg * Math.PI) / 180;
  const halfTanV = Math.tan(fovRad * 0.5);
  const halfTanH = halfTanV * aspect;

  // Target screen coverage across full 360° Y-rotation (keeps safe padding at all angles).
  const maxFillX = compact ? 0.88 : vw < 480 ? 0.88 : 0.86;
  const maxFillY = compact ? 0.88 : vw < 480 ? 0.86 : 0.9;

  // Exact tangent angle for a rotating circle of radius radiusXZ around the origin:
  // sin(alphaMax) = radiusXZ / distance => tan(alphaMax) = radiusXZ / sqrt(distance^2 - radiusXZ^2)
  const targetTanX = Math.max(0.05, maxFillX * halfTanH);
  const distHoriz = radiusXZ * Math.sqrt(1 + 1 / (targetTanX * targetTanX));

  // Worst-case vertical distance when closest corner approaches z = +radiusXZ during rotation
  const distVert = radiusXZ + halfH / Math.max(0.05, maxFillY * halfTanV);

  const cameraDistance = Math.max(baseDistance, distHoriz, distVert);
  const elevSlope = baseDistance > 0 ? baseCameraY / baseDistance : 0;
  const cameraY = cameraDistance * elevSlope;

  const near = Math.max(0.1, Number((cameraDistance - radiusXZ * 2.5).toFixed(2)));
  const far = Math.max(40, cameraDistance * 4);
  const shadowY = -Math.max(1.08, halfH + 0.16);

  const faceZ = Math.max(0.1, cameraDistance - halfD);
  const projectedFaceWidthFraction = halfW / (faceZ * halfTanH);
  const denomX = Math.sqrt(Math.max(1e-6, cameraDistance * cameraDistance - radiusXZ * radiusXZ));
  const projectedMaxWidthFraction = radiusXZ / (denomX * halfTanH);
  const projectedMaxHeightFraction = halfH / (Math.max(0.1, cameraDistance - radiusXZ) * halfTanV);

  return {
    aspect,
    cameraDistance,
    cameraY,
    near,
    far,
    logoScale: 1,
    shadowY,
    projectedFaceWidthFraction,
    projectedMaxWidthFraction,
    projectedMaxHeightFraction,
  };
}
