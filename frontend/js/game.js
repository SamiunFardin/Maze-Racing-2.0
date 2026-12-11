/**
 * game.js
 * -------
 * Core 2D maze racing engine handling deterministic seeded maze generation,
 * 1300-level standard and night-drive campaign progression, multiplayer
 * normal and night-drive dark mazes, fixed-timestep vehicle physics,
 * collision penalties, brick-wall & curb-lined road rendering, realistic
 * outer-maze ground depth, consistent yellow-trimmed wall borders & corners,
 * viewport-culled canvas rendering, minimap/zoomable full-map views, persisted
 * navigation/control positions, and touch/keyboard input bindings.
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

function buildMazeWallNeighborMasks(maze) {
  const masks = Array.from({ length: maze.rows }, () => new Uint16Array(maze.cols));
  const wallAt = (r, c) =>
    r < 0 || r >= maze.rows || c < 0 || c >= maze.cols || maze.grid[r][c] === 1;

  for (let r = 0; r < maze.rows; r++) {
    for (let c = 0; c < maze.cols; c++) {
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

// Fixed-timestep physics accumulator (60 Hz reference step) so speed is identical across all devices/refresh rates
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

// Visual theme palette modeled after staggered navy-slate brick walls,
// yellow/blue-slate hazard curbs, and dark asphalt roads with center markings.
const MAZE_THEME = {
  outerVoid: '#03060c',
  outerTier1: '#060c16',
  outerTier2: '#091220',
  outerTier3: '#0e192c',
  outerTier4: '#13223a',
  outerTier5: '#182c4b',
  outerAccent: 'rgba(104, 169, 247, 0.24)',
  brickBase: '#1b3358',
  brickAlt: '#172c4d',
  brickHighlight: '#93c5fd',
  brickMortar: '#070d17',
  roadAsphalt: '#18212d',
  roadEdgeShadow: '#0d1117',
  roadLaneDash: 'rgba(255, 202, 40, 0.72)',
  curbYellow: '#f5b000',
  curbBlue: '#1b4d8f',
  curbAccent: '#68a9f7',
  startLight: '#3b82f6',
  startDark: '#0f172a',
  finishLight: '#f59e0b',
  finishDark: '#111827'
};

let asphaltPattern = null;
let wallBrickPattern = null;
let outerGroundPattern = null;

function createAsphaltPattern() {
  const pCanvas = document.createElement('canvas');
  pCanvas.width = 140;
  pCanvas.height = 140;
  const pCtx = pCanvas.getContext('2d');
  pCtx.fillStyle = '#18212d';
  pCtx.fillRect(0, 0, 140, 140);

  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < 1800; i++) {
    const gx = Math.floor(rand() * 140);
    const gy = Math.floor(rand() * 140);
    const roll = rand();
    pCtx.fillStyle = roll < 0.18
      ? 'rgba(195, 214, 240, 0.055)'
      : (roll < 0.64 ? 'rgba(5, 8, 15, 0.28)' : 'rgba(43, 108, 184, 0.045)');
    pCtx.fillRect(gx, gy, roll < 0.64 ? 1.5 : 1.3, roll < 0.64 ? 1.5 : 1.3);
  }

  for (let i = 0; i < 8; i++) {
    const px = rand() * 140;
    const py = rand() * 140;
    const rx = 10 + rand() * 16;
    const ry = 4 + rand() * 7;
    const patch = pCtx.createRadialGradient(px, py, 1, px, py, rx);
    patch.addColorStop(0, 'rgba(126, 148, 176, 0.045)');
    patch.addColorStop(1, 'rgba(126, 148, 176, 0)');
    pCtx.fillStyle = patch;
    pCtx.beginPath();
    pCtx.ellipse(px, py, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    pCtx.fill();
  }
  return ctx.createPattern(pCanvas, 'repeat');
}

function createWallBrickPattern() {
  const bCanvas = document.createElement('canvas');
  bCanvas.width = 70;
  bCanvas.height = 70;
  const bCtx = bCanvas.getContext('2d');
  bCtx.fillStyle = '#070d17';
  bCtx.fillRect(0, 0, 70, 70);

  const brickShades = ['#1b3358', '#1f3c66', '#162b4b', '#244575', '#193052'];
  const rows = 5;
  const brickH = 70 / rows;
  const brickW = 35;
  const mortar = 2;

  let seed = 9081;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let r = 0; r < rows; r++) {
    const y = r * brickH;
    const offset = r % 2 === 1 ? brickW / 2 : 0;
    for (let c = -1; c <= 2; c++) {
      const x = c * brickW + offset;
      const bx = x + mortar / 2;
      const by = y + mortar / 2;
      const bw = brickW - mortar;
      const bh = brickH - mortar;
      bCtx.fillStyle = brickShades[(r * 3 + c + 4) % brickShades.length];
      bCtx.fillRect(bx, by, bw, bh);
      bCtx.fillStyle = 'rgba(147, 197, 253, 0.21)';
      bCtx.fillRect(bx, by, bw, 1.5);
      bCtx.fillStyle = 'rgba(147, 197, 253, 0.1)';
      bCtx.fillRect(bx, by, 1.2, bh);
      bCtx.fillStyle = 'rgba(3, 6, 12, 0.56)';
      bCtx.fillRect(bx, by + bh - 1.6, bw, 1.6);

      for (let g = 0; g < 10; g++) {
        bCtx.fillStyle = rand() > 0.5 ? 'rgba(255, 202, 40, 0.04)' : 'rgba(5, 9, 16, 0.25)';
        bCtx.fillRect(bx + 2 + rand() * (bw - 4), by + 2 + rand() * (bh - 4), 1.3, 1.3);
      }
    }
  }
  return ctx.createPattern(bCanvas, 'repeat');
}

function createOuterGroundPattern() {
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 180;
  gCanvas.height = 180;
  const gCtx = gCanvas.getContext('2d');
  gCtx.fillStyle = 'rgba(8, 15, 27, 0)';
  gCtx.fillRect(0, 0, 180, 180);

  let seed = 7731;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  // Fine rocky/terrain grit and weathered foundation specks
  for (let i = 0; i < 2200; i++) {
    const gx = Math.floor(rand() * 180);
    const gy = Math.floor(rand() * 180);
    const r = rand();
    gCtx.fillStyle = r < 0.25
      ? 'rgba(148, 178, 214, 0.032)'
      : (r < 0.72 ? 'rgba(1, 3, 7, 0.34)' : 'rgba(29, 58, 96, 0.045)');
    gCtx.fillRect(gx, gy, r > 0.85 ? 2 : 1.3, r > 0.85 ? 2 : 1.3);
  }

  // Soft weathered ground patches without artificial grid lines
  for (let i = 0; i < 12; i++) {
    const px = rand() * 180;
    const py = rand() * 180;
    const rad = 14 + rand() * 24;
    const patch = gCtx.createRadialGradient(px, py, 2, px, py, rad);
    patch.addColorStop(0, i % 2 === 0 ? 'rgba(20, 38, 66, 0.14)' : 'rgba(2, 5, 11, 0.22)');
    patch.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gCtx.fillStyle = patch;
    gCtx.beginPath();
    gCtx.arc(px, py, rad, 0, Math.PI * 2);
    gCtx.fill();
  }

  return ctx.createPattern(gCanvas, 'repeat');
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
  menuBgMazeCanvas.width = menuBgMaze.cols * cellSize + pad * 2;
  menuBgMazeCanvas.height = menuBgMaze.rows * cellSize + pad * 2;
  const cacheContext = menuBgMazeCanvas.getContext('2d');
  cacheContext.fillStyle = MAZE_THEME.outerVoid;
  cacheContext.fillRect(0, 0, menuBgMazeCanvas.width, menuBgMazeCanvas.height);
  drawOuterMazeDepth(
    cacheContext,
    pad,
    pad,
    menuBgMaze.cols * cellSize,
    menuBgMaze.rows * cellSize,
    cellSize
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
  asphaltPattern = createAsphaltPattern();
  wallBrickPattern = createWallBrickPattern();
  outerGroundPattern = createOuterGroundPattern();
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

  // 1-Finger Touch Pan & 2-Finger Pinch-to-Zoom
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

  // Desktop Mouse Drag Pan & Wheel Zoom support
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

  leftWrapper.addEventListener('mousedown', (e) => onDragStart(e, leftWrapper));
  leftWrapper.addEventListener('touchstart', (e) => onDragStart(e, leftWrapper));
  rightWrapper.addEventListener('mousedown', (e) => onDragStart(e, rightWrapper));
  rightWrapper.addEventListener('touchstart', (e) => onDragStart(e, rightWrapper));

  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('touchmove', onDragMove);
  window.addEventListener('mouseup', onDragEnd);
  window.addEventListener('touchend', onDragEnd);
}

const GAME_TIPS = [
  "Upgrade your car from the garage for better performance and higher top speeds!",
  "In Daily Challenge, every wall collision adds a +2.0s penalty to your final time!",
  "Larger multiplayer grids award massive doubled coin multipliers for 1st place!",
  "Tap the top-right minimap anytime to open the zoomable full maze map.",
  "Top-100 leaderboards pay out daily for Daily Challenge and weekly for Campaign levels!"
];

function getRandomTip() {
  return GAME_TIPS[Math.floor(Math.random() * GAME_TIPS.length)];
}

function prepareAndStartLevel(mazeConfig) {
  currentMaze = getOrGenerateMaze(mazeConfig);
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

  // Reset inputs so car never auto-accelerates
  inputs.gas = false;
  inputs.brake = false;
  inputs.steerLeft = false;
  inputs.steerRight = false;

  document.querySelectorAll('[id^="modal-"]').forEach(m => m.classList.add('hidden'));

  const countdownModal = document.getElementById('modal-countdown');
  const numElem = document.getElementById('countdown-number');
  const tipElem = document.getElementById('countdown-tip-text');
  
  tipElem.innerText = getRandomTip();
  countdownModal.classList.remove('hidden');

  let count = 3;
  numElem.innerText = count;
  audioEngine.playCountdownTick(count);

  const timer = setInterval(() => {
    count--;
    if (count > 0) {
      numElem.innerText = count;
      audioEngine.playCountdownTick(count);
    } else if (count === 0) {
      numElem.innerText = "GO!";
      audioEngine.playLaunchGoSound();
    } else {
      clearInterval(timer);
      countdownModal.classList.add('hidden');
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

  // Count each wall collision once per step during Daily Challenge mode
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

function isWallCell(r, c) {
  if (!currentMaze || r < 0 || r >= currentMaze.rows || c < 0 || c >= currentMaze.cols) {
    return true;
  }
  return currentMaze.grid[r][c] === 1;
}

function fillScaledSurfaceTile(context, pattern, fallbackColor, x, y, size) {
  const scale = size / TILE_SIZE;
  context.save();
  context.translate(x, y);
  context.scale(scale, scale);
  context.fillStyle = pattern || fallbackColor;
  context.fillRect(0, 0, TILE_SIZE, TILE_SIZE);
  context.restore();
}

function drawOuterMazeDepth(context, offsetX, offsetY, mazeWidth, mazeHeight, tileSize) {
  // Realistic dark terrain / foundation apron with directional lighting,
  // layered recessed shadows, and natural radial falloff into the deep void.
  const cx = offsetX + mazeWidth * 0.5;
  const cy = offsetY + mazeHeight * 0.5;
  const outerPad = tileSize * 7.5;
  const gx = offsetX - outerPad;
  const gy = offsetY - outerPad;
  const gw = mazeWidth + outerPad * 2;
  const gh = mazeHeight + outerPad * 2;

  context.save();

  // Base terrain wash with subtle top-left directional illumination
  const terrainGrad = context.createLinearGradient(gx, gy, gx + gw, gy + gh);
  terrainGrad.addColorStop(0, '#0f1c31');
  terrainGrad.addColorStop(0.45, '#08101d');
  terrainGrad.addColorStop(1, '#03060c');
  context.fillStyle = terrainGrad;
  context.fillRect(gx, gy, gw, gh);

  // Subtle textured ground grain across the surrounding foundation
  if (outerGroundPattern) {
    context.save();
    context.globalAlpha = 0.72;
    context.fillStyle = outerGroundPattern;
    context.fillRect(gx, gy, gw, gh);
    context.restore();
  }

  // Stepped foundation terraces with realistic drop shadows and weathered retaining edges
  const steps = [
    { pad: tileSize * 5.2, fill: 'rgba(11, 21, 38, 0.78)', shadow: tileSize * 0.42, rim: 'rgba(147, 197, 253, 0.08)' },
    { pad: tileSize * 3.1, fill: 'rgba(15, 28, 49, 0.86)', shadow: tileSize * 0.36, rim: 'rgba(147, 197, 253, 0.13)' },
    { pad: tileSize * 1.25, fill: 'rgba(20, 37, 64, 0.92)', shadow: tileSize * 0.3, rim: 'rgba(147, 197, 253, 0.19)' }
  ];

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const sx = offsetX - s.pad;
    const sy = offsetY - s.pad;
    const sw = mazeWidth + s.pad * 2;
    const sh = mazeHeight + s.pad * 2;

    // Grounded shadow beneath each raised retaining apron
    const shadowGrad = context.createLinearGradient(0, sy + sh - s.shadow, 0, sy + sh + s.shadow * 0.6);
    shadowGrad.addColorStop(0, 'rgba(1, 3, 8, 0.68)');
    shadowGrad.addColorStop(1, 'rgba(1, 3, 8, 0)');
    context.fillStyle = shadowGrad;
    context.fillRect(sx - s.shadow * 0.4, sy + sh - s.shadow, sw + s.shadow * 0.8, s.shadow * 1.6);

    const rightShadow = context.createLinearGradient(sx + sw - s.shadow, 0, sx + sw + s.shadow * 0.6, 0);
    rightShadow.addColorStop(0, 'rgba(1, 3, 8, 0.65)');
    rightShadow.addColorStop(1, 'rgba(1, 3, 8, 0)');
    context.fillStyle = rightShadow;
    context.fillRect(sx + sw - s.shadow, sy, s.shadow * 1.6, sh);

    context.fillStyle = s.fill;
    context.fillRect(sx, sy, sw, sh);

    // Top-left sunlit/ambient bevel and bottom-right recessed ledge
    context.strokeStyle = s.rim;
    context.lineWidth = Math.max(1, tileSize * 0.02);
    context.strokeRect(sx + 0.5, sy + 0.5, sw - 1, sh - 1);

    context.fillStyle = 'rgba(2, 5, 11, 0.46)';
    context.fillRect(sx, sy + sh - Math.max(2, tileSize * 0.045), sw, Math.max(2, tileSize * 0.045));
    context.fillRect(sx + sw - Math.max(2, tileSize * 0.045), sy, Math.max(2, tileSize * 0.045), sh);
  }

  // Deep contact shadow directly cast by the raised maze block onto the outer ground
  const wallShadow = Math.max(18, tileSize * 0.58);
  const topShade = context.createLinearGradient(0, offsetY - wallShadow, 0, offsetY);
  topShade.addColorStop(0, 'rgba(1, 3, 8, 0)');
  topShade.addColorStop(1, 'rgba(1, 3, 8, 0.86)');
  context.fillStyle = topShade;
  context.fillRect(offsetX - wallShadow, offsetY - wallShadow, mazeWidth + wallShadow * 2, wallShadow);

  const botShade = context.createLinearGradient(0, offsetY + mazeHeight, 0, offsetY + mazeHeight + wallShadow * 1.25);
  botShade.addColorStop(0, 'rgba(1, 3, 8, 0.92)');
  botShade.addColorStop(1, 'rgba(1, 3, 8, 0)');
  context.fillStyle = botShade;
  context.fillRect(offsetX - wallShadow, offsetY + mazeHeight, mazeWidth + wallShadow * 2, wallShadow * 1.25);

  const leftShade = context.createLinearGradient(offsetX - wallShadow, 0, offsetX, 0);
  leftShade.addColorStop(0, 'rgba(1, 3, 8, 0)');
  leftShade.addColorStop(1, 'rgba(1, 3, 8, 0.86)');
  context.fillStyle = leftShade;
  context.fillRect(offsetX - wallShadow, offsetY, wallShadow, mazeHeight);

  const rightShade = context.createLinearGradient(offsetX + mazeWidth, 0, offsetX + mazeWidth + wallShadow * 1.25, 0);
  rightShade.addColorStop(0, 'rgba(1, 3, 8, 0.92)');
  rightShade.addColorStop(1, 'rgba(1, 3, 8, 0)');
  context.fillStyle = rightShade;
  context.fillRect(offsetX + mazeWidth, offsetY, wallShadow * 1.25, mazeHeight);

  // Smooth radial falloff into the deep outer darkness so distant ground blends naturally
  const outerRadius = Math.max(mazeWidth, mazeHeight) * 0.88;
  const falloff = context.createRadialGradient(
    cx, cy, Math.min(mazeWidth, mazeHeight) * 0.42,
    cx, cy, outerRadius
  );
  falloff.addColorStop(0, 'rgba(3, 6, 12, 0)');
  falloff.addColorStop(0.72, 'rgba(3, 6, 12, 0.35)');
  falloff.addColorStop(1, 'rgba(3, 6, 12, 0.88)');
  context.fillStyle = falloff;
  context.fillRect(gx, gy, gw, gh);

  context.restore();
}

function drawBrickWallTile(context, r, c, x, y, size, maze = currentMaze) {
  fillScaledSurfaceTile(context, wallBrickPattern, MAZE_THEME.brickBase, x, y, size);

  const mask = maze.wallNeighborMasks?.[r]?.[c];
  if (!mask) return;
  const topW = (mask & 2) !== 0;
  const botW = (mask & 4) !== 0;
  const leftW = (mask & 8) !== 0;
  const rightW = (mask & 16) !== 0;

  // Depth shading along exposed brick faces
  const edgeDepth = Math.min(9, size * 0.13);
  const edgeShadow = 'rgba(3, 7, 14, 0.48)';
  if (!topW) {
    const edge = context.createLinearGradient(x, y, x, y + edgeDepth);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(3, 7, 14, 0)');
    context.fillStyle = edge;
    context.fillRect(x, y, size, edgeDepth);
  }
  if (!botW) {
    const edge = context.createLinearGradient(x, y + size, x, y + size - edgeDepth);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(3, 7, 14, 0)');
    context.fillStyle = edge;
    context.fillRect(x, y + size - edgeDepth, size, edgeDepth);
  }
  if (!leftW) {
    const edge = context.createLinearGradient(x, y, x + edgeDepth, y);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(3, 7, 14, 0)');
    context.fillStyle = edge;
    context.fillRect(x, y, edgeDepth, size);
  }
  if (!rightW) {
    const edge = context.createLinearGradient(x + size, y, x + size - edgeDepth, y);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(3, 7, 14, 0)');
    context.fillStyle = edge;
    context.fillRect(x + size - edgeDepth, y, edgeDepth, size);
  }

  // Outer mortar edge + consistent yellow trim line along exposed wall faces
  const rimWidth = Math.max(1.4, Math.min(2.6, size * 0.036));
  const yellowTrim = Math.max(1.4, Math.min(2.8, size * 0.038));

  context.fillStyle = '#060c15';
  if (!topW) context.fillRect(x, y, size, rimWidth);
  if (!botW) context.fillRect(x, y + size - rimWidth, size, rimWidth);
  if (!leftW) context.fillRect(x, y, rimWidth, size);
  if (!rightW) context.fillRect(x + size - rimWidth, y, rimWidth, size);

  context.fillStyle = 'rgba(255, 202, 40, 0.85)';
  if (!topW) context.fillRect(x, y + rimWidth, size, yellowTrim);
  if (!botW) context.fillRect(x, y + size - rimWidth - yellowTrim, size, yellowTrim);
  if (!leftW) context.fillRect(x + rimWidth, y, yellowTrim, size);
  if (!rightW) context.fillRect(x + size - rimWidth - yellowTrim, y, yellowTrim, size);
}

function drawApexCurb(context, x, y, length, side, phase = 0, spanStart = 0, spanEnd = length) {
  const segCount = Math.max(3, Math.round(length / 9));
  const segLen = length / segCount;
  // Thicker border/curb for clear, gap-free continuity along wall-road edges
  const thickness = Math.max(2.2, Math.min(6.4, length * 0.092));

  context.save();
  context.beginPath();
  if (side === 'top') {
    context.rect(x + spanStart, y - 0.35, Math.max(0, spanEnd - spanStart), thickness + 0.7);
  } else if (side === 'bottom') {
    context.rect(x + spanStart, y - thickness - 0.35, Math.max(0, spanEnd - spanStart), thickness + 0.7);
  } else if (side === 'left') {
    context.rect(x - 0.35, y + spanStart, thickness + 0.7, Math.max(0, spanEnd - spanStart));
  } else if (side === 'right') {
    context.rect(x - thickness - 0.35, y + spanStart, thickness + 0.7, Math.max(0, spanEnd - spanStart));
  }
  context.clip();

  for (let i = 0; i < segCount; i++) {
    context.fillStyle = (i + phase) % 2 === 0 ? MAZE_THEME.curbBlue : MAZE_THEME.curbYellow;
    if (side === 'top') {
      context.fillRect(x + i * segLen, y, segLen + 0.6, thickness);
    } else if (side === 'bottom') {
      context.fillRect(x + i * segLen, y - thickness, segLen + 0.6, thickness);
    } else if (side === 'left') {
      context.fillRect(x, y + i * segLen, thickness, segLen + 0.6);
    } else if (side === 'right') {
      context.fillRect(x - thickness, y + i * segLen, thickness, segLen + 0.6);
    }
  }

  // Crisp border line along the inner road edge of the curb
  context.strokeStyle = 'rgba(255, 202, 40, 0.92)';
  context.lineWidth = Math.max(0.85, Math.min(1.5, length * 0.02));
  context.beginPath();
  if (side === 'top') {
    context.moveTo(x + spanStart, y + thickness);
    context.lineTo(x + spanEnd, y + thickness);
  } else if (side === 'bottom') {
    context.moveTo(x + spanStart, y - thickness);
    context.lineTo(x + spanEnd, y - thickness);
  } else if (side === 'left') {
    context.moveTo(x + thickness, y + spanStart);
    context.lineTo(x + thickness, y + spanEnd);
  } else if (side === 'right') {
    context.moveTo(x - thickness, y + spanStart);
    context.lineTo(x - thickness, y + spanEnd);
  }
  context.stroke();
  context.restore();
}

function drawInsideCornerTrim(context, x, y, size, mask) {
  // mask bits: 2=top wall, 4=bottom wall, 8=left wall, 16=right wall
  const wallTop = (mask & 2) !== 0;
  const wallBottom = (mask & 4) !== 0;
  const wallLeft = (mask & 8) !== 0;
  const wallRight = (mask & 16) !== 0;

  const curbT = Math.max(2.2, Math.min(6.4, size * 0.092));
  const cornerLen = Math.max(6.0, Math.min(13.5, size * 0.19));
  const inset = curbT;

  const corners = [
    { active: wallTop && wallLeft, cx: x + inset, cy: y + inset, sx: 1, sy: 1 },
    { active: wallTop && wallRight, cx: x + size - inset, cy: y + inset, sx: -1, sy: 1 },
    { active: wallBottom && wallLeft, cx: x + inset, cy: y + size - inset, sx: 1, sy: -1 },
    { active: wallBottom && wallRight, cx: x + size - inset, cy: y + size - inset, sx: -1, sy: -1 }
  ];

  context.save();
  for (const cn of corners) {
    if (!cn.active) continue;

    // Fill the exact corner square so perpendicular curbs join without any gap
    const fillX = Math.min(cn.cx - curbT, cn.cx - curbT + cn.sx * curbT);
    const fillY = Math.min(cn.cy - curbT, cn.cy - curbT + cn.sy * curbT);
    context.fillStyle = MAZE_THEME.curbYellow;
    context.fillRect(fillX, fillY, curbT, curbT);

    // Soft recessed corner pocket shadow
    const grad = context.createRadialGradient(cn.cx, cn.cy, 0.5, cn.cx, cn.cy, cornerLen * 1.1);
    grad.addColorStop(0, 'rgba(3, 6, 12, 0.52)');
    grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = grad;
    context.beginPath();
    context.arc(cn.cx, cn.cy, cornerLen * 1.1, 0, Math.PI * 2);
    context.fill();

    // Clean right-angle corner trim meeting the adjacent curb lines seamlessly
    context.strokeStyle = 'rgba(255, 202, 40, 0.95)';
    context.lineWidth = Math.max(1.1, size * 0.024);
    context.lineCap = 'square';
    context.beginPath();
    context.moveTo(cn.cx, cn.cy + cn.sy * cornerLen);
    context.lineTo(cn.cx, cn.cy);
    context.lineTo(cn.cx + cn.sx * cornerLen, cn.cy);
    context.stroke();
  }
  context.restore();
}

function drawRoadTile(context, r, c, x, y, size, maze = currentMaze) {
  fillScaledSurfaceTile(context, asphaltPattern, MAZE_THEME.roadAsphalt, x, y, size);
  const mask = maze.wallNeighborMasks?.[r]?.[c];
  if (!mask) return;

  const wallTop = (mask & 2) !== 0;
  const wallBottom = (mask & 4) !== 0;
  const wallLeft = (mask & 8) !== 0;
  const wallRight = (mask & 16) !== 0;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const shadowDepth = Math.min(11, size * 0.155);

  if (wallTop) {
    const gradient = context.createLinearGradient(x, y, x, y + shadowDepth);
    gradient.addColorStop(0, 'rgba(3, 6, 12, 0.55)');
    gradient.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = gradient;
    context.fillRect(x, y, size, shadowDepth);
  }
  if (wallBottom) {
    const gradient = context.createLinearGradient(x, y + size, x, y + size - shadowDepth);
    gradient.addColorStop(0, 'rgba(3, 6, 12, 0.55)');
    gradient.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = gradient;
    context.fillRect(x, y + size - shadowDepth, size, shadowDepth);
  }
  if (wallLeft) {
    const gradient = context.createLinearGradient(x, y, x + shadowDepth, y);
    gradient.addColorStop(0, 'rgba(3, 6, 12, 0.55)');
    gradient.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = gradient;
    context.fillRect(x, y, shadowDepth, size);
  }
  if (wallRight) {
    const gradient = context.createLinearGradient(x + size, y, x + size - shadowDepth, y);
    gradient.addColorStop(0, 'rgba(3, 6, 12, 0.55)');
    gradient.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = gradient;
    context.fillRect(x + size - shadowDepth, y, shadowDepth, size);
  }

  const laneArms = [];
  if (!wallTop) laneArms.push([cx, y, 0, -1]);
  if (!wallBottom) laneArms.push([cx, y + size, 0, 1]);
  if (!wallLeft) laneArms.push([x, cy, -1, 0]);
  if (!wallRight) laneArms.push([x + size, cy, 1, 0]);

  context.save();
  context.lineCap = 'round';
  context.setLineDash([]);
  context.strokeStyle = 'rgba(130, 153, 182, 0.045)';
  context.lineWidth = Math.max(1, size * 0.34);
  laneArms.forEach(([endX, endY]) => {
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(endX, endY);
    context.stroke();
  });

  context.setLineDash([size * 0.13, size * 0.13]);
  context.strokeStyle = 'rgba(3, 7, 14, 0.75)';
  context.lineWidth = Math.max(1, size * 0.07);
  laneArms.forEach(([endX, endY]) => {
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(endX, endY);
    context.stroke();
  });
  context.strokeStyle = MAZE_THEME.roadLaneDash;
  context.lineWidth = Math.max(0.65, size * 0.034);
  laneArms.forEach(([endX, endY]) => {
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(endX, endY);
    context.stroke();
  });
  context.restore();
}

function drawMazeSurface(context, maze, tileSize, offsetX = 0, offsetY = 0, bounds = null) {
  if (!maze) return;
  const minRow = bounds ? bounds.minRow : 0;
  const maxRow = bounds ? bounds.maxRow : maze.rows - 1;
  const minCol = bounds ? bounds.minCol : 0;
  const maxCol = bounds ? bounds.maxCol : maze.cols - 1;
  const radiusSq = bounds ? bounds.radiusSq : Infinity;

  // Pass 0: Road tiles; Pass 1: Brick walls above road surfaces.
  for (let pass = 0; pass < 2; pass++) {
    for (let r = minRow; r <= maxRow; r++) {
      const y = offsetY + r * tileSize;
      const centerY = (r + 0.5) * tileSize;
      const dy = bounds ? centerY - bounds.centerY : 0;
      const dySq = dy * dy;

      for (let c = minCol; c <= maxCol; c++) {
        const isWall = maze.grid[r][c] === 1;
        if (isWall !== (pass === 1)) continue;

        const x = offsetX + c * tileSize;
        if (bounds) {
          const dx = (c + 0.5) * tileSize - bounds.centerX;
          if (dx * dx + dySq > radiusSq) continue;
        }

        if (isWall) {
          drawBrickWallTile(context, r, c, x, y, tileSize, maze);
        } else {
          drawRoadTile(context, r, c, x, y, tileSize, maze);
        }
      }
    }
  }

  // Pass 2: Continuous thick road-to-wall curbs with zero gaps and crisp corner joins.
  const curbT = Math.max(2.2, Math.min(6.4, tileSize * 0.092));
  for (let r = minRow; r <= maxRow; r++) {
    for (let c = minCol; c <= maxCol; c++) {
      if (maze.grid[r][c] !== 0) continue;
      if (bounds) {
        const dx = (c + 0.5) * tileSize - bounds.centerX;
        const dy = (r + 0.5) * tileSize - bounds.centerY;
        if (dx * dx + dy * dy > radiusSq) continue;
      }
      const mask = maze.wallNeighborMasks?.[r]?.[c] || 0;
      const x = offsetX + c * tileSize;
      const y = offsetY + r * tileSize;
      const phase = (r + c) & 1;

      const wallTop = (mask & 2) !== 0;
      const wallBottom = (mask & 4) !== 0;
      const wallLeft = (mask & 8) !== 0;
      const wallRight = (mask & 16) !== 0;

      if (wallTop) {
        const startX = wallLeft ? 0 : curbT;
        const endX = wallRight ? tileSize : tileSize - curbT;
        drawApexCurb(context, x, y, tileSize, 'top', phase, startX, endX);
      }
      if (wallBottom) {
        const startX = wallLeft ? 0 : curbT;
        const endX = wallRight ? tileSize : tileSize - curbT;
        drawApexCurb(context, x, y + tileSize, tileSize, 'bottom', phase, startX, endX);
      }
      if (wallLeft) {
        const startY = wallTop ? 0 : curbT;
        const endY = wallBottom ? tileSize : tileSize - curbT;
        drawApexCurb(context, x, y, tileSize, 'left', phase, startY, endY);
      }
      if (wallRight) {
        const startY = wallTop ? 0 : curbT;
        const endY = wallBottom ? tileSize : tileSize - curbT;
        drawApexCurb(context, x + tileSize, y, tileSize, 'right', phase, startY, endY);
      }

      drawInsideCornerTrim(context, x, y, tileSize, mask);
    }
  }
}

function drawCheckeredZone(context, x, y, size, lightColor, darkColor, borderColor, cells = 6) {
  const step = size / cells;
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      context.fillStyle = (r + c) % 2 === 0 ? lightColor : darkColor;
      context.fillRect(x + c * step, y + r * step, step + 0.4, step + 0.4);
    }
  }
  context.strokeStyle = borderColor;
  context.lineWidth = Math.max(2, size * 0.045);
  context.strokeRect(x + 1, y + 1, size - 2, size - 2);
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

function renderWorld() {
  ctx.fillStyle = MAZE_THEME.outerVoid;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const screenCenterX = canvas.width / 2;
  const screenCenterY = canvas.height / 2;

  ctx.save();
  ctx.translate(screenCenterX, screenCenterY);
  ctx.rotate(-car.angle);
  ctx.translate(-car.x, -car.y);

  drawOuterMazeDepth(
    ctx,
    0,
    0,
    currentMaze.cols * TILE_SIZE,
    currentMaze.rows * TILE_SIZE,
    TILE_SIZE
  );

  // View culling: only iterate and draw maze tiles within the rotated viewport radius
  const halfDiag = Math.hypot(screenCenterX, screenCenterY);
  const cullRadius = halfDiag + TILE_SIZE * 1.5;
  const cullRadiusSq = cullRadius * cullRadius;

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

  // Start & Finish Checkered Zones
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

  // Render opponent ghosts + upright usernames in Multiplayer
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
      ctx.rotate(car.angle); // Keep label upright relative to player's screen camera
      drawNameTag(ctx, g.username, 0, -car.height / 2 - 10, 'rgba(15, 23, 42, 0.85)', '#fde047');
      ctx.restore();
    }
  }

  ctx.restore();

  // Render Player's Car at center
  ctx.save();
  ctx.translate(screenCenterX, screenCenterY);
  drawRaceCar(ctx, car.width, car.height, car.color, {
    bodyStyle: carAppearance.bodyStyle,
    livery: carAppearance.livery,
    isColliding: car.isColliding
  });

  // Render local player's username above car in Multiplayer mode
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
  ctx.fillStyle = MAZE_THEME.roadAsphalt;
  ctx.fillRect(x, y, mapSize, mapSize);
  ctx.strokeStyle = MAZE_THEME.curbAccent;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, mapSize, mapSize);

  const cellW = mapSize / currentMaze.cols;
  const cellH = mapSize / currentMaze.rows;
  const scaleX = mapSize / (currentMaze.cols * TILE_SIZE);
  const scaleY = mapSize / (currentMaze.rows * TILE_SIZE);

  // Keep the map's wall and road palette consistent with the main renderer.
  for (let r = 0; r < currentMaze.rows; r++) {
    for (let c = 0; c < currentMaze.cols; c++) {
      if (currentMaze.grid[r][c] === 1) {
        const tx = x + c * cellW;
        const ty = y + r * cellH;
        const width = Math.max(1, cellW);
        const height = Math.max(1, cellH);
        const mask = currentMaze.wallNeighborMasks?.[r]?.[c] || 0;
        ctx.fillStyle = MAZE_THEME.brickBase;
        ctx.fillRect(tx, ty, width, height);
        ctx.strokeStyle = 'rgba(104, 169, 247, 0.58)';
        ctx.lineWidth = Math.max(0.35, Math.min(0.8, cellW * 0.12));
        ctx.beginPath();
        if ((mask & 2) === 0) { ctx.moveTo(tx, ty); ctx.lineTo(tx + width, ty); }
        if ((mask & 4) === 0) { ctx.moveTo(tx, ty + height); ctx.lineTo(tx + width, ty + height); }
        if ((mask & 8) === 0) { ctx.moveTo(tx, ty); ctx.lineTo(tx, ty + height); }
        if ((mask & 16) === 0) { ctx.moveTo(tx + width, ty); ctx.lineTo(tx + width, ty + height); }
        ctx.stroke();
      }
    }
  }

  // Start and finish markers use the circuit's blue and amber accents.
  ctx.fillStyle = MAZE_THEME.startLight;
  ctx.fillRect(
    x + currentMaze.start.x * cellW - 1,
    y + currentMaze.start.y * cellH - 1,
    Math.max(4, cellW + 2),
    Math.max(4, cellH + 2)
  );

  ctx.fillStyle = MAZE_THEME.curbYellow;
  ctx.fillRect(
    x + currentMaze.finish.x * cellW - 1,
    y + currentMaze.finish.y * cellH - 1,
    Math.max(4, cellW + 2),
    Math.max(4, cellH + 2)
  );

  // Player Trail
  if (carTrailPath.length > 1) {
    ctx.strokeStyle = MAZE_THEME.curbAccent;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x + carTrailPath[0].x * scaleX, y + carTrailPath[0].y * scaleY);
    for (let i = 1; i < carTrailPath.length; i++) {
      ctx.lineTo(x + carTrailPath[i].x * scaleX, y + carTrailPath[i].y * scaleY);
    }
    ctx.stroke();
  }

  // Opponent Ghosts on Minimap
  for (let sid in multiplayerGhosts) {
    const g = multiplayerGhosts[sid];
    ctx.fillStyle = g.color || MAZE_THEME.curbYellow;
    ctx.beginPath();
    ctx.arc(x + g.x * scaleX, y + g.y * scaleY, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Player Position Arrow
  const carMinimapX = x + car.x * scaleX;
  const carMinimapY = y + car.y * scaleY;
  ctx.save();
  ctx.translate(carMinimapX, carMinimapY);
  ctx.rotate(car.angle);
  ctx.fillStyle = MAZE_THEME.curbYellow;
  ctx.beginPath();
  ctx.moveTo(0, -5);
  ctx.lineTo(3.5, 3.5);
  ctx.lineTo(-3.5, 3.5);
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
  fullMapCtx.fillStyle = MAZE_THEME.outerVoid;
  fullMapCtx.fillRect(0, 0, containerW, containerH);

  const baseTileSize = Math.min(containerW / (currentMaze.cols + 2), containerH / (currentMaze.rows + 2));
  const tileSize = baseTileSize * fullMapState.zoom;
  const mapWidth = tileSize * currentMaze.cols;
  const mapHeight = tileSize * currentMaze.rows;

  const offsetX = (containerW - mapWidth) / 2 + fullMapState.panX;
  const offsetY = (containerH - mapHeight) / 2 + fullMapState.panY;

  fullMapCtx.save();

  drawOuterMazeDepth(fullMapCtx, offsetX, offsetY, mapWidth, mapHeight, tileSize);
  drawMazeSurface(fullMapCtx, currentMaze, tileSize, offsetX, offsetY);

  // Draw Start Tile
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

  // Draw Car's Driven Trail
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

  // Draw Multiplayer Ghosts on Full Map
  for (let sid in multiplayerGhosts) {
    const g = multiplayerGhosts[sid];
    const gx = worldToMapX(g.x);
    const gy = worldToMapY(g.y);
    fullMapCtx.fillStyle = g.color || '#facc15';
    fullMapCtx.beginPath();
    fullMapCtx.arc(gx, gy, Math.max(4, tileSize * 0.35), 0, Math.PI * 2);
    fullMapCtx.fill();
  }

  // Draw Current Car Position & Heading Arrow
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

  // In Singleplayer, pause freezes physics & timer.
  // In Multiplayer, the race timer and world never stop even if the pause overlay is open!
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

  renderWorld();

  // Keep full map live-updated if it is currently open while racing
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
