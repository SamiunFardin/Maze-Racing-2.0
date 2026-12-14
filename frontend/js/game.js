/**
 * game.js
 * -------
 * Core 2D maze racing engine handling deterministic seeded maze generation,
 * 1300-level standard and night-drive campaign progression, multiplayer
 * normal and night-drive dark mazes, fixed-timestep vehicle physics,
 * collision penalties, pixel-accurate brick-wall, curb-lined road, corner,
 * and outer-maze abyss rendering with chunk caching, minimal minimap &
 * full-map views, persisted navigation/control positions, and touch/keyboard
 * input bindings.
 */

function LCG(seed) {
  let s = Math.floor(Number(seed)) || 123456;
  return function() {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

function generateDFSComplexMaze(cols, rows, seed) {
  const rng = LCG(seed);
  const gridCols = cols % 2 === 0 ? cols + 1 : cols;
  const gridRows = rows % 2 === 0 ? rows + 1 : rows;

  const grid = Array(gridRows).fill().map(() => Array(gridCols).fill(1));
  const visited = Array(gridRows).fill().map(() => Array(gridCols).fill(false));

  function getNeighbors(r, c) {
    const neighbors = [];
    const dirs = [[-2, 0], [2, 0], [0, -2], [0, 2]];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr > 0 && nr < gridRows - 1 && nc > 0 && nc < gridCols - 1 && !visited[nr][nc]) {
        neighbors.push([nr, nc, dr / 2, dc / 2]);
      }
    }
    return neighbors;
  }

  const stack = [[1, 1]];
  grid[1][1] = 0;
  visited[1][1] = true;

  while (stack.length > 0) {
    const [cr, cc] = stack[stack.length - 1];
    const neighbors = getNeighbors(cr, cc);

    if (neighbors.length > 0) {
      const idx = Math.floor(rng() * neighbors.length);
      const [nr, nc, wallR, wallC] = neighbors[idx];

      grid[cr + wallR][cc + wallC] = 0;
      grid[nr][nc] = 0;
      visited[nr][nc] = true;
      stack.push([nr, nc]);
    } else {
      stack.pop();
    }
  }

  grid[1][1] = 0; grid[1][2] = 0; grid[2][1] = 0;
  grid[gridRows - 2][gridCols - 2] = 0;
  grid[gridRows - 2][gridCols - 3] = 0;
  grid[gridRows - 3][gridCols - 2] = 0;

  return {
    grid,
    cols: gridCols,
    rows: gridRows,
    start: { x: 1, y: 1 },
    finish: { x: gridCols - 2, y: gridRows - 2 }
  };
}

/**
 * Exact 9-bit neighbor bitmask per tile (r, c):
 *  1  (1<<0): self is wall
 *  2  (1<<1): top / North
 *  4  (1<<2): bottom / South
 *  8  (1<<3): left / West
 *  16 (1<<4): right / East
 *  32 (1<<5): top-left / NW
 *  64 (1<<6): top-right / NE
 *  128(1<<7): bottom-left / SW
 *  256(1<<8): bottom-right / SE
 */
function buildMazeWallNeighborMasks(maze) {
  const rows = maze.rows;
  const cols = maze.cols;
  const grid = maze.grid;
  const masks = Array.from({ length: rows }, () => new Uint16Array(cols));

  const wallAt = (r, c) =>
    r < 0 || r >= rows || c < 0 || c >= cols || grid[r][c] === 1;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      masks[r][c] =
        (wallAt(r, c) ? 1 : 0) |
        (wallAt(r - 1, c) ? 2 : 0) |
        (wallAt(r + 1, c) ? 4 : 0) |
        (wallAt(r, c - 1) ? 8 : 0) |
        (wallAt(r, c + 1) ? 16 : 0) |
        (wallAt(r - 1, c - 1) ? 32 : 0) |
        (wallAt(r - 1, c + 1) ? 64 : 0) |
        (wallAt(r + 1, c - 1) ? 128 : 0) |
        (wallAt(r + 1, c + 1) ? 256 : 0);
    }
  }
  return masks;
}

function unpackWallMask(mask) {
  return {
    wall: (mask & 1) !== 0,
    topW: (mask & 2) !== 0,
    botW: (mask & 4) !== 0,
    leftW: (mask & 8) !== 0,
    rightW: (mask & 16) !== 0,
    tlW: (mask & 32) !== 0,
    trW: (mask & 64) !== 0,
    blW: (mask & 128) !== 0,
    brW: (mask & 256) !== 0
  };
}

function getTierGridSizeForLevel(levelNumber) {
  if (levelNumber <= 10) return 25;
  if (levelNumber <= 50) return 50;
  if (levelNumber <= 140) return 75;
  if (levelNumber <= 300) return 100;
  if (levelNumber <= 660) return 150;
  return 200;
}

function buildCampaignLevels(namePrefix, seedBase, seedStep, isNightDrive = false) {
  const levels = [];
  for (let i = 1; i <= 1300; i++) {
    const entry = {
      id: i,
      name: `${namePrefix} ${i}`,
      size: getTierGridSizeForLevel(i),
      seed: seedBase + i * seedStep
    };
    if (isNightDrive) entry.isNightDrive = true;
    levels.push(entry);
  }
  return levels;
}

const CAMPAIGN_100_LEVELS = buildCampaignLevels('Level', 1000, 37, false);
const NIGHT_DRIVE_1300_LEVELS = buildCampaignLevels('Night Level', 99999, 53, true);

const generatedMazesCache = {};
function getOrGenerateMaze(cfg) {
  const numericSize = Number(cfg.size);
  const numericSeed = Math.floor(Number(cfg.seed));
  const isNight = Boolean(cfg.isNightDrive);
  const cacheKey = `${isNight ? 'night_' : 'std_'}_${cfg.id}_${numericSize}_${numericSeed}`;
  if (!generatedMazesCache[cacheKey]) {
    const gen = generateDFSComplexMaze(numericSize, numericSize, numericSeed);
    const maze = {
      ...cfg,
      size: numericSize,
      seed: numericSeed,
      isNightDrive: isNight,
      ...gen,
      sizeLabel: `${numericSize}x${numericSize}`
    };
    maze.wallNeighborMasks = buildMazeWallNeighborMasks(maze);
    generatedMazesCache[cacheKey] = maze;
  }
  return generatedMazesCache[cacheKey];
}

let currentMaze = null;

const car = {
  x: 0,
  y: 0,
  angle: 0,
  speed: 0,
  maxSpeed: 5.0,
  accel: 0.03,
  brake: 0.04,
  friction: 0.975,
  turnSpeed: 0.025,
  width: 28,
  height: 48,
  color: '#3b82f6',
  isColliding: false
};

const carAppearance = {
  bodyStyle: 'gt',
  livery: 'dual-stripe'
};

let multiplayerGhosts = {};
let carTrailPath = [];
const inputs = { gas: false, brake: false, steerLeft: false, steerRight: false };

let gameActive = false;
let isPaused = false;
let startTime = 0;
let pausedTimeTotal = 0;
let pauseStartedAt = 0;
let elapsedTime = 0;
let animFrameId = null;
let countdownTimerId = null;

// Fixed-timestep physics accumulator (60 Hz reference step)
const FIXED_PHYSICS_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;
let lastFrameTime = 0;
let physicsAccumulator = 0;

// Daily Challenge collision penalty state (2 seconds = 2000 ms per collision)
const DAILY_COLLISION_PENALTY_MS = 2000;
let dailyCollisionCount = 0;

// Minimap bounding box for touch/click detection
let minimapRect = { x: 0, y: 76, size: 110 };

// Full Map Zoom & Pan state
let fullMapState = {
  zoom: 1.0,
  panX: 0,
  panY: 0,
  isDragging: false,
  lastX: 0,
  lastY: 0,
  initialPinchDist: null,
  initialZoom: 1.0
};

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const fullMapCanvas = document.getElementById('fullMapCanvas');
const fullMapCtx = fullMapCanvas.getContext('2d');
const TILE_SIZE = 70;
const REFERENCE_TILE_SIZE = 70;
const CHUNK_TILES = 8;

const MAZE_THEME = {
  outerVoid: '#010105',
  outerGroundBase: '#050914',
  outerGroundMid: '#03050c',
  brickBase: '#1b3358',
  brickMortar: '#09111d',
  roadAsphalt: '#18212d',
  curbBlue: '#1b4d8f',
  curbYellow: '#f5b000',
  guardrailGold: '#ffca28',
  curbAccent: '#68a9f7',
  startLight: '#3b82f6',
  finishLight: '#f59e0b'
};

let asphaltPattern = null;
let wallBrickPattern = null;

// Chunk cache keyed by `${mazeKey}|${tileSize}|${cx},${cy}`
const mazeChunkCache = new Map();
let cachedMazeSignature = '';

function getMazeCacheSignature(maze, tileSize) {
  if (!maze) return '';
  const idPart = maze.id !== undefined ? String(maze.id) : 'custom';
  const seedPart = maze.seed !== undefined ? String(maze.seed) : 'noseed';
  const modePart = maze.isNightDrive ? 'night' : 'std';
  return `${modePart}:${idPart}:${seedPart}:${maze.rows}x${maze.cols}:ts=${tileSize}`;
}

function invalidateMazeChunkCache() {
  mazeChunkCache.clear();
  cachedMazeSignature = '';
}

function ensureMazeChunkCache(maze, tileSize) {
  const sig = getMazeCacheSignature(maze, tileSize);
  if (sig !== cachedMazeSignature) {
    mazeChunkCache.clear();
    cachedMazeSignature = sig;
  }
}

function createAsphaltPattern(targetCtx = ctx) {
  const pCanvas = document.createElement('canvas');
  pCanvas.width = 140;
  pCanvas.height = 140;
  const pCtx = pCanvas.getContext('2d');

  pCtx.fillStyle = '#18212d';
  pCtx.fillRect(0, 0, 140, 140);

  let s = 4219;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };

  for (let i = 0; i < 1800; i++) {
    const gx = Math.floor(rand() * 140);
    const gy = Math.floor(rand() * 140);
    const roll = rand();
    if (roll < 0.18) {
      pCtx.fillStyle = 'rgba(195, 214, 240, 0.055)';
      pCtx.fillRect(gx, gy, 1.3, 1.3);
    } else if (roll < 0.64) {
      pCtx.fillStyle = 'rgba(5, 8, 15, 0.28)';
      pCtx.fillRect(gx, gy, 1.5, 1.5);
    } else {
      pCtx.fillStyle = 'rgba(43, 108, 184, 0.045)';
      pCtx.fillRect(gx, gy, 1.2, 1.2);
    }
  }

  for (let i = 0; i < 8; i++) {
    const px = rand() * 140;
    const py = rand() * 140;
    const rx = 10 + rand() * 16;
    const ry = 4 + rand() * 7;
    const rot = rand() * Math.PI * 2;
    const patch = pCtx.createRadialGradient(0, 0, 1, 0, 0, rx);
    patch.addColorStop(0, 'rgba(126, 148, 176, 0.045)');
    patch.addColorStop(1, 'rgba(126, 148, 176, 0)');
    pCtx.save();
    pCtx.translate(px, py);
    pCtx.rotate(rot);
    pCtx.scale(1, ry / rx);
    pCtx.fillStyle = patch;
    pCtx.beginPath();
    pCtx.arc(0, 0, rx, 0, Math.PI * 2);
    pCtx.fill();
    pCtx.restore();
  }

  return (targetCtx || ctx).createPattern(pCanvas, 'repeat');
}

function createWallBrickPattern(targetCtx = ctx) {
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 70;
  bCanvas.height = 70;
  const bCtx = bCanvas.getContext('2d');

  bCtx.fillStyle = '#09111d';
  bCtx.fillRect(0, 0, 70, 70);

  const brickShades = ['#1b3358', '#1f3b64', '#172c4d', '#234270', '#1a3154'];
  const rows = 5;
  const brickH = 70 / rows;
  const brickW = 35;
  const mortar = 2;

  let s = 9081;
  const rand = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };

  for (let r = 0; r < rows; r++) {
    const y = r * brickH;
    const shiftX = (r % 2 === 1) ? (brickW / 2) : 0;
    for (let c = -1; c <= 2; c++) {
      const x = c * brickW + shiftX;
      const bx = x + mortar / 2;
      const by = y + mortar / 2;
      const bw = brickW - mortar;
      const bh = brickH - mortar;
      const shadeIdx = Math.abs((r * 3 + c + 4) % 5);

      bCtx.fillStyle = brickShades[shadeIdx];
      bCtx.fillRect(bx, by, bw, bh);

      bCtx.fillStyle = 'rgba(147, 197, 253, 0.16)';
      bCtx.fillRect(bx, by, bw, 1.5);

      bCtx.fillStyle = 'rgba(147, 197, 253, 0.08)';
      bCtx.fillRect(bx, by, 1.2, bh);

      bCtx.fillStyle = 'rgba(4, 8, 15, 0.45)';
      bCtx.fillRect(bx, by + bh - 1.6, bw, 1.6);

      const minX = bx + 2;
      const maxX = bx + bw - 2;
      const minY = by + 2;
      const maxY = by + bh - 2;
      const spanX = Math.max(0, maxX - minX);
      const spanY = Math.max(0, maxY - minY);

      for (let g = 0; g < 10; g++) {
        const isGoldGrain = rand() > 0.5;
        const gx = minX + rand() * spanX;
        const gy = minY + rand() * spanY;
        bCtx.fillStyle = isGoldGrain ? 'rgba(255, 202, 40, 0.04)' : 'rgba(5, 9, 16, 0.25)';
        bCtx.fillRect(gx, gy, 1.3, 1.3);
      }
    }
  }

  return (targetCtx || ctx).createPattern(bCanvas, 'repeat');
}

function fillWorldPattern(context, pattern, fallbackColor, x, y, w, h, tileSize) {
  const scale = tileSize / REFERENCE_TILE_SIZE;
  context.save();
  context.lineCap = 'butt';
  context.lineJoin = 'miter';
  if (pattern && typeof pattern.setTransform === 'function' && typeof DOMMatrix !== 'undefined') {
    const m = new DOMMatrix().translate(x, y).scale(scale, scale);
    pattern.setTransform(m);
    context.fillStyle = pattern;
    context.fillRect(x, y, w, h);
  } else if (pattern) {
    context.translate(x, y);
    context.scale(scale, scale);
    context.fillStyle = pattern;
    context.fillRect(0, 0, w / scale, h / scale);
  } else {
    context.fillStyle = fallbackColor;
    context.fillRect(x, y, w, h);
  }
  context.restore();
}

function drawRoundedRectPath(context, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, Math.min(w, h) * 0.5));
  context.beginPath();
  if (typeof context.roundRect === 'function') {
    context.roundRect(x, y, w, h, radius);
  } else {
    context.moveTo(x + radius, y);
    context.arcTo(x + w, y, x + w, y + h, radius);
    context.arcTo(x + w, y + h, x, y + h, radius);
    context.arcTo(x, y + h, x, y, radius);
    context.arcTo(x, y, x + w, y, radius);
    context.closePath();
  }
}

/**
 * Pass 1 — Road Surface, Wall Shadows, Curbs, Shoulders & Centerlines
 */
function renderPass1RoadTile(context, r, c, mask, tileSize, activeAsphaltPattern) {
  const s = tileSize / REFERENCE_TILE_SIZE;
  const x = c * tileSize;
  const y = r * tileSize;
  const { wall, topW, botW, leftW, rightW, tlW, trW, blW, brW } = unpackWallMask(mask);

  fillWorldPattern(context, activeAsphaltPattern, MAZE_THEME.roadAsphalt, x, y, tileSize, tileSize, tileSize);

  if (wall) return;

  context.save();
  context.lineCap = 'butt';
  context.lineJoin = 'miter';

  const contactDepth = 12 * s;
  if (topW) {
    const grad = context.createLinearGradient(0, y, 0, y + contactDepth);
    grad.addColorStop(0, 'rgba(3, 6, 12, 0.52)');
    grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = grad;
    context.fillRect(x, y, tileSize, contactDepth);
  }
  if (botW) {
    const grad = context.createLinearGradient(0, y + tileSize, 0, y + tileSize - contactDepth);
    grad.addColorStop(0, 'rgba(3, 6, 12, 0.52)');
    grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = grad;
    context.fillRect(x, y + tileSize - contactDepth, tileSize, contactDepth);
  }
  if (leftW) {
    const grad = context.createLinearGradient(x, 0, x + contactDepth, 0);
    grad.addColorStop(0, 'rgba(3, 6, 12, 0.52)');
    grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = grad;
    context.fillRect(x, y, contactDepth, tileSize);
  }
  if (rightW) {
    const grad = context.createLinearGradient(x + tileSize, 0, x + tileSize - contactDepth, 0);
    grad.addColorStop(0, 'rgba(3, 6, 12, 0.52)');
    grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = grad;
    context.fillRect(x + tileSize - contactDepth, y, contactDepth, tileSize);
  }

  const segCount = 7;
  const segLen = tileSize / segCount;
  const curbThick = 5 * s;
  const segOverlap = 0.5 * s;

  const drawCurbEdge = (side, edgeStartX, edgeStartY) => {
    const phase = ((Math.round(edgeStartX / tileSize) + Math.round(edgeStartY / tileSize)) & 1);
    for (let i = 0; i < segCount; i++) {
      context.fillStyle = ((i + phase) % 2 === 0) ? MAZE_THEME.curbBlue : MAZE_THEME.curbYellow;
      if (side === 'top') {
        context.fillRect(x + i * segLen, y, segLen + segOverlap, curbThick);
      } else if (side === 'bottom') {
        context.fillRect(x + i * segLen, y + tileSize - curbThick, segLen + segOverlap, curbThick);
      } else if (side === 'left') {
        context.fillRect(x, y + i * segLen, curbThick, segLen + segOverlap);
      } else if (side === 'right') {
        context.fillRect(x + tileSize - curbThick, y + i * segLen, curbThick, segLen + segOverlap);
      }
    }
  };

  if (topW) drawCurbEdge('top', x, y);
  if (botW) drawCurbEdge('bottom', x, y + tileSize);
  if (leftW) drawCurbEdge('left', x, y);
  if (rightW) drawCurbEdge('right', x + tileSize, y);

  const capSize = 6 * s;
  const capRadius = 1.5 * s;
  const drawJunctionCap = (centerX, centerY, gx, gy) => {
    context.fillStyle = (((gx + gy) & 1) === 0) ? MAZE_THEME.curbBlue : MAZE_THEME.curbYellow;
    context.strokeStyle = 'rgba(7, 12, 20, 0.85)';
    context.lineWidth = 1 * s;
    drawRoundedRectPath(context, centerX - capSize / 2, centerY - capSize / 2, capSize, capSize, capRadius);
    context.fill();
    context.stroke();
  };

  if (topW && leftW) drawJunctionCap(x, y, c, r);
  if (topW && rightW) drawJunctionCap(x + tileSize, y, c + 1, r);
  if (botW && leftW) drawJunctionCap(x, y + tileSize, c, r + 1);
  if (botW && rightW) drawJunctionCap(x + tileSize, y + tileSize, c + 1, r + 1);

  const shOff = 6.5 * s;
  context.strokeStyle = 'rgba(241, 246, 252, 0.34)';
  context.lineWidth = 1.4 * s;
  context.lineCap = 'butt';
  context.lineJoin = 'miter';

  if (topW) {
    const startX = leftW ? x + shOff : x;
    const endX = rightW ? x + tileSize - shOff : x + tileSize;
    context.beginPath();
    context.moveTo(startX, y + shOff);
    context.lineTo(endX, y + shOff);
    context.stroke();
  }
  if (botW) {
    const startX = leftW ? x + shOff : x;
    const endX = rightW ? x + tileSize - shOff : x + tileSize;
    context.beginPath();
    context.moveTo(startX, y + tileSize - shOff);
    context.lineTo(endX, y + tileSize - shOff);
    context.stroke();
  }
  if (leftW) {
    const startY = topW ? y + shOff : y;
    const endY = botW ? y + tileSize - shOff : y + tileSize;
    context.beginPath();
    context.moveTo(x + shOff, startY);
    context.lineTo(x + shOff, endY);
    context.stroke();
  }
  if (rightW) {
    const startY = topW ? y + shOff : y;
    const endY = botW ? y + tileSize - shOff : y + tileSize;
    context.beginPath();
    context.moveTo(x + tileSize - shOff, startY);
    context.lineTo(x + tileSize - shOff, endY);
    context.stroke();
  }

  if (!topW && !leftW && tlW) {
    context.beginPath();
    context.arc(x, y, shOff, 0, Math.PI * 0.5, false);
    context.stroke();
  }
  if (!topW && !rightW && trW) {
    context.beginPath();
    context.arc(x + tileSize, y, shOff, Math.PI * 0.5, Math.PI, false);
    context.stroke();
  }
  if (!botW && !leftW && blW) {
    context.beginPath();
    context.arc(x, y + tileSize, shOff, Math.PI * 1.5, Math.PI * 2, false);
    context.stroke();
  }
  if (!botW && !rightW && brW) {
    context.beginPath();
    context.arc(x + tileSize, y + tileSize, shOff, Math.PI, Math.PI * 1.5, false);
    context.stroke();
  }

  const cx = x + tileSize * 0.5;
  const cy = y + tileSize * 0.5;
  const arms = [];
  if (!topW) arms.push([x + tileSize * 0.5, y, 0, -1]);
  if (!botW) arms.push([x + tileSize * 0.5, y + tileSize, 0, 1]);
  if (!leftW) arms.push([x, y + tileSize * 0.5, -1, 0]);
  if (!rightW) arms.push([x + tileSize, y + tileSize * 0.5, 1, 0]);

  if (arms.length > 0) {
    context.lineCap = 'round';
    context.lineJoin = 'round';

    context.setLineDash([]);
    context.strokeStyle = 'rgba(130, 153, 182, 0.045)';
    context.lineWidth = 24 * s;
    for (const [endX, endY] of arms) {
      context.beginPath();
      context.moveTo(cx, cy);
      context.lineTo(endX, endY);
      context.stroke();
    }

    context.setLineDash([]);
    context.strokeStyle = 'rgba(3, 7, 14, 0.27)';
    context.lineWidth = 4 * s;
    for (const offset of [-10 * s, 10 * s]) {
      for (const [endX, endY, nx, ny] of arms) {
        const ox = nx * offset;
        const oy = ny * offset;
        context.beginPath();
        context.moveTo(cx + ox, cy + oy);
        context.lineTo(endX + ox, endY + oy);
        context.stroke();
      }
    }

    const dashSpec = [9 * s, 9 * s];
    context.setLineDash(dashSpec);

    context.strokeStyle = 'rgba(3, 7, 14, 0.72)';
    context.lineWidth = 5 * s;
    for (const [endX, endY] of arms) {
      context.beginPath();
      context.moveTo(cx, cy);
      context.lineTo(endX, endY);
      context.stroke();
    }

    context.strokeStyle = 'rgba(255, 202, 40, 0.68)';
    context.lineWidth = 2.2 * s;
    for (const [endX, endY] of arms) {
      context.beginPath();
      context.moveTo(cx, cy);
      context.lineTo(endX, endY);
      context.stroke();
    }

    context.strokeStyle = 'rgba(255, 246, 210, 0.42)';
    context.lineWidth = 0.7 * s;
    for (const [endX, endY] of arms) {
      context.beginPath();
      context.moveTo(cx, cy);
      context.lineTo(endX, endY);
      context.stroke();
    }

    context.setLineDash([]);
  }

  context.restore();
}

/**
 * Pass 2 — Brick Walls, Perimeter Trim, Outer Caps & Inner Bevels (Wall Tiles Only)
 */
function renderPass2WallTile(context, r, c, mask, tileSize, activeBrickPattern) {
  const s = tileSize / REFERENCE_TILE_SIZE;
  const x = c * tileSize;
  const y = r * tileSize;
  const { wall, topW, botW, leftW, rightW, tlW, trW, blW, brW } = unpackWallMask(mask);

  if (!wall) return;

  fillWorldPattern(context, activeBrickPattern, MAZE_THEME.brickBase, x, y, tileSize, tileSize, tileSize);

  context.save();
  context.lineCap = 'butt';
  context.lineJoin = 'miter';

  const trimW = 5 * s;
  const outerEdgeW = 2 * s;

  if (!topW) {
    context.fillStyle = '#070d17';
    context.fillRect(x, y, tileSize, outerEdgeW);
    context.fillStyle = '#12243f';
    context.fillRect(x, y + outerEdgeW, tileSize, trimW);
  }
  if (!botW) {
    context.fillStyle = '#070d17';
    context.fillRect(x, y + tileSize - outerEdgeW, tileSize, outerEdgeW);
    context.fillStyle = '#12243f';
    context.fillRect(x, y + tileSize - outerEdgeW - trimW, tileSize, trimW);
  }
  if (!leftW) {
    context.fillStyle = '#070d17';
    context.fillRect(x, y, outerEdgeW, tileSize);
    context.fillStyle = '#12243f';
    context.fillRect(x + outerEdgeW, y, trimW, tileSize);
  }
  if (!rightW) {
    context.fillStyle = '#070d17';
    context.fillRect(x + tileSize - outerEdgeW, y, outerEdgeW, tileSize);
    context.fillStyle = '#12243f';
    context.fillRect(x + tileSize - outerEdgeW - trimW, y, trimW, tileSize);
  }

  context.strokeStyle = MAZE_THEME.guardrailGold;
  context.lineWidth = 1.5 * s;
  context.lineCap = 'butt';

  if (!topW) {
    const startX = leftW ? x : x + 5 * s;
    const endX = rightW ? x + tileSize : x + tileSize - 5 * s;
    context.beginPath();
    context.moveTo(startX, y + 6 * s);
    context.lineTo(endX, y + 6 * s);
    context.stroke();
  }
  if (!botW) {
    const startX = leftW ? x : x + 5 * s;
    const endX = rightW ? x + tileSize : x + tileSize - 5 * s;
    context.beginPath();
    context.moveTo(startX, y + tileSize - 6 * s);
    context.lineTo(endX, y + tileSize - 6 * s);
    context.stroke();
  }
  if (!leftW) {
    const startY = topW ? y : y + 5 * s;
    const endY = botW ? y + tileSize : y + tileSize - 5 * s;
    context.beginPath();
    context.moveTo(x + 6 * s, startY);
    context.lineTo(x + 6 * s, endY);
    context.stroke();
  }
  if (!rightW) {
    const startY = topW ? y : y + 5 * s;
    const endY = botW ? y + tileSize : y + tileSize - 5 * s;
    context.beginPath();
    context.moveTo(x + tileSize - 6 * s, startY);
    context.lineTo(x + tileSize - 6 * s, endY);
    context.stroke();
  }

  const capOuterSize = 12 * s;
  const capOuterRad = 2.5 * s;
  const capInnerSize = 3 * s;
  const capInnerRad = 0.8 * s;

  const drawOuterCap = (cornerX, cornerY) => {
    context.fillStyle = '#0d1b30';
    context.strokeStyle = '#4b91e8';
    context.lineWidth = 1.4 * s;
    drawRoundedRectPath(context, cornerX - capOuterSize / 2, cornerY - capOuterSize / 2, capOuterSize, capOuterSize, capOuterRad);
    context.fill();
    context.stroke();

    context.fillStyle = MAZE_THEME.guardrailGold;
    drawRoundedRectPath(context, cornerX - capInnerSize / 2, cornerY - capInnerSize / 2, capInnerSize, capInnerSize, capInnerRad);
    context.fill();
  };

  if (!topW && !leftW) drawOuterCap(x, y);
  if (!topW && !rightW) drawOuterCap(x + tileSize, y);
  if (!botW && !leftW) drawOuterCap(x, y + tileSize);
  if (!botW && !rightW) drawOuterCap(x + tileSize, y + tileSize);

  const bevel = 18 * s;
  const drawInnerBevel = (cornerX, cornerY, dirX, dirY) => {
    const ax = cornerX + dirX * bevel;
    const ay = cornerY;
    const bx = cornerX;
    const by = cornerY + dirY * bevel;

    context.fillStyle = '#0b1728';
    context.beginPath();
    context.moveTo(cornerX, cornerY);
    context.lineTo(ax, ay);
    context.lineTo(bx, by);
    context.closePath();
    context.fill();

    context.lineCap = 'butt';
    context.lineJoin = 'miter';

    const passes = [
      { color: '#070d17', width: 8 * s },
      { color: '#2864a8', width: 4 * s },
      { color: 'rgba(147, 197, 253, 0.8)', width: 1 * s },
      { color: '#f5b000', width: 1.5 * s }
    ];

    for (const pass of passes) {
      context.strokeStyle = pass.color;
      context.lineWidth = pass.width;
      context.beginPath();
      context.moveTo(bx, by);
      context.lineTo(ax, ay);
      context.stroke();
    }
  };

  if (topW && leftW && !tlW) drawInnerBevel(x, y, 1, 1);
  if (topW && rightW && !trW) drawInnerBevel(x + tileSize, y, -1, 1);
  if (botW && leftW && !blW) drawInnerBevel(x, y + tileSize, 1, -1);
  if (botW && rightW && !brW) drawInnerBevel(x + tileSize, y + tileSize, -1, -1);

  context.restore();
}

function renderMazePassesRange(context, maze, tileSize, r0, r1, c0, c1, activeAsphaltPattern, activeBrickPattern) {
  const minR = Math.max(0, r0);
  const maxR = Math.min(maze.rows - 1, r1);
  const minC = Math.max(0, c0);
  const maxC = Math.min(maze.cols - 1, c1);
  if (minR > maxR || minC > maxC) return;

  const masks = maze.wallNeighborMasks || buildMazeWallNeighborMasks(maze);
  maze.wallNeighborMasks = masks;

  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      renderPass1RoadTile(context, r, c, masks[r][c], tileSize, activeAsphaltPattern);
    }
  }

  for (let r = minR; r <= maxR; r++) {
    for (let c = minC; c <= maxC; c++) {
      renderPass2WallTile(context, r, c, masks[r][c], tileSize, activeBrickPattern);
    }
  }
}

function getOrBuildMazeChunk(maze, tileSize, chunkR, chunkC, activeAsphaltPattern, activeBrickPattern) {
  ensureMazeChunkCache(maze, tileSize);
  const key = `${cachedMazeSignature}|${chunkC},${chunkR}`;
  const existing = mazeChunkCache.get(key);
  if (existing) return existing;

  const startC = chunkC * CHUNK_TILES;
  const startR = chunkR * CHUNK_TILES;
  const endC = Math.min(maze.cols, startC + CHUNK_TILES);
  const endR = Math.min(maze.rows, startR + CHUNK_TILES);

  const chunkW = Math.max(1, Math.ceil((endC - startC) * tileSize));
  const chunkH = Math.max(1, Math.ceil((endR - startR) * tileSize));

  const chunkCanvas = document.createElement('canvas');
  chunkCanvas.width = chunkW;
  chunkCanvas.height = chunkH;
  const chunkCtx = chunkCanvas.getContext('2d');
  const chunkAsphalt = createAsphaltPattern(chunkCtx) || activeAsphaltPattern;
  const chunkBrick = createWallBrickPattern(chunkCtx) || activeBrickPattern;

  chunkCtx.save();
  chunkCtx.translate(-startC * tileSize, -startR * tileSize);
  renderMazePassesRange(
    chunkCtx,
    maze,
    tileSize,
    startR - 1,
    endR,
    startC - 1,
    endC,
    chunkAsphalt,
    chunkBrick
  );
  chunkCtx.restore();

  const entry = {
    canvas: chunkCanvas,
    worldX: startC * tileSize,
    worldY: startR * tileSize,
    worldW: (endC - startC) * tileSize,
    worldH: (endR - startR) * tileSize
  };
  mazeChunkCache.set(key, entry);
  return entry;
}

function drawMazeSurface(context, maze, tileSize = TILE_SIZE, offsetX = 0, offsetY = 0, bounds = null) {
  if (!maze) return;
  const activeAsphalt = asphaltPattern || createAsphaltPattern(context);
  const activeBrick = wallBrickPattern || createWallBrickPattern(context);

  const minRow = bounds ? Math.max(0, bounds.minRow) : 0;
  const maxRow = bounds ? Math.min(maze.rows - 1, bounds.maxRow) : maze.rows - 1;
  const minCol = bounds ? Math.max(0, bounds.minCol) : 0;
  const maxCol = bounds ? Math.min(maze.cols - 1, bounds.maxCol) : maze.cols - 1;
  if (minRow > maxRow || minCol > maxCol) return;

  const minChunkR = Math.floor(minRow / CHUNK_TILES);
  const maxChunkR = Math.floor(maxRow / CHUNK_TILES);
  const minChunkC = Math.floor(minCol / CHUNK_TILES);
  const maxChunkC = Math.floor(maxCol / CHUNK_TILES);

  context.save();
  context.translate(offsetX, offsetY);
  context.lineCap = 'butt';
  context.lineJoin = 'miter';

  for (let cr = minChunkR; cr <= maxChunkR; cr++) {
    for (let cc = minChunkC; cc <= maxChunkC; cc++) {
      const chunk = getOrBuildMazeChunk(maze, tileSize, cr, cc, activeAsphalt, activeBrick);
      context.drawImage(chunk.canvas, chunk.worldX, chunk.worldY, chunk.worldW, chunk.worldH);
    }
  }

  context.restore();
}

function drawOuterMazeDepth(context, offsetX, offsetY, mazeWidth, mazeHeight, tileSize = TILE_SIZE, options = {}) {
  const s = tileSize / REFERENCE_TILE_SIZE;
  const lowEffects = Boolean(options.lowEffects);
  const now = typeof options.now === 'number' ? options.now : performance.now();
  const camX = typeof options.camX === 'number' ? options.camX : (offsetX + mazeWidth * 0.5);
  const camY = typeof options.camY === 'number' ? options.camY : (offsetY + mazeHeight * 0.5);
  const viewHalfW = typeof options.viewHalfW === 'number' ? options.viewHalfW : Math.max(mazeWidth, tileSize * 12);
  const viewHalfH = typeof options.viewHalfH === 'number' ? options.viewHalfH : Math.max(mazeHeight, tileSize * 12);
  const viewRadius = Math.max(120, Math.hypot(viewHalfW, viewHalfH));

  context.save();
  context.lineCap = 'butt';
  context.lineJoin = 'miter';
  context.shadowBlur = 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;

  const voidPad = Math.max(viewRadius * 1.4, tileSize * 10);
  const vx = camX - voidPad;
  const vy = camY - voidPad;
  const vw = voidPad * 2;
  const vh = voidPad * 2;

  const radialVoid = context.createRadialGradient(camX, camY, 0, camX, camY, viewRadius);
  radialVoid.addColorStop(0, '#050914');
  radialVoid.addColorStop(0.52, '#03050c');
  radialVoid.addColorStop(1, '#010105');
  context.fillStyle = radialVoid;
  context.fillRect(vx, vy, vw, vh);

  const left = offsetX;
  const top = offsetY;
  const right = offsetX + mazeWidth;
  const bottom = offsetY + mazeHeight;

  const rimDepth = 26 * s;
  const rimDrop = 34 * s;
  const seamStep = 2 * tileSize;

  context.save();
  context.beginPath();
  context.moveTo(right, top);
  context.lineTo(right + rimDepth, top + rimDrop);
  context.lineTo(right + rimDepth, bottom + rimDrop);
  context.lineTo(right, bottom);
  context.closePath();
  context.clip();

  const rightGrad = context.createLinearGradient(right, 0, right + rimDepth, 0);
  rightGrad.addColorStop(0, '#101c30');
  rightGrad.addColorStop(1, '#02040a');
  context.fillStyle = rightGrad;
  context.fillRect(right - 1, top - 1, rimDepth + 2, mazeHeight + rimDrop + 2);

  context.strokeStyle = 'rgba(101, 151, 218, 0.13)';
  context.lineWidth = 1;
  for (let sy = top; sy <= bottom; sy += seamStep) {
    context.beginPath();
    context.moveTo(right, sy);
    context.lineTo(right + rimDepth, sy + rimDrop);
    context.stroke();
  }
  context.restore();

  context.save();
  context.beginPath();
  context.moveTo(left, bottom);
  context.lineTo(right, bottom);
  context.lineTo(right + rimDepth, bottom + rimDrop);
  context.lineTo(left + rimDepth, bottom + rimDrop);
  context.closePath();
  context.clip();

  const bottomGrad = context.createLinearGradient(0, bottom, 0, bottom + rimDrop);
  bottomGrad.addColorStop(0, '#0d192b');
  bottomGrad.addColorStop(1, '#010207');
  context.fillStyle = bottomGrad;
  context.fillRect(left - 1, bottom - 1, mazeWidth + rimDepth + 2, rimDrop + 2);

  context.strokeStyle = 'rgba(101, 151, 218, 0.1)';
  context.lineWidth = 1;
  for (let sx = left; sx <= right; sx += seamStep) {
    context.beginPath();
    context.moveTo(sx, bottom);
    context.lineTo(sx + rimDepth, bottom + rimDrop);
    context.stroke();
  }
  context.restore();

  context.save();
  context.strokeStyle = '#02040a';
  context.lineWidth = 3 * s;
  context.shadowColor = 'rgba(0, 0, 0, 0.9)';
  context.shadowBlur = lowEffects ? 14 : 24;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 34 * s;
  context.strokeRect(left, top, mazeWidth, mazeHeight);
  context.restore();

  context.save();
  context.strokeStyle = 'rgba(73, 139, 231, 0.42)';
  context.lineWidth = 2.5 * s;
  context.shadowColor = 'rgba(55, 117, 207, 0.75)';
  context.shadowBlur = lowEffects ? 9 : 26;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;
  context.strokeRect(left, top, mazeWidth, mazeHeight);
  context.restore();

  context.shadowBlur = 0;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;

  const abyssRings = [
    [18, 0.22],
    [38, 0.15],
    [68, 0.105],
    [108, 0.075],
    [162, 0.05],
    [228, 0.032],
    [310, 0.02]
  ];

  for (const [baseDist, baseAlpha] of abyssRings) {
    const dist = baseDist * s;
    const shimmer = lowEffects ? 1 : (0.88 + Math.sin(now * 0.0003 - baseDist * 0.01) * 0.12);
    context.strokeStyle = `rgba(67, 117, 191, ${(baseAlpha * shimmer).toFixed(4)})`;
    context.lineWidth = baseDist < 70 ? 2 : 1;
    context.strokeRect(left - dist, top - dist, mazeWidth + dist * 2, mazeHeight + dist * 2);
  }

  context.lineWidth = 2;

  const topRimGrad = context.createLinearGradient(left, top, right, top);
  topRimGrad.addColorStop(0, 'rgba(76, 151, 246, 0)');
  topRimGrad.addColorStop(0.5, 'rgba(76, 151, 246, 0.48)');
  topRimGrad.addColorStop(1, 'rgba(76, 151, 246, 0)');
  context.strokeStyle = topRimGrad;
  context.beginPath();
  context.moveTo(left, top);
  context.lineTo(right, top);
  context.stroke();

  const rightRimGrad = context.createLinearGradient(right, top, right, bottom);
  rightRimGrad.addColorStop(0, 'rgba(76, 151, 246, 0)');
  rightRimGrad.addColorStop(0.5, 'rgba(76, 151, 246, 0.27)');
  rightRimGrad.addColorStop(1, 'rgba(76, 151, 246, 0)');
  context.strokeStyle = rightRimGrad;
  context.beginPath();
  context.moveTo(right, top);
  context.lineTo(right, bottom);
  context.stroke();

  const bottomRimGrad = context.createLinearGradient(left, bottom, right, bottom);
  bottomRimGrad.addColorStop(0, 'rgba(76, 151, 246, 0)');
  bottomRimGrad.addColorStop(0.5, 'rgba(76, 151, 246, 0.18)');
  bottomRimGrad.addColorStop(1, 'rgba(76, 151, 246, 0)');
  context.strokeStyle = bottomRimGrad;
  context.beginPath();
  context.moveTo(left, bottom);
  context.lineTo(right, bottom);
  context.stroke();

  const leftRimGrad = context.createLinearGradient(left, top, left, bottom);
  leftRimGrad.addColorStop(0, 'rgba(76, 151, 246, 0)');
  leftRimGrad.addColorStop(0.5, 'rgba(76, 151, 246, 0.3)');
  leftRimGrad.addColorStop(1, 'rgba(76, 151, 246, 0)');
  context.strokeStyle = leftRimGrad;
  context.beginPath();
  context.moveTo(left, top);
  context.lineTo(left, bottom);
  context.stroke();

  if (!lowEffects) {
    const moteGrid = 190;
    const minGx = Math.floor((camX - viewRadius - left) / moteGrid);
    const maxGx = Math.ceil((camX + viewRadius - left) / moteGrid);
    const minGy = Math.floor((camY - viewRadius - top) / moteGrid);
    const maxGy = Math.ceil((camY + viewRadius - top) / moteGrid);

    const hash2 = (gx, gy, salt) => {
      let n = (Math.imul(gx, 374761393) + Math.imul(gy, 668265263) + Math.imul(salt, 1442695041)) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };

    for (let gy = minGy; gy <= maxGy; gy++) {
      for (let gx = minGx; gx <= maxGx; gx++) {
        const r1 = hash2(gx, gy, 1);
        const r2 = hash2(gx, gy, 2);
        const randomY = hash2(gx, gy, 3);
        const rStreak = hash2(gx, gy, 4);

        const mx = left + gx * moteGrid + r1 * moteGrid;
        const my = top + gy * moteGrid + r2 * moteGrid;

        if (mx >= left && mx <= right && my >= top && my <= bottom) continue;

        const twinkle = 0.72 + 0.28 * Math.sin(now * 0.0014 + gx * 1.7 + gy * 2.3);
        const radius = 0.7 + randomY * 1.3;
        const alpha = (0.11 + r1 * 0.12) * twinkle;

        context.fillStyle = `rgba(151, 190, 235, ${alpha.toFixed(4)})`;
        context.beginPath();
        context.arc(mx, my, radius, 0, Math.PI * 2);
        context.fill();

        if (rStreak > 0.78) {
          const streakLen = 10 + randomY * 10;
          context.strokeStyle = `rgba(114, 163, 225, ${(alpha * 0.55).toFixed(4)})`;
          context.lineWidth = 1;
          context.beginPath();
          context.moveTo(mx, my - streakLen * 0.5);
          context.lineTo(mx, my + streakLen * 0.5);
          context.stroke();
        }
      }
    }
  }

  context.restore();
}

function drawCheckeredZone(context, x, y, size, lightColor, darkColor, borderColor, cells = 6) {
  const step = size / cells;
  context.save();
  context.lineCap = 'butt';
  context.lineJoin = 'miter';
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      context.fillStyle = (r + c) % 2 === 0 ? lightColor : darkColor;
      context.fillRect(x + c * step, y + r * step, step + 0.4, step + 0.4);
    }
  }
  context.strokeStyle = borderColor;
  context.lineWidth = Math.max(2, size * 0.045);
  context.strokeRect(x + 1, y + 1, size - 2, size - 2);
  context.restore();
}

const MENU_BG_CELL_SIZE = 38;
const MENU_BG_MODAL_IDS = [
  'splash-screen',
  'modal-auth',
  'modal-menu',
  'modal-daily-menu',
  'modal-mp-size',
  'modal-waiting-room',
  'modal-profile',
  'modal-levels',
  'modal-night-levels',
  'modal-garage',
  'modal-settings',
  'modal-leaderboards',
  'modal-reward-tiers'
];
let menuBgCanvas = null;
let menuBgContext = null;
let menuBgMaze = null;
let menuBgMazeCanvas = null;
let menuBgPath = [];
let menuBgProgress = 0;
let menuBgCamera = { x: 0, y: 0 };
let menuBgAnimationFrame = null;
let menuBgLastFrame = 0;
let menuBgResizeObserver = null;
let menuBgReducedMotion = false;

function buildMenuBackgroundMaze() {
  const seed = Math.floor(Math.random() * 900000) + 100000;
  menuBgMaze = generateDFSComplexMaze(31, 31, seed);
  menuBgMaze.wallNeighborMasks = buildMazeWallNeighborMasks(menuBgMaze);

  const parent = Array.from({ length: menuBgMaze.rows }, () => Array(menuBgMaze.cols).fill(null));
  const queue = [[menuBgMaze.start.y, menuBgMaze.start.x]];
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  parent[menuBgMaze.start.y][menuBgMaze.start.x] = [-1, -1];

  for (let head = 0; head < queue.length; head++) {
    const [row, col] = queue[head];
    if (row === menuBgMaze.finish.y && col === menuBgMaze.finish.x) break;
    for (const [dr, dc] of directions) {
      const nextRow = row + dr;
      const nextCol = col + dc;
      if (
        nextRow >= 0 && nextRow < menuBgMaze.rows &&
        nextCol >= 0 && nextCol < menuBgMaze.cols &&
        menuBgMaze.grid[nextRow][nextCol] === 0 &&
        parent[nextRow][nextCol] === null
      ) {
        parent[nextRow][nextCol] = [row, col];
        queue.push([nextRow, nextCol]);
      }
    }
  }

  menuBgPath = [];
  let point = [menuBgMaze.finish.y, menuBgMaze.finish.x];
  while (point && point[0] !== -1) {
    menuBgPath.push({ x: point[1] + 0.5, y: point[0] + 0.5 });
    point = parent[point[0]][point[1]];
  }
  menuBgPath.reverse();
  menuBgProgress = 0;
  cacheMenuBackgroundMaze();
}

function cacheMenuBackgroundMaze() {
  if (!menuBgMaze) return;
  const cellSize = MENU_BG_CELL_SIZE;
  const pad = Math.round(cellSize * 5.2);
  if (!menuBgMazeCanvas) menuBgMazeCanvas = document.createElement('canvas');
  const mazeW = menuBgMaze.cols * cellSize;
  const mazeH = menuBgMaze.rows * cellSize;
  menuBgMazeCanvas.width = mazeW + pad * 2;
  menuBgMazeCanvas.height = mazeH + pad * 2;
  const cacheContext = menuBgMazeCanvas.getContext('2d');
  cacheContext.fillStyle = MAZE_THEME.outerVoid;
  cacheContext.fillRect(0, 0, menuBgMazeCanvas.width, menuBgMazeCanvas.height);
  drawOuterMazeDepth(
    cacheContext,
    pad,
    pad,
    mazeW,
    mazeH,
    cellSize,
    {
      lowEffects: true,
      camX: pad + mazeW * 0.5,
      camY: pad + mazeH * 0.5,
      viewHalfW: menuBgMazeCanvas.width * 0.5,
      viewHalfH: menuBgMazeCanvas.height * 0.5
    }
  );
  drawMazeSurface(cacheContext, menuBgMaze, cellSize, pad, pad);
  drawCheckeredZone(
    cacheContext,
    pad + menuBgMaze.start.x * cellSize,
    pad + menuBgMaze.start.y * cellSize,
    cellSize,
    'rgba(104, 169, 247, 0.55)',
    'rgba(15, 23, 42, 0.85)',
    MAZE_THEME.startLight,
    4
  );
  drawCheckeredZone(
    cacheContext,
    pad + menuBgMaze.finish.x * cellSize,
    pad + menuBgMaze.finish.y * cellSize,
    cellSize,
    'rgba(255, 202, 40, 0.78)',
    'rgba(15, 23, 42, 0.88)',
    MAZE_THEME.curbYellow,
    4
  );
}

function resizeMenuBackgroundCanvas() {
  if (!menuBgCanvas || !menuBgContext) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  menuBgCanvas.width = Math.round(window.innerWidth * ratio);
  menuBgCanvas.height = Math.round(window.innerHeight * ratio);
  menuBgCanvas.style.width = `${window.innerWidth}px`;
  menuBgCanvas.style.height = `${window.innerHeight}px`;
  menuBgContext.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function renderMenuBackgroundFrame(timestamp = 0) {
  if (!menuBgCanvas || !menuBgContext || !menuBgMazeCanvas || !menuBgPath.length) return;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const cellSize = MENU_BG_CELL_SIZE;
  const pad = Math.round(cellSize * 5.2);
  const cachedWidth = menuBgMazeCanvas.width;
  const cachedHeight = menuBgMazeCanvas.height;
  const viewOffsetX = Math.max(0, (width - cachedWidth) / 2);
  const viewOffsetY = Math.max(0, (height - cachedHeight) / 2);
  const elapsed = menuBgLastFrame ? Math.min((timestamp - menuBgLastFrame) / 1000, 0.05) : 0;
  menuBgLastFrame = timestamp;

  if (!menuBgReducedMotion) {
    menuBgProgress += elapsed * 3.2;
    if (menuBgProgress >= menuBgPath.length - 1) {
      buildMenuBackgroundMaze();
    }
  }

  const index = Math.min(Math.floor(menuBgProgress), menuBgPath.length - 2);
  const fraction = menuBgReducedMotion ? 0 : menuBgProgress - index;
  const from = menuBgPath[index];
  const to = menuBgPath[index + 1];
  const carX = pad + (from.x + (to.x - from.x) * fraction) * cellSize;
  const carY = pad + (from.y + (to.y - from.y) * fraction) * cellSize;
  const angle = Math.atan2(to.y - from.y, to.x - from.x) + Math.PI / 2;
  const targetX = Math.max(0, Math.min(cachedWidth - width, carX - width / 2));
  const targetY = Math.max(0, Math.min(cachedHeight - height, carY - height / 2));
  const cameraEase = menuBgReducedMotion ? 1 : 0.055;
  menuBgCamera.x += (targetX - menuBgCamera.x) * cameraEase;
  menuBgCamera.y += (targetY - menuBgCamera.y) * cameraEase;

  const context = menuBgContext;
  context.clearRect(0, 0, width, height);
  context.fillStyle = MAZE_THEME.outerVoid;
  context.fillRect(0, 0, width, height);

  const sourceX = Math.max(0, Math.min(cachedWidth - 1, menuBgCamera.x));
  const sourceY = Math.max(0, Math.min(cachedHeight - 1, menuBgCamera.y));
  const sourceWidth = Math.min(width, cachedWidth - sourceX);
  const sourceHeight = Math.min(height, cachedHeight - sourceY);
  if (sourceWidth > 0 && sourceHeight > 0) {
    context.drawImage(
      menuBgMazeCanvas,
      sourceX, sourceY, sourceWidth, sourceHeight,
      viewOffsetX, viewOffsetY, sourceWidth, sourceHeight
    );
  }

  const visiblePathEnd = Math.min(Math.floor(menuBgProgress), menuBgPath.length - 1);
  if (visiblePathEnd > 0) {
    context.save();
    context.beginPath();
    context.moveTo(
      pad + menuBgPath[0].x * cellSize - menuBgCamera.x + viewOffsetX,
      pad + menuBgPath[0].y * cellSize - menuBgCamera.y + viewOffsetY
    );
    for (let i = 1; i <= visiblePathEnd; i++) {
      context.lineTo(
        pad + menuBgPath[i].x * cellSize - menuBgCamera.x + viewOffsetX,
        pad + menuBgPath[i].y * cellSize - menuBgCamera.y + viewOffsetY
      );
    }
    context.lineTo(carX - menuBgCamera.x + viewOffsetX, carY - menuBgCamera.y + viewOffsetY);
    context.strokeStyle = 'rgba(104, 169, 247, 0.52)';
    context.lineWidth = 3;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.shadowColor = 'rgba(75, 145, 232, 0.65)';
    context.shadowBlur = 7;
    context.stroke();
    context.restore();
  }

  context.save();
  context.translate(carX - menuBgCamera.x + viewOffsetX, carY - menuBgCamera.y + viewOffsetY);
  context.rotate(angle);
  drawRaceCar(context, 14, 26, car.color, {
    bodyStyle: carAppearance.bodyStyle,
    livery: carAppearance.livery
  });
  context.restore();

  const vignette = context.createRadialGradient(
    width / 2, height / 2, Math.min(width, height) * 0.18,
    width / 2, height / 2, Math.max(width, height) * 0.72
  );
  vignette.addColorStop(0, 'rgba(7, 12, 20, 0)');
  vignette.addColorStop(1, 'rgba(7, 12, 20, 0.52)');
  context.fillStyle = vignette;
  context.fillRect(0, 0, width, height);
}

function syncMenuBackgroundAnimation() {
  if (!menuBgCanvas) return;
  const hasOpenOverlay = MENU_BG_MODAL_IDS.some(id => {
    const element = document.getElementById(id);
    return element && !element.classList.contains('hidden');
  });
  const shouldShow = !document.hidden && hasOpenOverlay;
  menuBgCanvas.style.display = shouldShow ? 'block' : 'none';

  if (!shouldShow) {
    if (menuBgAnimationFrame !== null) cancelAnimationFrame(menuBgAnimationFrame);
    menuBgAnimationFrame = null;
    menuBgLastFrame = 0;
    return;
  }

  if (menuBgReducedMotion) {
    if (menuBgAnimationFrame !== null) cancelAnimationFrame(menuBgAnimationFrame);
    menuBgAnimationFrame = null;
    renderMenuBackgroundFrame();
    return;
  }
  if (menuBgAnimationFrame === null) {
    menuBgLastFrame = 0;
    renderMenuBackgroundFrame();
    menuBgAnimationFrame = requestAnimationFrame(function animateMenuBackground(timestamp) {
      menuBgAnimationFrame = null;
      renderMenuBackgroundFrame(timestamp);
      if (!document.hidden && menuBgCanvas.style.display !== 'none') {
        menuBgAnimationFrame = requestAnimationFrame(animateMenuBackground);
      }
    });
  }
}

function setupMenuMazeBackground() {
  menuBgCanvas = document.getElementById('menu-maze-background');
  if (!menuBgCanvas) return;
  menuBgContext = menuBgCanvas.getContext('2d');
  menuBgReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  resizeMenuBackgroundCanvas();
  buildMenuBackgroundMaze();

  window.addEventListener('resize', () => {
    resizeMenuBackgroundCanvas();
    if (menuBgCanvas.style.display !== 'none') {
      renderMenuBackgroundFrame();
    }
  });
  document.addEventListener('visibilitychange', syncMenuBackgroundAnimation);
  window.addEventListener('pageshow', syncMenuBackgroundAnimation);
  window.addEventListener('focus', syncMenuBackgroundAnimation);
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const handleReducedMotionChange = event => {
    menuBgReducedMotion = event.matches;
    menuBgLastFrame = 0;
    syncMenuBackgroundAnimation();
  };
  if (reducedMotionQuery.addEventListener) {
    reducedMotionQuery.addEventListener('change', handleReducedMotionChange);
  } else {
    reducedMotionQuery.addListener(handleReducedMotionChange);
  }

  if (!menuBgResizeObserver) {
    menuBgResizeObserver = new MutationObserver(records => {
      const changedOverlay = records.some(record =>
        MENU_BG_MODAL_IDS.includes(record.target.id) ||
        (record.target.nodeType === Node.ELEMENT_NODE && MENU_BG_MODAL_IDS.includes(record.target.id))
      );
      if (changedOverlay || records.some(record => record.type === 'childList')) {
        syncMenuBackgroundAnimation();
      }
    });
    menuBgResizeObserver.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class']
    });
  }
  window.refreshMenuMazeBackground = syncMenuBackgroundAnimation;
  syncMenuBackgroundAnimation();
}

window.addEventListener('load', () => {
  asphaltPattern = createAsphaltPattern(ctx);
  wallBrickPattern = createWallBrickPattern(ctx);
  invalidateMazeChunkCache();
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
  setupMenuMazeBackground();
  setupControls();
  setupControlDragging();
  setupMinimapTap();
  setupFullMapGestures();
  if (typeof window.applyControlPosition === 'function') {
    window.applyControlPosition();
  }
});

function resizeCanvas() {
  const container = document.getElementById('canvas-container');
  if (container) {
    canvas.width = container.clientWidth;
    canvas.height = container.clientHeight;
  }
}

function isMultiplayerMatch() {
  return Boolean(window.currentRoomId);
}

function isDailyChallengeMatch() {
  return Boolean(currentMaze && currentMaze.isDaily);
}

function updateHUDDailyCollisions() {
  const badge = document.getElementById('hud-daily-collisions');
  const valEl = document.getElementById('hud-daily-collisions-val');
  if (!badge || !valEl) return;
  if (isDailyChallengeMatch()) {
    badge.classList.remove('hidden');
    valEl.innerText = dailyCollisionCount;
  } else {
    badge.classList.add('hidden');
  }
}

function setupMinimapTap() {
  const handleTap = (clientX, clientY) => {
    if (!gameActive || !currentMaze || currentMaze.isNightDrive) return;
    if (!document.getElementById('edit-layout-banner').classList.contains('hidden')) return;

    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;

    if (
      x >= minimapRect.x &&
      x <= minimapRect.x + minimapRect.size &&
      y >= minimapRect.y &&
      y <= minimapRect.y + minimapRect.size
    ) {
      openFullMapModal();
    }
  };

  canvas.addEventListener('click', (e) => handleTap(e.clientX, e.clientY));
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches && e.touches.length === 1) {
      handleTap(e.touches[0].clientX, e.touches[0].clientY);
    }
  }, { passive: true });
}

function openFullMapModal() {
  if (!currentMaze) return;
  resetFullMapTransform();
  openModal('modal-full-map');
  renderFullMazeMap();
}

function resetFullMapTransform() {
  fullMapState.zoom = 1.0;
  fullMapState.panX = 0;
  fullMapState.panY = 0;
  fullMapState.isDragging = false;
  fullMapState.initialPinchDist = null;
}

function setupFullMapGestures() {
  if (!fullMapCanvas) return;

  fullMapCanvas.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (e.touches.length === 1) {
      fullMapState.isDragging = true;
      fullMapState.lastX = e.touches[0].clientX;
      fullMapState.lastY = e.touches[0].clientY;
      fullMapState.initialPinchDist = null;
    } else if (e.touches.length === 2) {
      fullMapState.isDragging = false;
      fullMapState.initialPinchDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      fullMapState.initialZoom = fullMapState.zoom;
    }
  }, { passive: false });

  fullMapCanvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (e.touches.length === 1 && fullMapState.isDragging) {
      const dx = e.touches[0].clientX - fullMapState.lastX;
      const dy = e.touches[0].clientY - fullMapState.lastY;
      fullMapState.panX += dx;
      fullMapState.panY += dy;
      fullMapState.lastX = e.touches[0].clientX;
      fullMapState.lastY = e.touches[0].clientY;
      renderFullMazeMap();
    } else if (e.touches.length === 2 && fullMapState.initialPinchDist) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      const scaleFactor = dist / fullMapState.initialPinchDist;
      fullMapState.zoom = Math.max(0.5, Math.min(8.0, fullMapState.initialZoom * scaleFactor));
      renderFullMazeMap();
    }
  }, { passive: false });

  fullMapCanvas.addEventListener('touchend', () => {
    fullMapState.isDragging = false;
    fullMapState.initialPinchDist = null;
  });

  fullMapCanvas.addEventListener('mousedown', (e) => {
    fullMapState.isDragging = true;
    fullMapState.lastX = e.clientX;
    fullMapState.lastY = e.clientY;
  });

  window.addEventListener('mousemove', (e) => {
    if (!fullMapState.isDragging) return;
    const dx = e.clientX - fullMapState.lastX;
    const dy = e.clientY - fullMapState.lastY;
    fullMapState.panX += dx;
    fullMapState.panY += dy;
    fullMapState.lastX = e.clientX;
    fullMapState.lastY = e.clientY;
    renderFullMazeMap();
  });

  window.addEventListener('mouseup', () => {
    fullMapState.isDragging = false;
  });

  fullMapCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    fullMapState.zoom = Math.max(0.5, Math.min(8.0, fullMapState.zoom * factor));
    renderFullMazeMap();
  }, { passive: false });
}

function setupControls() {
  const bindPedal = (id, prop) => {
    const el = document.getElementById(id);
    if (!el) return;
    const start = (e) => { e.preventDefault(); inputs[prop] = true; el.classList.add('active'); };
    const end = (e) => { e.preventDefault(); inputs[prop] = false; el.classList.remove('active'); };
    el.addEventListener('touchstart', start); el.addEventListener('touchend', end);
    el.addEventListener('mousedown', start); el.addEventListener('mouseup', end);
  };
  bindPedal('btn-pedal-gas', 'gas');
  bindPedal('btn-pedal-brake', 'brake');

  const bindSteer = (id, dir) => {
    const el = document.getElementById(id);
    if (!el) return;
    const start = (e) => { e.preventDefault(); if (dir==='left') inputs.steerLeft = true; else inputs.steerRight = true; };
    const end = (e) => { e.preventDefault(); if (dir==='left') inputs.steerLeft = false; else inputs.steerRight = false; };
    el.addEventListener('touchstart', start); el.addEventListener('touchend', end);
    el.addEventListener('mousedown', start); el.addEventListener('mouseup', end);
  };
  bindSteer('btn-steer-left', 'left');
  bindSteer('btn-steer-right', 'right');

  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'w') inputs.gas = true;
    if (e.key === 'ArrowDown' || e.key === 's') inputs.brake = true;
    if (e.key === 'ArrowLeft' || e.key === 'a') inputs.steerLeft = true;
    if (e.key === 'ArrowRight' || e.key === 'd') inputs.steerRight = true;
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'w') inputs.gas = false;
    if (e.key === 'ArrowDown' || e.key === 's') inputs.brake = false;
    if (e.key === 'ArrowLeft' || e.key === 'a') inputs.steerLeft = false;
    if (e.key === 'ArrowRight' || e.key === 'd') inputs.steerRight = false;
  });
}

function setupControlDragging() {
  const leftWrapper = document.getElementById('ctrl-buttons-wrapper');
  const rightWrapper = document.getElementById('ctrl-pedals-wrapper');

  let activeDrag = null;
  let startX = 0, startY = 0;

  const onDragStart = (e, el) => {
    if (!document.getElementById('edit-layout-banner').classList.contains('hidden')) {
      activeDrag = el;
      const touch = e.touches ? e.touches[0] : e;
      startX = touch.clientX - el.offsetLeft;
      startY = touch.clientY - el.offsetTop;
      e.preventDefault();
    }
  };

  const onDragMove = (e) => {
    if (!activeDrag) return;
    const touch = e.touches ? e.touches[0] : e;
    const x = touch.clientX - startX;
    const y = touch.clientY - startY;
    activeDrag.style.left = `${Math.max(10, Math.min(window.innerWidth - activeDrag.offsetWidth - 10, x))}px`;
    activeDrag.style.bottom = 'auto';
    activeDrag.style.top = `${Math.max(10, Math.min(window.innerHeight - activeDrag.offsetHeight - 10, y))}px`;
  };

  const onDragEnd = () => {
    if (!activeDrag) return;
    activeDrag = null;
    if (typeof window.captureCurrentControlPositions === 'function' && typeof window.saveControlPositionToLocalStorage === 'function') {
      window.saveControlPositionToLocalStorage(window.captureCurrentControlPositions());
    }
  };

  if (leftWrapper) {
    leftWrapper.addEventListener('mousedown', (e) => onDragStart(e, leftWrapper));
    leftWrapper.addEventListener('touchstart', (e) => onDragStart(e, leftWrapper));
  }
  if (rightWrapper) {
    rightWrapper.addEventListener('mousedown', (e) => onDragStart(e, rightWrapper));
    rightWrapper.addEventListener('touchstart', (e) => onDragStart(e, rightWrapper));
  }

  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('touchmove', onDragMove);
  window.addEventListener('mouseup', onDragEnd);
  window.addEventListener('touchend', onDragEnd);
}

const GAME_TIPS = [
  "Use Pause if you need time to check the map or adjust your setup.",
  "Upgrade your car from the garage for better performance and higher top speeds!",
  "In Daily Challenge, every wall collision adds a +2.0s penalty to your final time!",
  "Larger multiplayer grids award massive doubled coin multipliers for 1st place!",
  "Tap the top-right minimap anytime to open the zoomable full maze map.",
  "Top-100 leaderboards pay out daily for Daily Challenge and weekly for Campaign levels!",
  "Feather the gas before tight corners so momentum doesn't push you into inner bevel walls.",
  "Use reverse gear briefly when wedged in a dead end instead of spinning against the curb.",
  "In Night Drive, your headlight beam cuts through the dark—watch the centerline dashes to stay on track.",
  "The minimap is disabled in Night Drive, so remember your route and check junctions carefully.",
  "Follow your blue trail on the full map to spot dead ends you have already cleared.",
  "Reposition your steering and pedal controls anytime from Pause or Settings for a more comfortable grip.",
  "Smooth steering inputs keep your speed higher through alternating blue-and-yellow curb turns.",
  "Check the grid size and coin multiplier before joining a multiplayer queue so you match your comfort level.",
  "Dead ends often branch off right after a straightaway—brake early if a corridor looks too long without turns.",
  "Consistent clean runs in Daily Challenge beat raw speed whenever wall bumps rack up +2s penalties."
];

let lastTipIndex = -1;

function getRandomTip() {
  if (!GAME_TIPS.length) return '';
  if (GAME_TIPS.length === 1) return GAME_TIPS[0];
  let idx = Math.floor(Math.random() * GAME_TIPS.length);
  if (idx === lastTipIndex) {
    idx = (idx + 1) % GAME_TIPS.length;
  }
  lastTipIndex = idx;
  return GAME_TIPS[idx];
}

function setCountdownDisplay(label) {
  const numElem = document.getElementById('countdown-number');
  if (!numElem) return;
  const text = String(label);
  numElem.textContent = text;
  numElem.style.display = 'inline-flex';
  numElem.style.alignItems = 'center';
  numElem.style.justifyContent = 'center';
  numElem.style.minWidth = text.length > 1 ? '190px' : '120px';
  numElem.style.minHeight = '96px';
  numElem.style.padding = '0 20px';
  numElem.style.fontSize = text.length > 1 ? '62px' : '76px';
  numElem.style.lineHeight = '1.02';
  numElem.style.fontWeight = '900';
  numElem.style.fontStyle = 'italic';
  numElem.style.letterSpacing = '0.03em';
  numElem.style.backgroundImage = 'linear-gradient(180deg, #ffd84d 0%, #c89b24 47%, #58667a 53%, #9aa9bd 100%)';
  numElem.style.webkitBackgroundClip = 'text';
  numElem.style.backgroundClip = 'text';
  numElem.style.color = 'transparent';
  numElem.style.webkitTextFillColor = 'transparent';
  numElem.style.filter = 'drop-shadow(0 4px 14px rgba(0, 0, 0, 0.85))';
  numElem.style.whiteSpace = 'nowrap';
  numElem.style.opacity = '1';
  numElem.style.visibility = 'visible';
  numElem.style.transform = 'scale(1.12)';
  setTimeout(() => {
    if (numElem) numElem.style.transform = 'scale(1)';
  }, 120);
}

function prepareAndStartLevel(mazeConfig) {
  if (countdownTimerId) {
    clearInterval(countdownTimerId);
    countdownTimerId = null;
  }
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  gameActive = false;
  isPaused = false;

  currentMaze = getOrGenerateMaze(mazeConfig);
  ensureMazeChunkCache(currentMaze, TILE_SIZE);

  const modeTag = currentMaze.isNightDrive ? ' • Night Drive' : '';
  document.getElementById('hud-level-title').innerText = `${currentMaze.name} (${currentMaze.sizeLabel})${modeTag}`;

  if (typeof window.applyControlPosition === 'function') {
    window.applyControlPosition();
  }

  dailyCollisionCount = 0;
  updateHUDDailyCollisions();
  carTrailPath = [];
  car.x = (currentMaze.start.x + 0.5) * TILE_SIZE;
  car.y = (currentMaze.start.y + 0.5) * TILE_SIZE;
  car.speed = 0;
  car.angle = 0;
  car.isColliding = false;
  carTrailPath.push({ x: car.x, y: car.y });

  inputs.gas = false;
  inputs.brake = false;
  inputs.steerLeft = false;
  inputs.steerRight = false;

  document.querySelectorAll('[id^="modal-"]').forEach(m => m.classList.add('hidden'));
  if (typeof window.refreshMenuMazeBackground === 'function') {
    window.refreshMenuMazeBackground();
  }

  resizeCanvas();
  renderWorld(performance.now());

  const countdownModal = document.getElementById('modal-countdown');
  const tipElem = document.getElementById('countdown-tip-text');

  if (tipElem) {
    tipElem.innerText = getRandomTip();
  }

  let count = 3;
  setCountdownDisplay(count);

  if (countdownModal) {
    countdownModal.classList.remove('hidden');
    countdownModal.style.display = 'flex';
    countdownModal.style.background = 'rgba(3, 8, 18, 0.78)';
    countdownModal.style.backdropFilter = 'blur(6px)';
    countdownModal.style.webkitBackdropFilter = 'blur(6px)';
    countdownModal.style.opacity = '1';
    countdownModal.style.visibility = 'visible';
  }

  if (typeof audioEngine !== 'undefined' && audioEngine && typeof audioEngine.playCountdownTick === 'function') {
    audioEngine.playCountdownTick(count);
  }

  countdownTimerId = setInterval(() => {
    count--;
    if (count > 0) {
      setCountdownDisplay(count);
      if (typeof audioEngine !== 'undefined' && audioEngine && typeof audioEngine.playCountdownTick === 'function') {
        audioEngine.playCountdownTick(count);
      }
    } else if (count === 0) {
      setCountdownDisplay("GO!");
      if (typeof audioEngine !== 'undefined' && audioEngine && typeof audioEngine.playLaunchGoSound === 'function') {
        audioEngine.playLaunchGoSound();
      }
    } else {
      clearInterval(countdownTimerId);
      countdownTimerId = null;
      if (countdownModal) {
        countdownModal.classList.add('hidden');
        countdownModal.style.display = '';
      }
      startGameLoop();
    }
  }, 1000);
}

function startGameLoop() {
  document.getElementById('game-hud').classList.remove('hidden');
  if (typeof window.applyControlPosition === 'function') {
    window.applyControlPosition();
  }
  updateHUDDailyCollisions();
  gameActive = true;
  isPaused = false;
  audioEngine.ensureEngineSound();
  const now = performance.now();
  startTime = now;
  lastFrameTime = now;
  physicsAccumulator = 0;
  pausedTimeTotal = 0;
  pauseStartedAt = 0;
  if (animFrameId) cancelAnimationFrame(animFrameId);
  gameLoop();
}

function updatePhysics() {
  let turnInput = 0;
  if (inputs.steerLeft) turnInput = -1;
  if (inputs.steerRight) turnInput = 1;

  if (Math.abs(car.speed) > 0.1) {
    car.angle += turnInput * car.turnSpeed * (car.speed > 0 ? 1 : -1);
  }

  if (inputs.gas) {
    car.speed = Math.min(car.speed + car.accel, car.maxSpeed);
  } else if (inputs.brake) {
    car.speed = Math.max(car.speed - car.brake, -car.maxSpeed * 0.4);
  } else {
    car.speed *= car.friction;
  }

  const vx = Math.sin(car.angle) * car.speed;
  const vy = -Math.cos(car.angle) * car.speed;

  const nextX = car.x + vx;
  const nextY = car.y + vy;

  const checkCollision = (px, py) => {
    const col = Math.floor(px / TILE_SIZE);
    const row = Math.floor(py / TILE_SIZE);
    if (row < 0 || row >= currentMaze.rows || col < 0 || col >= currentMaze.cols) return true;
    return currentMaze.grid[row][col] === 1;
  };

  const collisionRadius = 18;
  let collided = false;

  if (!checkCollision(nextX + (vx > 0 ? collisionRadius : -collisionRadius), car.y)) {
    car.x = nextX;
  } else {
    if (Math.abs(car.speed) > 1.0) audioEngine.playRecoilImpact();
    car.speed = -car.speed * 0.4;
    collided = true;
  }

  if (!checkCollision(car.x, nextY + (vy > 0 ? collisionRadius : -collisionRadius))) {
    car.y = nextY;
  } else {
    if (Math.abs(car.speed) > 1.0) audioEngine.playRecoilImpact();
    car.speed = -car.speed * 0.4;
    collided = true;
  }

  if (collided && !car.isColliding && isDailyChallengeMatch()) {
    dailyCollisionCount += 1;
    updateHUDDailyCollisions();
  }

  car.isColliding = collided;

  audioEngine.updateCarMovementSound({
    speed: car.speed,
    maxSpeed: car.maxSpeed,
    gas: inputs.gas,
    brake: inputs.brake,
    steerLeft: inputs.steerLeft,
    steerRight: inputs.steerRight,
    isColliding: car.isColliding
  });

  if (typeof socket !== 'undefined' && socket.connected && window.currentRoomId) {
    socket.emit('player_move', { room_id: window.currentRoomId, x: car.x, y: car.y, angle: car.angle });
  }

  const lastPoint = carTrailPath[carTrailPath.length - 1];
  if (Math.hypot(car.x - lastPoint.x, car.y - lastPoint.y) > 10) {
    carTrailPath.push({ x: car.x, y: car.y });
  }

  const currentCol = Math.floor(car.x / TILE_SIZE);
  const currentRow = Math.floor(car.y / TILE_SIZE);
  if (currentCol === currentMaze.finish.x && currentRow === currentMaze.finish.y) {
    triggerVictory();
  }
}

function drawRaceCar(context, width, height, color, options = {}) {
  const bodyStyle = options.bodyStyle || 'gt';
  const livery = options.livery || 'dual-stripe';
  const colliding = Boolean(options.isColliding);
  const scale = Math.min(width / 28, height / 48);
  const fender = bodyStyle === 'rally' ? 0.48 : 0.44;
  const nose = bodyStyle === 'prototype' ? 0.18 : bodyStyle === 'rally' ? 0.32 : 0.25;
  const rear = bodyStyle === 'rally' ? 0.42 : 0.34;

  const traceBody = () => {
    context.beginPath();
    context.moveTo(-width * nose / 2, -height * 0.49);
    context.bezierCurveTo(-width * 0.34, -height * 0.48, -width * fender, -height * 0.39, -width * fender, -height * 0.21);
    context.lineTo(-width * 0.49, height * 0.2);
    context.quadraticCurveTo(-width * 0.51, height * 0.39, -width * rear, height * 0.44);
    context.lineTo(-width * 0.26, height * 0.49);
    context.lineTo(width * 0.26, height * 0.49);
    context.lineTo(width * rear, height * 0.44);
    context.quadraticCurveTo(width * 0.51, height * 0.39, width * 0.49, height * 0.2);
    context.lineTo(width * fender, -height * 0.21);
    context.bezierCurveTo(width * fender, -height * 0.39, width * 0.34, -height * 0.48, width * nose / 2, -height * 0.49);
    context.closePath();
  };

  context.save();
  context.shadowColor = colliding ? 'rgba(255, 74, 91, 0.78)' : 'rgba(0, 0, 0, 0.62)';
  context.shadowBlur = (colliding ? 12 : 5) * scale;
  context.shadowOffsetY = 2;

  const wheelW = width * 0.2;
  const wheelH = height * 0.17;
  context.fillStyle = '#070b11';
  context.strokeStyle = '#6e7c8f';
  context.lineWidth = Math.max(0.35, 0.8 * scale);
  for (const side of [-1, 1]) {
    for (const y of [-height * 0.25, height * 0.23]) {
      context.beginPath();
      context.roundRect(side * width * 0.39 - wheelW / 2, y - wheelH / 2, wheelW, wheelH, wheelW * 0.28);
      context.fill();
      context.stroke();
    }
  }

  context.shadowOffsetY = 0;
  const paint = context.createLinearGradient(-width / 2, 0, width / 2, 0);
  paint.addColorStop(0, 'rgba(5, 12, 21, 0.62)');
  paint.addColorStop(0.27, color || '#3b82f6');
  paint.addColorStop(0.52, 'rgba(255, 255, 255, 0.3)');
  paint.addColorStop(0.77, color || '#3b82f6');
  paint.addColorStop(1, 'rgba(5, 12, 21, 0.5)');
  context.fillStyle = paint;
  context.strokeStyle = colliding ? '#ff7885' : '#d8eaff';
  context.lineWidth = colliding ? Math.max(0.7, 2 * scale) : Math.max(0.45, 1.25 * scale);
  traceBody();
  context.fill();
  context.stroke();

  context.save();
  traceBody();
  context.clip();
  if (livery === 'dual-stripe') {
    context.fillStyle = '#ffca28';
    context.fillRect(-width * 0.12, -height * 0.4, width * 0.075, height * 0.8);
    context.fillRect(width * 0.045, -height * 0.4, width * 0.075, height * 0.8);
  } else if (livery === 'rally-number') {
    context.fillStyle = 'rgba(255, 202, 40, 0.92)';
    context.fillRect(-width * 0.055, -height * 0.42, width * 0.11, height * 0.82);
    context.fillStyle = '#f1f6fc';
    context.beginPath();
    context.ellipse(0, height * 0.2, width * 0.19, height * 0.105, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#10213a';
    context.font = `900 ${Math.max(4, height * 0.105)}px system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('27', 0, height * 0.2);
  }
  context.restore();

  const glass = context.createLinearGradient(0, -height * 0.33, 0, height * 0.3);
  glass.addColorStop(0, '#9edcff');
  glass.addColorStop(0.18, '#274b6a');
  glass.addColorStop(1, '#091827');
  context.fillStyle = glass;
  context.strokeStyle = 'rgba(194, 226, 255, 0.72)';
  context.lineWidth = Math.max(0.35, 0.8 * scale);
  context.beginPath();
  context.moveTo(-width * 0.23, -height * 0.29);
  context.quadraticCurveTo(0, -height * 0.36, width * 0.23, -height * 0.29);
  context.lineTo(width * 0.18, -height * 0.075);
  context.quadraticCurveTo(0, -height * 0.04, -width * 0.18, -height * 0.075);
  context.closePath();
  context.fill();
  context.stroke();

  context.fillStyle = 'rgba(12, 25, 40, 0.88)';
  context.beginPath();
  context.moveTo(-width * 0.18, height * 0.03);
  context.lineTo(width * 0.18, height * 0.03);
  context.lineTo(width * 0.22, height * 0.23);
  context.quadraticCurveTo(0, height * 0.29, -width * 0.22, height * 0.23);
  context.closePath();
  context.fill();
  context.strokeStyle = 'rgba(104, 169, 247, 0.6)';
  context.stroke();

  context.fillStyle = colliding ? '#ff5265' : '#fff1bd';
  context.shadowColor = context.fillStyle;
  context.shadowBlur = 4 * scale;
  context.fillRect(-width * 0.3, -height * 0.42, width * 0.16, height * 0.035);
  context.fillRect(width * 0.14, -height * 0.42, width * 0.16, height * 0.035);
  context.shadowBlur = 0;
  context.fillStyle = '#ff5364';
  context.fillRect(-width * 0.31, height * 0.34, width * 0.13, height * 0.035);
  context.fillRect(width * 0.18, height * 0.34, width * 0.13, height * 0.035);

  if (bodyStyle !== 'prototype') {
    context.fillStyle = '#101a28';
    context.strokeStyle = '#ffca28';
    context.lineWidth = Math.max(0.35, 0.8 * scale);
    context.beginPath();
    context.roundRect(-width * 0.4, height * 0.39, width * 0.8, height * 0.045, 1.4);
    context.fill();
    context.stroke();
  }
  if (bodyStyle === 'rally') {
    context.fillStyle = '#e9f2ff';
    for (let i = -1; i <= 1; i++) {
      context.beginPath();
      context.arc(i * width * 0.14, -height * 0.445, Math.max(0.6, scale * 1.1), 0, Math.PI * 2);
      context.fill();
    }
  }
  context.restore();
}

function drawNameTag(context, label, x, y, bgColor = 'rgba(15, 23, 42, 0.85)', textColor = '#f8fafc') {
  if (!label) return;
  context.save();
  context.font = 'bold 11px system-ui, -apple-system, sans-serif';
  const paddingX = 6;
  const textWidth = context.measureText(label).width;
  const boxW = textWidth + paddingX * 2;
  const boxH = 18;
  const boxX = x - boxW / 2;
  const boxY = y - boxH;

  context.fillStyle = bgColor;
  context.beginPath();
  context.roundRect(boxX, boxY, boxW, boxH, 5);
  context.fill();
  context.strokeStyle = 'rgba(148, 163, 184, 0.45)';
  context.lineWidth = 1;
  context.stroke();

  context.fillStyle = textColor;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, x, boxY + boxH / 2);
  context.restore();
}

function renderWorld(now = performance.now()) {
  if (!currentMaze) return;

  ctx.fillStyle = MAZE_THEME.outerVoid;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const screenCenterX = canvas.width / 2;
  const screenCenterY = canvas.height / 2;
  const mazeWidth = currentMaze.cols * TILE_SIZE;
  const mazeHeight = currentMaze.rows * TILE_SIZE;
  const halfDiag = Math.hypot(screenCenterX, screenCenterY);
  const cullRadius = halfDiag + TILE_SIZE * 1.5;
  const cullRadiusSq = cullRadius * cullRadius;

  ctx.save();
  ctx.translate(screenCenterX, screenCenterY);
  ctx.rotate(-car.angle);
  ctx.translate(-car.x, -car.y);

  drawOuterMazeDepth(
    ctx,
    0,
    0,
    mazeWidth,
    mazeHeight,
    TILE_SIZE,
    {
      lowEffects: Boolean(currentMaze && currentMaze.isNightDrive),
      now,
      camX: car.x,
      camY: car.y,
      viewHalfW: cullRadius,
      viewHalfH: cullRadius
    }
  );

  const minCol = Math.max(0, Math.floor((car.x - cullRadius) / TILE_SIZE));
  const maxCol = Math.min(currentMaze.cols - 1, Math.floor((car.x + cullRadius) / TILE_SIZE));
  const minRow = Math.max(0, Math.floor((car.y - cullRadius) / TILE_SIZE));
  const maxRow = Math.min(currentMaze.rows - 1, Math.floor((car.y + cullRadius) / TILE_SIZE));

  drawMazeSurface(ctx, currentMaze, TILE_SIZE, 0, 0, {
    minRow,
    maxRow,
    minCol,
    maxCol,
    centerX: car.x,
    centerY: car.y,
    radiusSq: cullRadiusSq
  });

  drawCheckeredZone(
    ctx,
    currentMaze.start.x * TILE_SIZE,
    currentMaze.start.y * TILE_SIZE,
    TILE_SIZE,
    'rgba(104, 169, 247, 0.55)',
    'rgba(15, 23, 42, 0.85)',
    MAZE_THEME.startLight,
    6
  );

  drawCheckeredZone(
    ctx,
    currentMaze.finish.x * TILE_SIZE,
    currentMaze.finish.y * TILE_SIZE,
    TILE_SIZE,
    'rgba(255, 202, 40, 0.82)',
    'rgba(15, 23, 42, 0.88)',
    MAZE_THEME.curbYellow,
    6
  );

  if (carTrailPath.length > 1) {
    ctx.strokeStyle = '#68a9f7'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(carTrailPath[0].x, carTrailPath[0].y);
    for (let i = 1; i < carTrailPath.length; i++) ctx.lineTo(carTrailPath[i].x, carTrailPath[i].y);
    ctx.stroke();
  }

  for (let sid in multiplayerGhosts) {
    let g = multiplayerGhosts[sid];
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate(g.angle);
    ctx.globalAlpha = 0.6;
    drawRaceCar(ctx, car.width, car.height, g.color || '#94a3b8', {
      bodyStyle: carAppearance.bodyStyle,
      livery: carAppearance.livery
    });
    ctx.restore();

    if (isMultiplayerMatch() && g.username) {
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(car.angle);
      drawNameTag(ctx, g.username, 0, -car.height / 2 - 10, 'rgba(15, 23, 42, 0.85)', '#fde047');
      ctx.restore();
    }
  }

  ctx.restore();

  ctx.save();
  ctx.translate(screenCenterX, screenCenterY);
  drawRaceCar(ctx, car.width, car.height, car.color, {
    bodyStyle: carAppearance.bodyStyle,
    livery: carAppearance.livery,
    isColliding: car.isColliding
  });

  if (isMultiplayerMatch() && typeof currentUser === 'string' && currentUser) {
    drawNameTag(ctx, currentUser, 0, -car.height / 2 - 10, 'rgba(37, 99, 235, 0.9)', '#ffffff');
  }
  ctx.restore();

  if (currentMaze && currentMaze.isNightDrive) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    const radius = 2.5 * TILE_SIZE;
    const grad = ctx.createRadialGradient(screenCenterX, screenCenterY, radius * 0.4, screenCenterX, screenCenterY, radius);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 1)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  if (gameActive && (!currentMaze || !currentMaze.isNightDrive)) {
    renderMiniMap();
  }
}

function renderMiniMap() {
  const mapSize = 110;
  const hudEl = document.getElementById('game-hud');
  const hudRect = hudEl && !hudEl.classList.contains('hidden') ? hudEl.getBoundingClientRect() : null;
  const x = canvas.width - mapSize - 12;
  const y = hudRect ? Math.max(76, Math.round(hudRect.bottom + 10)) : 76;
  minimapRect = { x, y, size: mapSize };

  ctx.save();
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(x, y, mapSize, mapSize);
  ctx.strokeStyle = 'rgba(104, 169, 247, 0.45)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, mapSize, mapSize);

  const cellW = mapSize / currentMaze.cols;
  const cellH = mapSize / currentMaze.rows;
  const scaleX = mapSize / (currentMaze.cols * TILE_SIZE);
  const scaleY = mapSize / (currentMaze.rows * TILE_SIZE);

  ctx.fillStyle = '#1e3557';
  for (let r = 0; r < currentMaze.rows; r++) {
    for (let c = 0; c < currentMaze.cols; c++) {
      if (currentMaze.grid[r][c] === 1) {
        ctx.fillRect(
          x + c * cellW,
          y + r * cellH,
          Math.max(1, cellW + 0.35),
          Math.max(1, cellH + 0.35)
        );
      }
    }
  }

  ctx.fillStyle = MAZE_THEME.startLight;
  ctx.fillRect(
    x + currentMaze.start.x * cellW,
    y + currentMaze.start.y * cellH,
    Math.max(3, cellW),
    Math.max(3, cellH)
  );

  ctx.fillStyle = MAZE_THEME.curbYellow;
  ctx.fillRect(
    x + currentMaze.finish.x * cellW,
    y + currentMaze.finish.y * cellH,
    Math.max(3, cellW),
    Math.max(3, cellH)
  );

  if (carTrailPath.length > 1) {
    ctx.strokeStyle = MAZE_THEME.curbAccent;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x + carTrailPath[0].x * scaleX, y + carTrailPath[0].y * scaleY);
    for (let i = 1; i < carTrailPath.length; i++) {
      ctx.lineTo(x + carTrailPath[i].x * scaleX, y + carTrailPath[i].y * scaleY);
    }
    ctx.stroke();
  }

  for (let sid in multiplayerGhosts) {
    const g = multiplayerGhosts[sid];
    ctx.fillStyle = g.color || MAZE_THEME.curbYellow;
    ctx.beginPath();
    ctx.arc(x + g.x * scaleX, y + g.y * scaleY, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const carMinimapX = x + car.x * scaleX;
  const carMinimapY = y + car.y * scaleY;
  ctx.save();
  ctx.translate(carMinimapX, carMinimapY);
  ctx.rotate(car.angle);
  ctx.fillStyle = MAZE_THEME.curbYellow;
  ctx.beginPath();
  ctx.moveTo(0, -4.5);
  ctx.lineTo(3, 3);
  ctx.lineTo(-3, 3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

function renderFullMazeMap() {
  if (!currentMaze || !fullMapCanvas) return;
  const containerW = fullMapCanvas.parentElement.clientWidth - 16;
  const containerH = fullMapCanvas.parentElement.clientHeight - 16;
  if (containerW <= 0 || containerH <= 0) return;

  fullMapCanvas.width = containerW;
  fullMapCanvas.height = containerH;
  fullMapCtx.clearRect(0, 0, containerW, containerH);
  fullMapCtx.fillStyle = '#070c16';
  fullMapCtx.fillRect(0, 0, containerW, containerH);

  const baseTileSize = Math.min(containerW / (currentMaze.cols + 2), containerH / (currentMaze.rows + 2));
  const tileSize = baseTileSize * fullMapState.zoom;
  const mapWidth = tileSize * currentMaze.cols;
  const mapHeight = tileSize * currentMaze.rows;

  const offsetX = (containerW - mapWidth) / 2 + fullMapState.panX;
  const offsetY = (containerH - mapHeight) / 2 + fullMapState.panY;

  fullMapCtx.save();

  fullMapCtx.fillStyle = '#0e1624';
  fullMapCtx.fillRect(offsetX, offsetY, mapWidth, mapHeight);
  fullMapCtx.strokeStyle = 'rgba(104, 169, 247, 0.25)';
  fullMapCtx.lineWidth = 1;
  fullMapCtx.strokeRect(offsetX, offsetY, mapWidth, mapHeight);

  fullMapCtx.fillStyle = '#1e3557';
  for (let r = 0; r < currentMaze.rows; r++) {
    for (let c = 0; c < currentMaze.cols; c++) {
      if (currentMaze.grid[r][c] === 1) {
        fullMapCtx.fillRect(
          offsetX + c * tileSize,
          offsetY + r * tileSize,
          Math.max(0.8, tileSize + 0.35),
          Math.max(0.8, tileSize + 0.35)
        );
      }
    }
  }

  fullMapCtx.fillStyle = MAZE_THEME.startLight;
  fullMapCtx.fillRect(
    offsetX + currentMaze.start.x * tileSize,
    offsetY + currentMaze.start.y * tileSize,
    tileSize,
    tileSize
  );

  fullMapCtx.fillStyle = MAZE_THEME.curbYellow;
  fullMapCtx.fillRect(
    offsetX + currentMaze.finish.x * tileSize,
    offsetY + currentMaze.finish.y * tileSize,
    tileSize,
    tileSize
  );

  const worldToMapX = (wx) => offsetX + (wx / TILE_SIZE) * tileSize;
  const worldToMapY = (wy) => offsetY + (wy / TILE_SIZE) * tileSize;

  if (carTrailPath.length > 1) {
    fullMapCtx.strokeStyle = MAZE_THEME.curbAccent;
    fullMapCtx.lineWidth = Math.max(2, tileSize * 0.28);
    fullMapCtx.lineCap = 'round';
    fullMapCtx.lineJoin = 'round';
    fullMapCtx.beginPath();
    fullMapCtx.moveTo(worldToMapX(carTrailPath[0].x), worldToMapY(carTrailPath[0].y));
    for (let i = 1; i < carTrailPath.length; i++) {
      fullMapCtx.lineTo(worldToMapX(carTrailPath[i].x), worldToMapY(carTrailPath[i].y));
    }
    fullMapCtx.stroke();
  }

  for (let sid in multiplayerGhosts) {
    const g = multiplayerGhosts[sid];
    const gx = worldToMapX(g.x);
    const gy = worldToMapY(g.y);
    fullMapCtx.fillStyle = g.color || '#facc15';
    fullMapCtx.beginPath();
    fullMapCtx.arc(gx, gy, Math.max(4, tileSize * 0.35), 0, Math.PI * 2);
    fullMapCtx.fill();
  }

  const cx = worldToMapX(car.x);
  const cy = worldToMapY(car.y);
  const markerRadius = Math.max(5, tileSize * 0.45);

  fullMapCtx.save();
  fullMapCtx.translate(cx, cy);
  fullMapCtx.rotate(car.angle);
  fullMapCtx.fillStyle = MAZE_THEME.curbYellow;
  fullMapCtx.strokeStyle = '#ffffff';
  fullMapCtx.lineWidth = 1.5;
  fullMapCtx.beginPath();
  fullMapCtx.moveTo(0, -markerRadius * 1.3);
  fullMapCtx.lineTo(markerRadius, markerRadius);
  fullMapCtx.lineTo(0, markerRadius * 0.55);
  fullMapCtx.lineTo(-markerRadius, markerRadius);
  fullMapCtx.closePath();
  fullMapCtx.fill();
  fullMapCtx.stroke();
  fullMapCtx.restore();

  fullMapCtx.restore();
}

function triggerVictory() {
  gameActive = false;
  audioEngine.playVictoryFanfare();

  const penaltyBox = document.getElementById('victory-daily-penalty-box');
  let recordedTimeMs = elapsedTime;

  if (isDailyChallengeMatch()) {
    const penaltyMs = dailyCollisionCount * DAILY_COLLISION_PENALTY_MS;
    recordedTimeMs = elapsedTime + penaltyMs;
    if (penaltyBox) {
      penaltyBox.classList.remove('hidden');
      penaltyBox.innerHTML =
        `<div>Race Time: <span class="font-mono text-slate-200">${formatTime(elapsedTime)}</span></div>` +
        `<div>Collisions: <span class="font-mono text-rose-400 font-bold">${dailyCollisionCount}</span> × 2.000s = <span class="font-mono text-rose-400 font-bold">+${formatTime(penaltyMs)}</span></div>`;
    }
  } else if (penaltyBox) {
    penaltyBox.classList.add('hidden');
    penaltyBox.innerHTML = '';
  }

  document.getElementById('victory-final-time').innerText = formatTime(recordedTimeMs);
  document.getElementById('modal-victory').classList.remove('hidden');

  if (isMultiplayerMatch() && typeof socket !== 'undefined' && socket.connected) {
    document.getElementById('victory-rank-display').innerText = "Calculating Multiplayer Standings...";
    document.getElementById('victory-coin-payout').innerText = "Syncing with server...";
    socket.emit('player_finished', {
      room_id: window.currentRoomId,
      client_time_ms: recordedTimeMs
    });
  } else {
    handleCampaignVictory(
      currentMaze.id,
      recordedTimeMs,
      Boolean(currentMaze.isDaily),
      Boolean(currentMaze.isNightDrive),
      Number(currentMaze.size || 25)
    );
  }
}

function gameLoop(now = performance.now()) {
  if (!gameActive) return;

  if (isPaused && !isMultiplayerMatch()) {
    lastFrameTime = now;
    return;
  }

  const rawDt = (now - lastFrameTime) / 1000;
  lastFrameTime = now;
  const clampedDt = Math.max(0, Math.min(rawDt, MAX_FRAME_DT));
  physicsAccumulator += clampedDt;

  while (physicsAccumulator >= FIXED_PHYSICS_DT && gameActive) {
    updatePhysics();
    physicsAccumulator -= FIXED_PHYSICS_DT;
  }

  renderWorld(now);

  const fullMapModal = document.getElementById('modal-full-map');
  if (fullMapModal && !fullMapModal.classList.contains('hidden')) {
    renderFullMazeMap();
  }

  if (isMultiplayerMatch() && window.mpRaceStartTs) {
    elapsedTime = Math.max(0, Date.now() - window.mpRaceStartTs);
  } else {
    elapsedTime = now - startTime - pausedTimeTotal;
  }

  document.getElementById('hud-timer').innerText = formatTime(elapsedTime);
  animFrameId = requestAnimationFrame(gameLoop);
}

function formatTime(ms) {
  if (ms === null || ms === undefined || isNaN(ms)) return '00:00.000';
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  const millis = Math.floor(ms % 1000);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}
