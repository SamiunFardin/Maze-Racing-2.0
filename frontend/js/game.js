// game.js (MODIFIED — upgraded maze walls & roads, detailed car + mods, crisp countdown)
/**
 * game.js
 * -------
 * Core 2D maze racing engine handling deterministic seeded maze generation,
 * 1300-level standard and night-drive campaign progression, multiplayer
 * normal and night-drive dark mazes, fixed-timestep vehicle physics,
 * collision penalties, upgraded brick-wall & curb-lined road rendering,
 * detailed customizable car rendering, crisp pre-race countdown display,
 * viewport-culled canvas rendering, minimap/zoomable full-map views,
 * persisted navigation/control positions, and touch/keyboard input bindings.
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
  spoiler: 'gt',
  rimStyle: 'sport',
  headlightTint: '#fef08a',
  underglow: 'none',
  isColliding: false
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
let activeCountdownInterval = null;
let activeCountdownFinishTimeout = null;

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
  outerVoid: '#070c14',
  brickBase: '#1b3358',
  brickAlt: '#172c4d',
  brickHighlight: '#93c5fd',
  brickMortar: '#09111d',
  roadAsphalt: '#161f2b',
  roadEdgeShadow: '#060a12',
  roadLaneDash: 'rgba(255, 202, 40, 0.72)',
  curbYellow: '#f5b000',
  curbBlue: '#1e5aa8',
  curbAccent: '#68a9f7',
  startLight: '#3b82f6',
  startDark: '#0f172a',
  finishLight: '#f59e0b',
  finishDark: '#111827'
};

const UNDERGLOW_COLORS = {
  none: null,
  blue: 'rgba(59, 130, 246, 0.65)',
  amber: 'rgba(245, 176, 0, 0.68)',
  cyan: 'rgba(34, 211, 238, 0.65)',
  crimson: 'rgba(244, 63, 94, 0.65)'
};

let asphaltPattern = null;
let wallBrickPattern = null;

function createAsphaltPattern() {
  const pCanvas = document.createElement('canvas');
  pCanvas.width = 140;
  pCanvas.height = 140;
  const pCtx = pCanvas.getContext('2d');
  pCtx.fillStyle = MAZE_THEME.roadAsphalt;
  pCtx.fillRect(0, 0, 140, 140);

  let seed = 4219;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < 2100; i++) {
    const gx = Math.floor(rand() * 140);
    const gy = Math.floor(rand() * 140);
    const roll = rand();
    pCtx.fillStyle = roll < 0.2
      ? 'rgba(203, 213, 225, 0.065)'
      : (roll < 0.68 ? 'rgba(4, 7, 13, 0.32)' : 'rgba(75, 145, 232, 0.05)');
    pCtx.fillRect(gx, gy, roll < 0.68 ? 1.5 : 1.3, roll < 0.68 ? 1.5 : 1.3);
  }

  for (let i = 0; i < 10; i++) {
    const px = rand() * 140;
    const py = rand() * 140;
    const rx = 10 + rand() * 16;
    const ry = 4 + rand() * 7;
    const patch = pCtx.createRadialGradient(px, py, 1, px, py, rx);
    patch.addColorStop(0, 'rgba(148, 163, 184, 0.05)');
    patch.addColorStop(1, 'rgba(148, 163, 184, 0)');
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

  const brickShades = ['#1d3861', '#224170', '#182e50', '#27497d', '#1b3459'];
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
      bCtx.fillStyle = 'rgba(147, 197, 253, 0.20)';
      bCtx.fillRect(bx, by, bw, 1.5);
      bCtx.fillStyle = 'rgba(147, 197, 253, 0.10)';
      bCtx.fillRect(bx, by, 1.2, bh);
      bCtx.fillStyle = 'rgba(3, 6, 12, 0.52)';
      bCtx.fillRect(bx, by + bh - 1.6, bw, 1.6);

      for (let g = 0; g < 10; g++) {
        bCtx.fillStyle = rand() > 0.5 ? 'rgba(255, 202, 40, 0.045)' : 'rgba(4, 7, 14, 0.28)';
        bCtx.fillRect(bx + 2 + rand() * (bw - 4), by + 2 + rand() * (bh - 4), 1.3, 1.3);
      }
    }
  }
  return ctx.createPattern(bCanvas, 'repeat');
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
  if (!menuBgMazeCanvas) menuBgMazeCanvas = document.createElement('canvas');
  menuBgMazeCanvas.width = menuBgMaze.cols * cellSize;
  menuBgMazeCanvas.height = menuBgMaze.rows * cellSize;
  const cacheContext = menuBgMazeCanvas.getContext('2d');
  cacheContext.fillStyle = MAZE_THEME.outerVoid;
  cacheContext.fillRect(0, 0, menuBgMazeCanvas.width, menuBgMazeCanvas.height);
  drawMazeSurface(cacheContext, menuBgMaze, cellSize);
  drawCheckeredZone(
    cacheContext,
    menuBgMaze.start.x * cellSize,
    menuBgMaze.start.y * cellSize,
    cellSize,
    'rgba(104, 169, 247, 0.55)',
    'rgba(15, 23, 42, 0.85)',
    MAZE_THEME.startLight,
    4
  );
  drawCheckeredZone(
    cacheContext,
    menuBgMaze.finish.x * cellSize,
    menuBgMaze.finish.y * cellSize,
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
  const mazeWidth = menuBgMaze.cols * cellSize;
  const mazeHeight = menuBgMaze.rows * cellSize;
  const viewOffsetX = Math.max(0, (width - mazeWidth) / 2);
  const viewOffsetY = Math.max(0, (height - mazeHeight) / 2);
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
  const carX = (from.x + (to.x - from.x) * fraction) * cellSize;
  const carY = (from.y + (to.y - from.y) * fraction) * cellSize;
  const angle = Math.atan2(to.y - from.y, to.x - from.x) + Math.PI / 2;
  const targetX = Math.max(0, Math.min(mazeWidth - width, carX - width / 2));
  const targetY = Math.max(0, Math.min(mazeHeight - height, carY - height / 2));
  const cameraEase = menuBgReducedMotion ? 1 : 0.055;
  menuBgCamera.x += (targetX - menuBgCamera.x) * cameraEase;
  menuBgCamera.y += (targetY - menuBgCamera.y) * cameraEase;

  const context = menuBgContext;
  context.clearRect(0, 0, width, height);
  context.fillStyle = MAZE_THEME.outerVoid;
  context.fillRect(0, 0, width, height);

  const sourceX = Math.max(0, Math.min(mazeWidth - 1, menuBgCamera.x));
  const sourceY = Math.max(0, Math.min(mazeHeight - 1, menuBgCamera.y));
  const sourceWidth = Math.min(width, mazeWidth - sourceX);
  const sourceHeight = Math.min(height, mazeHeight - sourceY);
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
      menuBgPath[0].x * cellSize - menuBgCamera.x + viewOffsetX,
      menuBgPath[0].y * cellSize - menuBgCamera.y + viewOffsetY
    );
    for (let i = 1; i <= visiblePathEnd; i++) {
      context.lineTo(
        menuBgPath[i].x * cellSize - menuBgCamera.x + viewOffsetX,
        menuBgPath[i].y * cellSize - menuBgCamera.y + viewOffsetY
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
  context.shadowColor = 'rgba(255, 202, 40, 0.8)';
  context.shadowBlur = 12;
  context.fillStyle = '#f5b000';
  context.strokeStyle = '#fff1b8';
  context.lineWidth = 1.4;
  context.beginPath();
  context.roundRect(-7, -13, 14, 26, 4);
  context.fill();
  context.stroke();
  context.shadowBlur = 0;
  context.fillStyle = '#10213a';
  context.strokeStyle = '#68a9f7';
  context.lineWidth = 1;
  context.beginPath();
  context.roundRect(-4.5, -6, 9, 10, 3);
  context.fill();
  context.stroke();
  context.fillStyle = '#fff3c4';
  context.fillRect(-4.5, -10.5, 2.5, 1.5);
  context.fillRect(2, -10.5, 2.5, 1.5);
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
    if (menuBgReducedMotion && menuBgCanvas.style.display !== 'none') {
      renderMenuBackgroundFrame();
    }
  });
  document.addEventListener('visibilitychange', syncMenuBackgroundAnimation);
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
  syncMenuBackgroundAnimation();
}

window.addEventListener('load', () => {
  asphaltPattern = createAsphaltPattern();
  wallBrickPattern = createWallBrickPattern();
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
    el.addEventListener('touchstart', start); el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    el.addEventListener('mousedown', start); el.addEventListener('mouseup', end); el.addEventListener('mouseleave', end);
  };
  bindPedal('btn-pedal-gas', 'gas');
  bindPedal('btn-pedal-brake', 'brake');

  const bindSteer = (id, dir) => {
    const el = document.getElementById(id);
    if (!el) return;
    const setDir = (val) => { if (dir === 'left') inputs.steerLeft = val; else inputs.steerRight = val; };
    const start = (e) => { e.preventDefault(); setDir(true); el.classList.add('active'); };
    const end = (e) => { e.preventDefault(); setDir(false); el.classList.remove('active'); };
    el.addEventListener('touchstart', start); el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    el.addEventListener('mousedown', start); el.addEventListener('mouseup', end); el.addEventListener('mouseleave', end);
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

function clearActiveCountdown() {
  if (activeCountdownInterval !== null) {
    clearInterval(activeCountdownInterval);
    activeCountdownInterval = null;
  }
  if (activeCountdownFinishTimeout !== null) {
    clearTimeout(activeCountdownFinishTimeout);
    activeCountdownFinishTimeout = null;
  }
  const countdownModal = document.getElementById('modal-countdown');
  if (countdownModal) {
    countdownModal.classList.add('hidden');
  }
}

window.clearActiveCountdown = clearActiveCountdown;

function updateCountdownDisplay(numElem, labelElem, badgeElem, text, subtext, isGo = false) {
  if (numElem) {
    numElem.innerText = text;
    numElem.className = isGo
      ? 'text-7xl font-black italic tracking-wider text-emerald-400 drop-shadow-[0_4px_18px_rgba(52,211,153,0.55)] scale-110 transition-transform duration-150'
      : 'text-7xl font-black italic tracking-wider text-amber-400 neon-text transition-transform duration-150';
  }
  if (labelElem && subtext) {
    labelElem.innerText = subtext;
  }
  if (badgeElem) {
    badgeElem.innerText = isGo ? 'LIGHTS OUT • RACE LIVE' : 'PRE-RACE GRID COUNTDOWN';
    badgeElem.className = isGo
      ? 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-emerald-950/90 text-emerald-300 border border-emerald-400/50'
      : 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-slate-900/90 text-amber-300 border border-amber-400/40';
  }
}

function prepareAndStartLevel(mazeConfig) {
  clearActiveCountdown();
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  gameActive = false;
  isPaused = false;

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

  inputs.gas = false;
  inputs.brake = false;
  inputs.steerLeft = false;
  inputs.steerRight = false;

  document.querySelectorAll('[id^="modal-"]').forEach(m => m.classList.add('hidden'));

  const countdownModal = document.getElementById('modal-countdown');
  const numElem = document.getElementById('countdown-number');
  const labelElem = document.getElementById('countdown-subtext');
  const badgeElem = document.getElementById('countdown-stage-badge');
  const tipElem = document.getElementById('countdown-tip-text');

  if (tipElem) tipElem.innerText = getRandomTip();

  let count = 3;
  updateCountdownDisplay(numElem, labelElem, badgeElem, String(count), 'Get ready on the starting grid...', false);
  if (countdownModal) countdownModal.classList.remove('hidden');
  audioEngine.playCountdownTick(count);

  activeCountdownInterval = setInterval(() => {
    count -= 1;
    if (count > 0) {
      updateCountdownDisplay(numElem, labelElem, badgeElem, String(count), 'Engine revving • Hold position...', false);
      audioEngine.playCountdownTick(count);
    } else if (count === 0) {
      if (activeCountdownInterval !== null) {
        clearInterval(activeCountdownInterval);
        activeCountdownInterval = null;
      }
      updateCountdownDisplay(numElem, labelElem, badgeElem, 'GO!', 'Floor it through the maze!', true);
      audioEngine.playLaunchGoSound();
      activeCountdownFinishTimeout = setTimeout(() => {
        activeCountdownFinishTimeout = null;
        if (countdownModal) countdownModal.classList.add('hidden');
        startGameLoop();
      }, 450);
    }
  }, 850);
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
  if (lastPoint && Math.hypot(car.x - lastPoint.x, car.y - lastPoint.y) > 10) {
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

function drawBrickWallTile(context, r, c, x, y, size, maze = currentMaze) {
  fillScaledSurfaceTile(context, wallBrickPattern, MAZE_THEME.brickBase, x, y, size);

  // Subtle inset masonry courses & highlight rib for richer wall depth
  context.save();
  context.strokeStyle = 'rgba(147, 197, 253, 0.08)';
  context.lineWidth = Math.max(0.6, size * 0.014);
  const courseStep = size / 3;
  for (let i = 1; i < 3; i++) {
    const cy = y + i * courseStep;
    context.beginPath();
    context.moveTo(x + 2, cy);
    context.lineTo(x + size - 2, cy);
    context.stroke();
  }
  context.restore();

  const mask = maze.wallNeighborMasks?.[r]?.[c];
  if (!mask) return;
  const topW = (mask & 2) !== 0;
  const botW = (mask & 4) !== 0;
  const leftW = (mask & 8) !== 0;
  const rightW = (mask & 16) !== 0;
  const trimW = Math.min(5.5, size * 0.08);
  const edgeDepth = Math.min(12, size * 0.17);
  const edgeShadow = 'rgba(2, 5, 11, 0.62)';

  if (!topW) {
    const edge = context.createLinearGradient(x, y, x, y + edgeDepth);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = edge;
    context.fillRect(x, y, size, edgeDepth);
  }
  if (!botW) {
    const edge = context.createLinearGradient(x, y + size, x, y + size - edgeDepth);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = edge;
    context.fillRect(x, y + size - edgeDepth, size, edgeDepth);
  }
  if (!leftW) {
    const edge = context.createLinearGradient(x, y, x + edgeDepth, y);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = edge;
    context.fillRect(x, y, edgeDepth, size);
  }
  if (!rightW) {
    const edge = context.createLinearGradient(x + size, y, x + size - edgeDepth, y);
    edge.addColorStop(0, edgeShadow);
    edge.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = edge;
    context.fillRect(x + size - edgeDepth, y, edgeDepth, size);
  }

  context.fillStyle = '#060b14';
  const rimWidth = Math.min(2.2, size * 0.032);
  if (!topW) context.fillRect(x, y, size, rimWidth);
  if (!botW) context.fillRect(x, y + size - rimWidth, size, rimWidth);
  if (!leftW) context.fillRect(x, y, rimWidth, size);
  if (!rightW) context.fillRect(x + size - rimWidth, y, rimWidth, size);

  context.fillStyle = '#152a4a';
  if (!topW) context.fillRect(x, y + rimWidth, size, trimW);
  if (!botW) context.fillRect(x, y + size - rimWidth - trimW, size, trimW);
  if (!leftW) context.fillRect(x + rimWidth, y, trimW, size);
  if (!rightW) context.fillRect(x + size - rimWidth - trimW, y, trimW, size);

  context.strokeStyle = '#ffca28';
  context.lineWidth = Math.max(0.75, Math.min(1.6, size * 0.024));
  if (!topW) {
    const x1 = leftW ? x : x + trimW;
    const x2 = rightW ? x + size : x + size - trimW;
    context.beginPath();
    context.moveTo(x1, y + rimWidth + trimW);
    context.lineTo(x2, y + rimWidth + trimW);
    context.stroke();
  }
  if (!botW) {
    const x1 = leftW ? x : x + trimW;
    const x2 = rightW ? x + size : x + size - trimW;
    context.beginPath();
    context.moveTo(x1, y + size - rimWidth - trimW);
    context.lineTo(x2, y + size - rimWidth - trimW);
    context.stroke();
  }
  if (!leftW) {
    const y1 = topW ? y : y + trimW;
    const y2 = botW ? y + size : y + size - trimW;
    context.beginPath();
    context.moveTo(x + rimWidth + trimW, y1);
    context.lineTo(x + rimWidth + trimW, y2);
    context.stroke();
  }
  if (!rightW) {
    const y1 = topW ? y : y + trimW;
    const y2 = botW ? y + size : y + size - trimW;
    context.beginPath();
    context.moveTo(x + size - rimWidth - trimW, y1);
    context.lineTo(x + size - rimWidth - trimW, y2);
    context.stroke();
  }

  const capSize = Math.min(12.5, size * 0.185);
  if (capSize >= 3) {
    const drawCornerCap = (cx, cy) => {
      context.save();
      context.fillStyle = '#0d1b30';
      context.beginPath();
      context.roundRect(cx - capSize / 2, cy - capSize / 2, capSize, capSize, capSize * 0.22);
      context.fill();
      context.strokeStyle = '#68a9f7';
      context.lineWidth = Math.max(0.65, Math.min(1.4, size * 0.02));
      context.stroke();
      context.fillStyle = '#ffca28';
      context.beginPath();
      const core = capSize * 0.28;
      context.roundRect(cx - core / 2, cy - core / 2, core, core, core * 0.22);
      context.fill();
      context.restore();
    };

    if (!topW && !leftW) drawCornerCap(x, y);
    if (!topW && !rightW) drawCornerCap(x + size, y);
    if (!botW && !leftW) drawCornerCap(x, y + size);
    if (!botW && !rightW) drawCornerCap(x + size, y + size);
  }
}

function drawApexCurb(context, x, y, length, side, phase = 0) {
  const segCount = Math.max(4, Math.round(length / 9));
  const segLen = length / segCount;
  const thickness = Math.max(0.4, Math.min(5.5, length * 0.08));
  for (let i = 0; i < segCount; i++) {
    context.fillStyle = (i + phase) % 2 === 0 ? MAZE_THEME.curbBlue : MAZE_THEME.curbYellow;
    if (side === 'top') {
      context.fillRect(x + i * segLen, y, segLen + 0.5, thickness);
    } else if (side === 'bottom') {
      context.fillRect(x + i * segLen, y - thickness, segLen + 0.5, thickness);
    } else if (side === 'left') {
      context.fillRect(x, y + i * segLen, thickness, segLen + 0.5);
    } else if (side === 'right') {
      context.fillRect(x - thickness, y + i * segLen, thickness, segLen + 0.5);
    }
  }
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
  const shadowDepth = Math.min(14, size * 0.2);

  if (wallTop) {
    const gradient = context.createLinearGradient(x, y, x, y + shadowDepth);
    gradient.addColorStop(0, 'rgba(2, 5, 11, 0.62)');
    gradient.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = gradient;
    context.fillRect(x, y, size, shadowDepth);
  }
  if (wallBottom) {
    const gradient = context.createLinearGradient(x, y + size, x, y + size - shadowDepth);
    gradient.addColorStop(0, 'rgba(2, 5, 11, 0.62)');
    gradient.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = gradient;
    context.fillRect(x, y + size - shadowDepth, size, shadowDepth);
  }
  if (wallLeft) {
    const gradient = context.createLinearGradient(x, y, x + shadowDepth, y);
    gradient.addColorStop(0, 'rgba(2, 5, 11, 0.62)');
    gradient.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = gradient;
    context.fillRect(x, y, shadowDepth, size);
  }
  if (wallRight) {
    const gradient = context.createLinearGradient(x + size, y, x + size - shadowDepth, y);
    gradient.addColorStop(0, 'rgba(2, 5, 11, 0.62)');
    gradient.addColorStop(1, 'rgba(2, 5, 11, 0)');
    context.fillStyle = gradient;
    context.fillRect(x + size - shadowDepth, y, shadowDepth, size);
  }

  const curbPhase = (r + c) & 1;
  if (wallTop) drawApexCurb(context, x, y, size, 'top', curbPhase);
  if (wallBottom) drawApexCurb(context, x, y + size, size, 'bottom', curbPhase);
  if (wallLeft) drawApexCurb(context, x, y, size, 'left', curbPhase);
  if (wallRight) drawApexCurb(context, x + size, y, size, 'right', curbPhase);

  const laneArms = [];
  if (!wallTop) laneArms.push([cx, y]);
  if (!wallBottom) laneArms.push([cx, y + size]);
  if (!wallLeft) laneArms.push([x, cy]);
  if (!wallRight) laneArms.push([x + size, cy]);

  context.save();
  context.lineCap = 'round';
  context.setLineDash([]);
  // Subtle racing groove along open road arms
  context.strokeStyle = 'rgba(148, 163, 184, 0.06)';
  context.lineWidth = Math.max(1, size * 0.36);
  laneArms.forEach(([endX, endY]) => {
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(endX, endY);
    context.stroke();
  });

  // Crisp side edge guide lines on open corridors
  context.strokeStyle = 'rgba(104, 169, 247, 0.14)';
  context.lineWidth = Math.max(0.6, size * 0.018);
  const edgeOffset = size * 0.24;
  if (!wallTop || !wallBottom) {
    const topY = wallTop ? y + 4 : y;
    const botY = wallBottom ? y + size - 4 : y + size;
    context.beginPath();
    context.moveTo(cx - edgeOffset, topY);
    context.lineTo(cx - edgeOffset, botY);
    context.moveTo(cx + edgeOffset, topY);
    context.lineTo(cx + edgeOffset, botY);
    context.stroke();
  }
  if (!wallLeft || !wallRight) {
    const leftX = wallLeft ? x + 4 : x;
    const rightX = wallRight ? x + size - 4 : x + size;
    context.beginPath();
    context.moveTo(leftX, cy - edgeOffset);
    context.lineTo(rightX, cy - edgeOffset);
    context.moveTo(leftX, cy + edgeOffset);
    context.lineTo(rightX, cy + edgeOffset);
    context.stroke();
  }

  // Centerline dashed marking
  context.setLineDash([size * 0.14, size * 0.12]);
  context.strokeStyle = 'rgba(3, 7, 14, 0.78)';
  context.lineWidth = Math.max(1, size * 0.075);
  laneArms.forEach(([endX, endY]) => {
    context.beginPath();
    context.moveTo(cx, cy);
    context.lineTo(endX, endY);
    context.stroke();
  });
  context.strokeStyle = MAZE_THEME.roadLaneDash;
  context.lineWidth = Math.max(0.7, size * 0.036);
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

  // Lay road details first so wall edges always sit cleanly above their curbs.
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

function drawCarModel(context, width, height, opts = {}) {
  const bodyColor = opts.isColliding ? '#dc2626' : (opts.color || '#3b82f6');
  const trimColor = opts.isColliding ? '#fca5a5' : '#93c5fd';
  const spoiler = opts.spoiler || 'gt';
  const rimStyle = opts.rimStyle || 'sport';
  const headlightTint = opts.isColliding ? '#ef4444' : (opts.headlightTint || '#fef08a');
  const underglow = UNDERGLOW_COLORS[opts.underglow || 'none'] || null;

  context.save();

  // Optional underglow halo
  if (underglow) {
    context.save();
    context.shadowColor = underglow;
    context.shadowBlur = 16;
    context.fillStyle = underglow;
    context.beginPath();
    context.roundRect(-width / 2 - 2, -height / 2 - 1, width + 4, height + 2, 10);
    context.fill();
    context.restore();
  }

  // Wheels & rim styles on all four corners
  const wheelW = 5.5;
  const wheelH = 10.5;
  const wheelPositions = [
    [-width / 2 - 1.5, -height / 2 + 7],
    [width / 2 - wheelW + 1.5, -height / 2 + 7],
    [-width / 2 - 1.5, height / 2 - wheelH - 7],
    [width / 2 - wheelW + 1.5, height / 2 - wheelH - 7]
  ];
  wheelPositions.forEach(([wx, wy]) => {
    context.fillStyle = '#090d16';
    context.beginPath();
    context.roundRect(wx, wy, wheelW, wheelH, 2);
    context.fill();

    if (rimStyle === 'mesh') {
      context.fillStyle = '#cbd5e1';
      context.fillRect(wx + 1.2, wy + 2.2, wheelW - 2.4, wheelH - 4.4);
    } else if (rimStyle === 'turbo') {
      context.fillStyle = '#f5b000';
      context.fillRect(wx + 1.5, wy + 1.8, wheelW - 3, wheelH - 3.6);
    } else {
      context.fillStyle = '#68a9f7';
      context.fillRect(wx + 1.5, wy + 3, wheelW - 3, wheelH - 6);
    }
  });

  // Sculpted chassis body
  context.fillStyle = bodyColor;
  context.strokeStyle = trimColor;
  context.lineWidth = 2.2;
  context.beginPath();
  context.roundRect(-width / 2, -height / 2, width, height, 8);
  context.fill();
  context.stroke();

  // Center racing stripe & hood intake lines
  context.fillStyle = 'rgba(255, 255, 255, 0.22)';
  context.fillRect(-2.2, -height / 2 + 3, 4.4, height - 6);

  // Windshield & cabin canopy
  context.fillStyle = '#0b1526';
  context.strokeStyle = 'rgba(147, 197, 253, 0.45)';
  context.lineWidth = 1.2;
  context.beginPath();
  context.roundRect(-width / 2 + 4, -height / 2 + 11, width - 8, 17, 4);
  context.fill();
  context.stroke();

  // Roof highlight
  context.fillStyle = 'rgba(147, 197, 253, 0.16)';
  context.fillRect(-width / 2 + 6, -height / 2 + 15, width - 12, 5);

  // Customizable rear spoiler / aero wing
  if (spoiler === 'gt') {
    context.fillStyle = '#0f172a';
    context.strokeStyle = '#ffca28';
    context.lineWidth = 1.4;
    context.beginPath();
    context.roundRect(-width / 2 - 2, height / 2 - 6, width + 4, 4.5, 2);
    context.fill();
    context.stroke();
  } else if (spoiler === 'wing') {
    context.fillStyle = '#111827';
    context.strokeStyle = '#68a9f7';
    context.lineWidth = 1.6;
    context.beginPath();
    context.roundRect(-width / 2 - 4, height / 2 - 7, width + 8, 5.5, 2);
    context.fill();
    context.stroke();
    context.fillStyle = '#ffca28';
    context.fillRect(-width / 2 + 2, height / 2 - 6, 2, 4);
    context.fillRect(width / 2 - 4, height / 2 - 6, 2, 4);
  }

  // Front headlights & subtle light cone
  context.fillStyle = headlightTint;
  context.beginPath();
  context.roundRect(-width / 2 + 3, -height / 2 + 1.5, 6.5, 4, 1.5);
  context.roundRect(width / 2 - 9.5, -height / 2 + 1.5, 6.5, 4, 1.5);
  context.fill();

  if (!opts.isGhost) {
    const beam = context.createLinearGradient(0, -height / 2, 0, -height / 2 - 42);
    beam.addColorStop(0, headlightTint + '44');
    beam.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.fillStyle = beam;
    context.beginPath();
    context.moveTo(-width / 2 + 4, -height / 2);
    context.lineTo(width / 2 - 4, -height / 2);
    context.lineTo(width * 0.9, -height / 2 - 42);
    context.lineTo(-width * 0.9, -height / 2 - 42);
    context.closePath();
    context.fill();
  }

  // Rear brake lights
  context.fillStyle = opts.isBraking || opts.isColliding ? '#ff2e4c' : '#991b1b';
  context.fillRect(-width / 2 + 3, height / 2 - 3, 6, 2.5);
  context.fillRect(width / 2 - 9, height / 2 - 3, 6, 2.5);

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
    ctx.globalAlpha = 0.65;
    drawCarModel(ctx, car.width, car.height, {
      color: g.color || '#94a3b8',
      spoiler: 'gt',
      rimStyle: 'sport',
      headlightTint: '#fef08a',
      underglow: 'none',
      isGhost: true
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

  // Render Player's Car at center
  ctx.save();
  ctx.translate(screenCenterX, screenCenterY);
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.beginPath();
  ctx.roundRect(-car.width / 2 + 4, -car.height / 2 + 5, car.width, car.height, 8);
  ctx.fill();

  drawCarModel(ctx, car.width, car.height, {
    color: car.color,
    spoiler: car.spoiler,
    rimStyle: car.rimStyle,
    headlightTint: car.headlightTint,
    underglow: car.underglow,
    isBraking: inputs.brake,
    isColliding: car.isColliding,
    isGhost: false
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
  ctx.fillStyle = MAZE_THEME.roadAsphalt;
  ctx.fillRect(x, y, mapSize, mapSize);
  ctx.strokeStyle = MAZE_THEME.curbAccent;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, mapSize, mapSize);

  const cellW = mapSize / currentMaze.cols;
  const cellH = mapSize / currentMaze.rows;
  const scaleX = mapSize / (currentMaze.cols * TILE_SIZE);
  const scaleY = mapSize / (currentMaze.rows * TILE_SIZE);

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

  for (let sid in multiplayerGhosts) {
    const g = multiplayerGhosts[sid];
    ctx.fillStyle = g.color || MAZE_THEME.curbYellow;
    ctx.beginPath();
    ctx.arc(x + g.x * scaleX, y + g.y * scaleY, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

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

  const baseTileSize = Math.min(containerW / currentMaze.cols, containerH / currentMaze.rows);
  const tileSize = baseTileSize * fullMapState.zoom;
  const mapWidth = tileSize * currentMaze.cols;
  const mapHeight = tileSize * currentMaze.rows;

  const offsetX = (containerW - mapWidth) / 2 + fullMapState.panX;
  const offsetY = (containerH - mapHeight) / 2 + fullMapState.panY;

  fullMapCtx.save();

  drawMazeSurface(fullMapCtx, currentMaze, tileSize, offsetX, offsetY);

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

  renderWorld();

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
