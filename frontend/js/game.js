/**
 * game.js
 * -------
 * Core 2D maze racing engine handling deterministic seeded maze generation,
 * 1300-level standard and night-drive campaign progression, multiplayer
 * normal and night-drive dark mazes, fixed-timestep vehicle physics,
 * collision penalties, brick-wall & curb-lined road rendering, realistic
 * outer-maze ground depth, continuous yellow-trimmed wall borders & corners,
 * minimal minimap & full-map views, persisted navigation/control positions,
 * and touch/keyboard input bindings.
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

const MAZE_THEME = {
  outerVoid: '#040811',
  outerGroundBase: '#0a1424',
  outerGroundMid: '#102038',
  outerGroundRim: '#193152',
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
let outerTerrainPattern = null;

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

function createOuterTerrainPattern() {
  const tCanvas = document.createElement('canvas');
  tCanvas.width = 220;
  tCanvas.height = 220;
  const tCtx = tCanvas.getContext('2d');
  tCtx.fillStyle = MAZE_THEME.outerGroundBase;
  tCtx.fillRect(0, 0, 220, 220);

  let seed = 6153;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  // Organic dark ground grain, mineral speckles, and natural terrain variation
  for (let i = 0; i < 3200; i++) {
    const gx = Math.floor(rand() * 220);
    const gy = Math.floor(rand() * 220);
    const roll = rand();
    tCtx.fillStyle = roll < 0.22
      ? 'rgba(165, 196, 232, 0.036)'
      : (roll < 0.72 ? 'rgba(2, 5, 11, 0.36)' : 'rgba(32, 63, 104, 0.055)');
    tCtx.fillRect(gx, gy, roll > 0.88 ? 2.2 : 1.35, roll > 0.88 ? 2.2 : 1.35);
  }

  for (let i = 0; i < 16; i++) {
    const px = rand() * 220;
    const py = rand() * 220;
    const rad = 18 + rand() * 32;
    const grad = tCtx.createRadialGradient(px, py, 2, px, py, rad);
    grad.addColorStop(0, i % 2 === 0 ? 'rgba(24, 47, 82, 0.22)' : 'rgba(3, 7, 15, 0.28)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    tCtx.fillStyle = grad;
    tCtx.beginPath();
    tCtx.arc(px, py, rad, 0, Math.PI * 2);
    tCtx.fill();
  }

  return ctx.createPattern(tCanvas, 'repeat');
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
  outerTerrainPattern = createOuterTerrainPattern();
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
  // Realistic dark terrain / foundation apron outside the maze walls:
  // textured dark ground, subtle directional lighting, layered earth terraces,
  // deep drop shadows, and soft radial falloff into the outer void.
  const cx = offsetX + mazeWidth * 0.5;
  const cy = offsetY + mazeHeight * 0.5;
  const outerMargin = tileSize * 8.5;
  const ox = offsetX - outerMargin;
  const oy = offsetY - outerMargin;
  const ow = mazeWidth + outerMargin * 2;
  const oh = mazeHeight + outerMargin * 2;

  context.save();

  // Base dark ground wash with top-left directional illumination
  const baseGrad = context.createLinearGradient(ox, oy, ox + ow, oy + oh);
  baseGrad.addColorStop(0, '#12223b');
  baseGrad.addColorStop(0.5, '#091221');
  baseGrad.addColorStop(1, '#03060c');
  context.fillStyle = baseGrad;
  context.fillRect(ox, oy, ow, oh);

  if (outerTerrainPattern) {
    context.save();
    context.globalAlpha = 0.85;
    context.fillStyle = outerTerrainPattern;
    context.fillRect(ox, oy, ow, oh);
    context.restore();
  }

  // Layered ground / foundation terraces with grounded drop shadows
  const terraces = [
    { pad: tileSize * 5.6, fill: 'rgba(12, 24, 43, 0.72)', shadow: tileSize * 0.45, highlight: 'rgba(147, 197, 253, 0.08)' },
    { pad: tileSize * 3.3, fill: 'rgba(16, 31, 55, 0.82)', shadow: tileSize * 0.36, highlight: 'rgba(147, 197, 253, 0.13)' },
    { pad: tileSize * 1.35, fill: 'rgba(21, 40, 70, 0.90)', shadow: tileSize * 0.28, highlight: 'rgba(147, 197, 253, 0.19)' }
  ];

  for (let i = 0; i < terraces.length; i++) {
    const t = terraces[i];
    const tx = offsetX - t.pad;
    const ty = offsetY - t.pad;
    const tw = mazeWidth + t.pad * 2;
    const th = mazeHeight + t.pad * 2;

    // Soft shadow cast downward and to the right onto the outer ground
    const vShadow = context.createLinearGradient(0, ty + th - t.shadow * 0.6, 0, ty + th + t.shadow * 0.9);
    vShadow.addColorStop(0, 'rgba(1, 3, 8, 0.72)');
    vShadow.addColorStop(1, 'rgba(1, 3, 8, 0)');
    context.fillStyle = vShadow;
    context.fillRect(tx - t.shadow * 0.3, ty + th - t.shadow * 0.6, tw + t.shadow * 0.6, t.shadow * 1.5);

    const hShadow = context.createLinearGradient(tx + tw - t.shadow * 0.6, 0, tx + tw + t.shadow * 0.9, 0);
    hShadow.addColorStop(0, 'rgba(1, 3, 8, 0.70)');
    hShadow.addColorStop(1, 'rgba(1, 3, 8, 0)');
    context.fillStyle = hShadow;
    context.fillRect(tx + tw - t.shadow * 0.6, ty, t.shadow * 1.5, th);

    context.fillStyle = t.fill;
    context.fillRect(tx, ty, tw, th);

    // Subtle sunlit top-left edge and dark retaining bottom-right bevel
    context.strokeStyle = t.highlight;
    context.lineWidth = Math.max(1, tileSize * 0.02);
    context.strokeRect(tx + 0.5, ty + 0.5, tw - 1, th - 1);

    const ledgeThick = Math.max(2, tileSize * 0.045);
    context.fillStyle = 'rgba(2, 5, 11, 0.52)';
    context.fillRect(tx, ty + th - ledgeThick, tw, ledgeThick);
    context.fillRect(tx + tw - ledgeThick, ty, ledgeThick, th);
  }

  // Deep ambient occlusion / contact shadow right beneath the raised maze walls
  const occlude = Math.max(20, tileSize * 0.62);
  const topOcclude = context.createLinearGradient(0, offsetY - occlude, 0, offsetY);
  topOcclude.addColorStop(0, 'rgba(1, 3, 8, 0)');
  topOcclude.addColorStop(1, 'rgba(1, 3, 8, 0.88)');
  context.fillStyle = topOcclude;
  context.fillRect(offsetX - occlude, offsetY - occlude, mazeWidth + occlude * 2, occlude);

  const botOcclude = context.createLinearGradient(0, offsetY + mazeHeight, 0, offsetY + mazeHeight + occlude * 1.35);
  botOcclude.addColorStop(0, 'rgba(1, 3, 8, 0.94)');
  botOcclude.addColorStop(1, 'rgba(1, 3, 8, 0)');
  context.fillStyle = botOcclude;
  context.fillRect(offsetX - occlude, offsetY + mazeHeight, mazeWidth + occlude * 2, occlude * 1.35);

  const leftOcclude = context.createLinearGradient(offsetX - occlude, 0, offsetX, 0);
  leftOcclude.addColorStop(0, 'rgba(1, 3, 8, 0)');
  leftOcclude.addColorStop(1, 'rgba(1, 3, 8, 0.88)');
  context.fillStyle = leftOcclude;
  context.fillRect(offsetX - occlude, offsetY, occlude, mazeHeight);

  const rightOcclude = context.createLinearGradient(offsetX + mazeWidth, 0, offsetX + mazeWidth + occlude * 1.35, 0);
  rightOcclude.addColorStop(0, 'rgba(1, 3, 8, 0.94)');
  rightOcclude.addColorStop(1, 'rgba(1, 3, 8, 0)');
  context.fillStyle = rightOcclude;
  context.fillRect(offsetX + mazeWidth, offsetY, occlude * 1.35, mazeHeight);

  // Natural radial vignette fading outer terrain into the deep dark void
  const maxDim = Math.max(mazeWidth, mazeHeight);
  const minDim = Math.min(mazeWidth, mazeHeight);
  const vignette = context.createRadialGradient(cx, cy, minDim * 0.44, cx, cy, maxDim * 0.92);
  vignette.addColorStop(0, 'rgba(3, 6, 12, 0)');
  vignette.addColorStop(0.7, 'rgba(3, 6, 12, 0.36)');
  vignette.addColorStop(1, 'rgba(3, 6, 12, 0.92)');
  context.fillStyle = vignette;
  context.fillRect(ox, oy, ow, oh);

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

  // Dark outer mortar bevel + continuous solid yellow border line beside the curb
  const mortarT = Math.max(1.5, Math.min(2.6, size * 0.035));
  const yellowLineT = Math.max(1.8, Math.min(3.2, size * 0.044));

  context.fillStyle = '#060c15';
  if (!topW) context.fillRect(x, y, size, mortarT);
  if (!botW) context.fillRect(x, y + size - mortarT, size, mortarT);
  if (!leftW) context.fillRect(x, y, mortarT, size);
  if (!rightW) context.fillRect(x + size - mortarT, y, mortarT, size);

  context.fillStyle = MAZE_THEME.curbYellow;
  if (!topW) context.fillRect(x, y + mortarT, size, yellowLineT);
  if (!botW) context.fillRect(x, y + size - mortarT - yellowLineT, size, yellowLineT);
  if (!leftW) context.fillRect(x + mortarT, y, yellowLineT, size);
  if (!rightW) context.fillRect(x + size - mortarT - yellowLineT, y, yellowLineT, size);
}

function drawApexCurb(context, x, y, length, side, phase = 0, spanStart = 0, spanEnd = length) {
  const span = Math.max(0, spanEnd - spanStart);
  if (span <= 0) return;

  // Consistent integer segment count across tiles so the blue/yellow pattern is uniform
  const segCount = Math.max(4, Math.round(length / 8.75));
  const segLen = length / segCount;
  const thickness = Math.max(2.6, Math.min(6.8, length * 0.098));

  context.save();
  context.beginPath();
  if (side === 'top') {
    context.rect(x + spanStart - 0.5, y - 0.5, span + 1.0, thickness + 1.0);
  } else if (side === 'bottom') {
    context.rect(x + spanStart - 0.5, y - thickness - 0.5, span + 1.0, thickness + 1.0);
  } else if (side === 'left') {
    context.rect(x - 0.5, y + spanStart - 0.5, thickness + 1.0, span + 1.0);
  } else if (side === 'right') {
    context.rect(x - thickness - 0.5, y + spanStart - 0.5, thickness + 1.0, span + 1.0);
  }
  context.clip();

  for (let i = 0; i < segCount; i++) {
    context.fillStyle = (i + phase) % 2 === 0 ? MAZE_THEME.curbBlue : MAZE_THEME.curbYellow;
    const sx = x + i * segLen;
    const sy = y + i * segLen;
    if (side === 'top') {
      context.fillRect(sx - 0.3, y, segLen + 0.8, thickness);
    } else if (side === 'bottom') {
      context.fillRect(sx - 0.3, y - thickness, segLen + 0.8, thickness);
    } else if (side === 'left') {
      context.fillRect(x, sy - 0.3, thickness, segLen + 0.8);
    } else if (side === 'right') {
      context.fillRect(x - thickness, sy - 0.3, thickness, segLen + 0.8);
    }
  }

  // Continuous solid yellow trim line directly along the border edge
  context.fillStyle = MAZE_THEME.curbYellow;
  const trimT = Math.max(1.2, Math.min(2.2, length * 0.03));
  if (side === 'top') {
    context.fillRect(x + spanStart - 0.5, y + thickness - trimT * 0.4, span + 1.0, trimT);
  } else if (side === 'bottom') {
    context.fillRect(x + spanStart - 0.5, y - thickness - trimT * 0.6, span + 1.0, trimT);
  } else if (side === 'left') {
    context.fillRect(x + thickness - trimT * 0.4, y + spanStart - 0.5, trimT, span + 1.0);
  } else if (side === 'right') {
    context.fillRect(x - thickness - trimT * 0.6, y + spanStart - 0.5, trimT, span + 1.0);
  }

  context.restore();
}

function drawWallCornerBraces(context, r, c, x, y, size, maze = currentMaze) {
  const mask = maze.wallNeighborMasks?.[r]?.[c] || 0;
  const topW = (mask & 2) !== 0;
  const botW = (mask & 4) !== 0;
  const leftW = (mask & 8) !== 0;
  const rightW = (mask & 16) !== 0;
  const diagTL = (mask & 32) !== 0;
  const diagTR = (mask & 64) !== 0;
  const diagBL = (mask & 128) !== 0;
  const diagBR = (mask & 256) !== 0;

  const braceLen = Math.max(7, Math.min(14, size * 0.19));
  const braceW = Math.max(2.0, Math.min(3.8, size * 0.052));

  context.save();
  context.lineCap = 'square';

  const drawBrace = (cx, cy, dx, dy) => {
    const endX = cx + dx * braceLen;
    const endY = cy + dy * braceLen;
    context.strokeStyle = 'rgba(4, 8, 15, 0.78)';
    context.lineWidth = braceW + 1.8;
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(endX, endY);
    context.stroke();

    context.strokeStyle = MAZE_THEME.curbYellow;
    context.lineWidth = braceW;
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(endX, endY);
    context.stroke();
  };

  // Diagonal corner braces at exposed outer brick corners matching the reference design
  if (!topW && !leftW && !diagTL) drawBrace(x + 1, y + 1, -1, -1);
  if (!topW && !rightW && !diagTR) drawBrace(x + size - 1, y + 1, 1, -1);
  if (!botW && !leftW && !diagBL) drawBrace(x + 1, y + size - 1, -1, 1);
  if (!botW && !rightW && !diagBR) drawBrace(x + size - 1, y + size - 1, 1, 1);

  context.restore();
}

function drawInsideCornerTrim(context, x, y, size, mask) {
  const wallTop = (mask & 2) !== 0;
  const wallBottom = (mask & 4) !== 0;
  const wallLeft = (mask & 8) !== 0;
  const wallRight = (mask & 16) !== 0;

  const curbT = Math.max(2.6, Math.min(6.8, size * 0.098));
  const cornerLen = Math.max(6.5, Math.min(14.5, size * 0.2));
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

    // Seamless corner block joining perpendicular curbs with zero gap
    const blockX = cn.sx > 0 ? x : x + size - curbT;
    const blockY = cn.sy > 0 ? y : y + size - curbT;
    context.fillStyle = MAZE_THEME.curbYellow;
    context.fillRect(blockX - 0.4, blockY - 0.4, curbT + 0.8, curbT + 0.8);

    // Recessed corner pocket shading
    const grad = context.createRadialGradient(cn.cx, cn.cy, 0.5, cn.cx, cn.cy, cornerLen * 1.1);
    grad.addColorStop(0, 'rgba(3, 6, 12, 0.55)');
    grad.addColorStop(1, 'rgba(3, 6, 12, 0)');
    context.fillStyle = grad;
    context.beginPath();
    context.arc(cn.cx, cn.cy, cornerLen * 1.1, 0, Math.PI * 2);
    context.fill();

    // Crisp right-angle corner trim meeting both curb edges cleanly
    context.strokeStyle = MAZE_THEME.curbYellow;
    context.lineWidth = Math.max(1.2, size * 0.026);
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
          drawWallCornerBraces(context, r, c, x, y, tileSize, maze);
        } else {
          drawRoadTile(context, r, c, x, y, tileSize, maze);
        }
      }
    }
  }

  // Pass 2: Continuous road-to-wall curbs with uniform pattern, zero gaps, and crisp corners.
  const curbT = Math.max(2.6, Math.min(6.8, tileSize * 0.098));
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
  // Minimal flat minimap surface
  ctx.fillStyle = '#0b1220';
  ctx.fillRect(x, y, mapSize, mapSize);
  ctx.strokeStyle = 'rgba(104, 169, 247, 0.45)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, mapSize, mapSize);

  const cellW = mapSize / currentMaze.cols;
  const cellH = mapSize / currentMaze.rows;
  const scaleX = mapSize / (currentMaze.cols * TILE_SIZE);
  const scaleY = mapSize / (currentMaze.rows * TILE_SIZE);

  // Minimal wall blocks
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

  // Minimal Start & Finish markers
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

  // Player Trail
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

  // Opponent Ghosts on Minimap
  for (let sid in multiplayerGhosts) {
    const g = multiplayerGhosts[sid];
    ctx.fillStyle = g.color || MAZE_THEME.curbYellow;
    ctx.beginPath();
    ctx.arc(x + g.x * scaleX, y + g.y * scaleY, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Player Position Marker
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

  // Minimal full-map backdrop & clean wall/road blocks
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

  // Draw Start & Finish Tiles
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
