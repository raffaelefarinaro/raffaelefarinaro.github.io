const canvas = document.getElementById('game-canvas');
const ctx = canvas.getContext('2d');
const ui = document.getElementById('ui');
const hero = document.getElementById('pixel-site');

const HEAD_SIZE = 48;
const SHAKE_DISTANCE = 3;
const GRID_SPACING = 80;
const TARGET_TAPS = 50;

let heads = [];
let particles = [];
let clickEffects = [];
let slices = [];
let cursorTrail = []; // Stores {x, y, life}
let mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
let prevMouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let audioCtx = null;
let isUnlocked = false;

let scareTimer = 0;
const SCARE_DURATION = 40;
const SLICE_INTERVAL = 60;
let pointerDown = false;
let lastSliceTime = 0;
let hadSliceSinceDown = false;
let touchStart = null;
const SWIPE_THRESHOLD = 18;

const colors = [null, '#111111', '#ffccaa', '#ffffff', '#333333'];

// --- IMAGES ---
const headImage = new Image();
headImage.src = 'assets/face.png';

const scaredImage = new Image();
scaredImage.src = 'assets/face_scared.png';

// --- SPRITES ---
// Drawing the 1024px source with a canvas shadow per head each frame is slow in
// Chrome (shadowBlur is a CPU-rasterized blur). Instead we bake the light rim
// into one small offscreen canvas per face, then blit it with no shadow.
const SPRITE_SCALE = 2; // 96px head for the 48px slot, keeps edges crisp on HiDPI
const SPRITE_PAD = 8;   // room for the baked rim so it is not clipped at the edges
let headSprite = null;
let scaredSprite = null;

function makeSprite(img) {
    const size = HEAD_SIZE * SPRITE_SCALE;
    const full = size + SPRITE_PAD * 2;
    const c = document.createElement('canvas');
    c.width = full;
    c.height = full;
    c.drawSize = size;
    c.pad = SPRITE_PAD;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.shadowColor = 'rgba(255,255,255,0.45)';
    x.shadowBlur = 3 * SPRITE_SCALE;
    x.shadowOffsetX = 0;
    x.shadowOffsetY = 0;
    x.drawImage(img, SPRITE_PAD, SPRITE_PAD, size, size);
    return c;
}

function buildSprites() {
    if (headImage.complete && headImage.naturalWidth) headSprite = makeSprite(headImage);
    if (scaredImage.complete && scaredImage.naturalWidth) scaredSprite = makeSprite(scaredImage);
}
headImage.addEventListener('load', buildSprites);
scaredImage.addEventListener('load', buildSprites);

// --- BUTTON TRACKING ---
let buttons = [];

function updateButtonPositions() {
    // Cache button bounding boxes to avoid layout thrashing.
    // Only the hero's own buttons are part of the game's block/lock logic;
    // buttons further down the page (e.g. the WORK section's links) must stay
    // clickable, so they are deliberately excluded.
    const bounds = canvas.getBoundingClientRect();
    const btns = document.querySelectorAll('#pixel-site .pixel-btn');
    buttons = Array.from(btns).map(btn => ({
        element: btn,
        rect: (() => {
            const rect = btn.getBoundingClientRect();
            return { left: rect.left - bounds.left, right: rect.right - bounds.left,
                top: rect.top - bounds.top, bottom: rect.bottom - bounds.top };
        })()
    }));
}

function playExplosionSound() {
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') audioCtx.resume();

        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();

        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, audioCtx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.3);

        gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);

        osc.connect(gain);
        gain.connect(audioCtx.destination);

        osc.start();
        osc.stop(audioCtx.currentTime + 0.3);
    } catch (e) { }
}

function playSliceSound() {
    try {
        if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        if (audioCtx.state === 'suspended') audioCtx.resume();

        const now = audioCtx.currentTime;
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1200, now);
        osc.frequency.exponentialRampToValueAtTime(180, now + 0.12);

        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.25, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

        osc.connect(gain);
        gain.connect(audioCtx.destination);

        osc.start(now);
        osc.stop(now + 0.2);
    } catch (e) { }
}
class Head {
    constructor(x, y, size = HEAD_SIZE) {
        this.size = size;
        this.x = x;
        this.y = y;
        this.baseX = x;
        this.baseY = y;
    }

    update() {
        if (scareTimer > 0 && !reducedMotion) {
            this.x = this.baseX + (Math.random() * 2 - 1) * SHAKE_DISTANCE;
            this.y = this.baseY + (Math.random() * 2 - 1) * SHAKE_DISTANCE;
        } else {
            this.x = this.baseX;
            this.y = this.baseY;
        }
    }

    draw() {
        ctx.imageSmoothingEnabled = false;

        const cx = this.x + this.size / 2;
        const cy = this.y + this.size / 2;
        const angle = Math.atan2(mouse.y - cy, mouse.x - cx);

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(angle);

        const useScared = scareTimer > 0 || isMobileLayout();
        const img = useScared ? scaredImage : headImage;
        const sprite = useScared ? scaredSprite : headSprite;
        if (img.complete) {
            // Pre-baked rim sprite: no per-frame shadow blur (much faster in Chrome).
            ctx.imageSmoothingEnabled = false;
            if (sprite) {
                const pad = sprite.pad / SPRITE_SCALE;
                const draw = this.size + pad * 2;
                ctx.drawImage(sprite, -this.size / 2 - pad, -this.size / 2 - pad, draw, draw);
            } else {
                ctx.drawImage(img, -this.size / 2, -this.size / 2, this.size, this.size);
            }
        }
        ctx.restore();
    }

    isHit(mx, my) {
        const cx = this.x + this.size / 2;
        const cy = this.y + this.size / 2;
        const dist = Math.sqrt((mx - cx) ** 2 + (my - cy) ** 2);
        return dist < (this.size / 2) + 5;
    }

    getRect() {
        return {
            left: this.x,
            right: this.x + this.size,
            top: this.y,
            bottom: this.y + this.size
        };
    }
}

class Particle {
    constructor(x, y, color) {
        this.x = x;
        this.y = y;
        this.size = (Math.random() * 6 + 4);
        this.speedX = (Math.random() - 0.5) * 15;
        this.speedY = (Math.random() - 0.5) * 15;
        this.color = color;
        this.life = 1.0;
    }

    update() {
        this.x += this.speedX;
        this.y += this.speedY;
        this.life -= 0.05;
    }

    draw() {
        ctx.fillStyle = this.color;
        ctx.globalAlpha = Math.max(0, this.life);
        ctx.fillRect(this.x, this.y, this.size, this.size);
        ctx.globalAlpha = 1.0;
    }
}

class ClickEffect {
    constructor(x, y) {
        this.x = x;
        this.y = y;
        this.life = 1.0;
        this.radius = 10;
    }

    update() {
        this.radius += 6;
        this.life -= 0.06;
    }

    draw() {
        const outerRadius = this.radius + 18;
        const gradient = ctx.createRadialGradient(
            this.x,
            this.y,
            this.radius * 0.2,
            this.x,
            this.y,
            outerRadius
        );
        gradient.addColorStop(0, `rgba(255, 230, 120, ${this.life * 0.9})`);
        gradient.addColorStop(0.6, `rgba(255, 120, 40, ${this.life * 0.8})`);
        gradient.addColorStop(1, 'rgba(255, 60, 0, 0)');

        ctx.beginPath();
        ctx.arc(this.x, this.y, outerRadius, 0, Math.PI * 2);
        ctx.fillStyle = gradient;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(this.x, this.y, this.radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 200, 80, ${this.life})`;
        ctx.lineWidth = 2;
        ctx.stroke();
    }
}

class SlicePiece {
    constructor(cx, cy, size, faceAngle, sliceAngle, side) {
        this.cx = cx;
        this.cy = cy;
        this.size = size;
        this.faceAngle = faceAngle;
        this.sliceAngle = sliceAngle;
        this.side = side;
        this.life = 1.0;

        const normal = sliceAngle + Math.PI / 2;
        const speed = 3 + Math.random() * 2;
        this.vx = Math.cos(normal) * speed * side + (Math.random() - 0.5) * 1.2;
        this.vy = Math.sin(normal) * speed * side + 1.2;
        this.rot = (Math.random() * 0.4 + 0.2) * side;
    }

    update() {
        this.cx += this.vx;
        this.cy += this.vy;
        this.rot += 0.02 * this.side;
        this.life -= 0.02;
    }

    draw() {
        const useScared = scareTimer > 0 || isMobileLayout();
        const img = useScared ? scaredImage : headImage;
        if (!img.complete) return;

        ctx.save();
        ctx.globalAlpha = Math.max(0, this.life);
        ctx.translate(this.cx, this.cy);
        ctx.rotate(this.faceAngle + this.rot);

        const sliceAngleRel = this.sliceAngle - this.faceAngle;
        ctx.rotate(sliceAngleRel);
        ctx.beginPath();
        if (this.side > 0) {
            ctx.rect(-this.size, 0, this.size * 2, this.size);
        } else {
            ctx.rect(-this.size, -this.size, this.size * 2, this.size);
        }
        ctx.clip();
        ctx.rotate(-sliceAngleRel);

        ctx.imageSmoothingEnabled = false;
        const sprite = useScared ? scaredSprite : headSprite;
        if (sprite) {
            const pad = sprite.pad / SPRITE_SCALE;
            const draw = this.size + pad * 2;
            ctx.drawImage(sprite, -this.size / 2 - pad, -this.size / 2 - pad, draw, draw);
        } else {
            ctx.drawImage(img, -this.size / 2, -this.size / 2, this.size, this.size);
        }

        ctx.restore();
        ctx.globalAlpha = 1.0;
    }
}

let mobileRespawnTimer = null;

function isMobileLayout() {
    return window.matchMedia('(max-width: 600px)').matches;
}

function scheduleMobileRespawn(delay = 1700) {
    if (mobileRespawnTimer) return;
    mobileRespawnTimer = setTimeout(() => {
        mobileRespawnTimer = null;
        if (isUnlocked || !isMobileLayout()) return;
        pointerDown = false;
        touchStart = null;
        particles = [];
        clickEffects = [];
        slices = [];
        cursorTrail = [];
        createGrid();
    }, delay);
}

function init() {
    document.body.classList.add('playing'); // hide system cursor while playing
    resize();
    createGrid();
    updateButtonPositions();
    animate();
    document.fonts.ready.then(() => {
        updateButtonPositions();
        if (!isUnlocked) createGrid();
    });
}

function spriteFootprint(size) {
    return Math.ceil((size + 2 * SPRITE_PAD / SPRITE_SCALE) * Math.SQRT2 + 2 * SHAKE_DISTANCE);
}

function createGrid() {
    if (isUnlocked) return;

    heads = [];
    const heroRect = document.querySelector('.hero-content').getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();
    const uiRect = ui.getBoundingClientRect();
    if (isMobileLayout()) {
        const slot = document.getElementById('mobile-face');
        const slotRect = slot.getBoundingClientRect();
        const size = Math.round(slotRect.width);
        const x = slotRect.left - canvasRect.left;
        const y = slotRect.top - canvasRect.top;
        heads.push(new Head(x, y, size));
        mouse.x = x + size / 2;
        mouse.y = y + size / 2;
        prevMouse.x = mouse.x;
        prevMouse.y = mouse.y;
        return;
    }
    const protectedRects = [heroRect, uiRect].map(rect => ({
        left: rect.left - canvasRect.left - 32,
        right: rect.right - canvasRect.left + 32,
        top: rect.top - canvasRect.top - 32,
        bottom: rect.bottom - canvasRect.top + 32
    }));
    const area = canvas.width * canvas.height;
    const densityBoost = Math.sqrt(area / (TARGET_TAPS * 1.4));
    const spacing = Math.min(GRID_SPACING, densityBoost);
    // At 45 degrees the padded sprite spans its full diagonal. Reserve
    // that space plus the scare animation's travel before centering the grid.
    const footprint = spriteFootprint(HEAD_SIZE);
    const cols = Math.floor((canvas.width - footprint) / spacing) + 1;
    const rows = Math.floor((canvas.height - footprint) / spacing) + 1;

    const offsetX = (canvas.width - (cols * spacing)) / 2 + (spacing / 2) - (HEAD_SIZE / 2);
    const offsetY = (canvas.height - (rows * spacing)) / 2 + (spacing / 2) - (HEAD_SIZE / 2);

    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const x = offsetX + c * spacing;
            const y = offsetY + r * spacing;

            const overlapsContent = protectedRects.some(rect =>
                x < rect.right && x + HEAD_SIZE > rect.left &&
                y < rect.bottom && y + HEAD_SIZE > rect.top);
            if (!overlapsContent) heads.push(new Head(x, y));
        }
    }

    // Slight delay to ensure DOM is ready for updateButtonPositions if called early
    setTimeout(updateButtonPositions, 100);
}

function resize() {
    // Phones fire resize whenever the address bar moves; ignore those.
    if (canvas.width === hero.clientWidth && canvas.height === hero.offsetHeight) return;
    // Match the page's content width, excluding the vertical scrollbar.
    canvas.width = hero.clientWidth;
    canvas.height = hero.offsetHeight;
    updateButtonPositions();
    if (!isUnlocked) createGrid();
}

function checkCollisions() {
    if (isUnlocked) return;

    buttons.forEach(btnObj => {
        let isBlocked = false;

        // Simple AABB collision check
        // Expand face rect slightly for "safety margin"
        for (let head of heads) {
            const h = head.getRect();
            const b = btnObj.rect;

            // Check intersection (with some padding on heads)
            if (h.left < b.right && h.right > b.left &&
                h.top < b.bottom && h.bottom > b.top) {
                isBlocked = true;
                break;
            }
        }

        if (isBlocked) {
            btnObj.element.classList.add('is-locked');
        } else {
            btnObj.element.classList.remove('is-locked');
        }
    });
}

function drawCursor() {
    // Only the custom red dot/trail is shown while the game is active; once
    // unlocked we restore the system cursor and stop drawing it.
    if (isUnlocked) return;

    // Draw Trail
    for (let i = 0; i < cursorTrail.length; i++) {
        const point = cursorTrail[i];
        ctx.beginPath();
        ctx.arc(point.x, point.y, 4 * point.life, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(231, 76, 60, ${point.life * 0.5})`; // Red trail
        ctx.fill();
        point.life -= 0.1;
    }
    // Cleanup trail
    cursorTrail = cursorTrail.filter(p => p.life > 0);

    // Add new point
    cursorTrail.push({ x: mouse.x, y: mouse.y, life: 1.0 });

    // Draw Laser Pointer
    ctx.beginPath();
    ctx.arc(mouse.x, mouse.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#ff0000';
    ctx.fill();

    // Glow
    ctx.beginPath();
    ctx.arc(mouse.x, mouse.y, 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 0, 0, 0.3)';
    ctx.fill();
}

function animate() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (scareTimer > 0) scareTimer--;

    checkCollisions();

    for (let i = heads.length - 1; i >= 0; i--) {
        heads[i].update();
        heads[i].draw();
    }

    for (let i = particles.length - 1; i >= 0; i--) {
        particles[i].update();
        particles[i].draw();
        if (particles[i].life <= 0) {
            particles.splice(i, 1);
        }
    }

    for (let i = clickEffects.length - 1; i >= 0; i--) {
        clickEffects[i].update();
        clickEffects[i].draw();
        if (clickEffects[i].life <= 0) {
            clickEffects.splice(i, 1);
        }
    }

    for (let i = slices.length - 1; i >= 0; i--) {
        slices[i].update();
        slices[i].draw();
        if (slices[i].life <= 0) {
            slices.splice(i, 1);
        }
    }

    if (!reducedMotion && !isMobileLayout()) drawCursor();

    requestAnimationFrame(animate);
}

function handleInput(e, isClick) {
    if (e.target.closest && e.target.closest('a, button')) return;
    const now = performance.now();
    let cx, cy;

    if (e.type === 'touchend') {
        // For touchend, use changedTouches because touches is empty
        const touch = e.changedTouches[0];
        if (!touchStart || !touchStart.onFace) return;
        if (Math.hypot(touch.clientX - touchStart.clientX, touch.clientY - touchStart.clientY) > SWIPE_THRESHOLD) return;
        cx = touch.clientX;
        cy = touch.clientY;
    } else if (e.type.includes('touch')) {
        // touchstart / touchmove
        cx = e.touches[0].clientX;
        cy = e.touches[0].clientY;
    } else {
        cx = e.clientX;
        cy = e.clientY;
    }

    const bounds = canvas.getBoundingClientRect();
    if (cx < bounds.left || cx > bounds.right || cy < bounds.top || cy > bounds.bottom) return;
    cx -= bounds.left;
    cy -= bounds.top;

    prevMouse.x = mouse.x;
    prevMouse.y = mouse.y;
    mouse.x = cx;
    mouse.y = cy;

    // isClick is true for mousedown and touchend
    if (isClick && !isUnlocked) {
        if (hadSliceSinceDown) {
            return;
        }
        // Prevent synthesized mouse clicks, but never call preventDefault on
        // a touchend the browser marked non-cancelable during scrolling.
        if (e.type === 'touchend' && e.cancelable) {
            e.preventDefault();
        }

        // Priority 1: Click on a Face
        for (let i = heads.length - 1; i >= 0; i--) {
            if (heads[i].isHit(cx, cy)) {
                triggerExplosion(heads[i]);
                playExplosionSound();
                scareTimer = SCARE_DURATION;
                break;
            }
        }


        checkWinCondition();
    }

    if (pointerDown && !isClick && !isUnlocked) {
        let allowSlice = true;
        if (e.type.includes('touch')) {
            if (!touchStart || !touchStart.onFace) {
                allowSlice = false;
            } else {
                const dxStart = mouse.x - touchStart.x;
                const dyStart = mouse.y - touchStart.y;
                if (Math.hypot(dxStart, dyStart) < SWIPE_THRESHOLD || Math.abs(dyStart) > Math.abs(dxStart)) {
                    allowSlice = false;
                }
            }
        }

        if (allowSlice) {
            const dx = mouse.x - prevMouse.x;
            const dy = mouse.y - prevMouse.y;
            const moveDist = Math.hypot(dx, dy);
            if (moveDist > 2 && now - lastSliceTime >= SLICE_INTERVAL) {
                for (let i = heads.length - 1; i >= 0; i--) {
                    if (heads[i].isHit(cx, cy)) {
                        const sliceAngle = Math.atan2(dy, dx);
                        triggerSlice(heads[i], sliceAngle);
                        playSliceSound();
                        scareTimer = SCARE_DURATION;
                        lastSliceTime = now;
                        hadSliceSinceDown = true;
                        break;
                    }
                }
                checkWinCondition();
            }
        }
    }
}

function checkWinCondition() {
    if (heads.length === 0) {
        if (isMobileLayout()) {
            scheduleMobileRespawn(1700);
            return;
        }
        isUnlocked = true;
        document.body.classList.remove('playing'); // show system cursor again
        ui.style.display = 'none'; // Hide the bottom UI text
        // Show the banner
        const banner = document.getElementById('win-banner');
        banner.classList.remove('hidden');
        document.getElementById('continue-btn').focus();

        // Let user use system cursor now
        canvas.style.cursor = 'auto';
        // Remove locked classes
        buttons.forEach(b => b.element.classList.remove('is-locked'));
    } else {
        const __tc = document.querySelector('#ui .ui-watch'); if (__tc) { __tc.textContent = `TARGETS LEFT: ${heads.length}`; } else { ui.innerHTML = `TARGETS LEFT: ${heads.length}`; }
    }
}

function explode(head) {
    const centerX = head.x + head.size / 2;
    const centerY = head.y + head.size / 2;
    for (let i = 0; i < 20; i++) {
        const c = colors[Math.floor(Math.random() * colors.length)];
        particles.push(new Particle(centerX, centerY, c || '#fff'));
    }
}

function triggerExplosion(head) {
    const centerX = head.x + head.size / 2;
    const centerY = head.y + head.size / 2;
    if (isMobileLayout()) window.pixelTexture?.disturb(centerX, centerY, 1.8, 9);
    else clickEffects.push(new ClickEffect(centerX, centerY));

    const removed = [];
    for (let i = heads.length - 1; i >= 0; i--) {
        const target = heads[i];
        const tx = target.x + target.size / 2;
        const ty = target.y + target.size / 2;
        const dist = Math.hypot(tx - centerX, ty - centerY);
        if (dist <= head.size * 2.2) {
            removed.push(target);
            heads.splice(i, 1);
        }
    }

    if (!removed.includes(head)) {
        const index = heads.indexOf(head);
        if (index !== -1) {
            heads.splice(index, 1);
        }
        removed.push(head);
    }

    removed.forEach(explode);
}

function triggerSlice(head, sliceAngle) {
    const centerX = head.x + head.size / 2;
    const centerY = head.y + head.size / 2;
    const faceAngle = Math.atan2(mouse.y - centerY, mouse.x - centerX);

    const index = heads.indexOf(head);
    if (index !== -1) {
        heads.splice(index, 1);
    }

    if (isMobileLayout()) {
        for (let t = -1; t <= 1; t += 0.25) {
            window.pixelTexture?.disturb(centerX + Math.cos(sliceAngle) * head.size * t,
                centerY + Math.sin(sliceAngle) * head.size * t, 0.9, 3);
        }
    }

    slices.push(new SlicePiece(centerX, centerY, head.size, faceAngle, sliceAngle, 1));
    slices.push(new SlicePiece(centerX, centerY, head.size, faceAngle, sliceAngle, -1));
}

window.addEventListener('resize', resize);
new ResizeObserver(resize).observe(hero);
window.addEventListener('scroll', updateButtonPositions); // Scroll might shift relative positions
window.addEventListener('mousemove', e => handleInput(e, false));
window.addEventListener('mousedown', e => {
    pointerDown = true;
    hadSliceSinceDown = false;
    handleInput(e, true);
});
window.addEventListener('mouseup', () => {
    pointerDown = false;
});
window.addEventListener('mouseleave', () => {
    pointerDown = false;
});
window.addEventListener('touchstart', e => {
    pointerDown = true;
    hadSliceSinceDown = false;
    const touch = e.touches[0];
    const bounds = canvas.getBoundingClientRect();
    const x = touch.clientX - bounds.left;
    const y = touch.clientY - bounds.top;
    touchStart = {
        clientX: touch.clientX,
        clientY: touch.clientY,
        x,
        y,
        onFace: heads.some(head => head.isHit(x, y)),
        time: performance.now()
    };
    handleInput(e, false);
}, { passive: false });
window.addEventListener('touchmove', e => {
    // Keep native page scrolling available while the optional game is active.
    handleInput(e, false);
}, { passive: false });
// Switch to touchend for clicking
window.addEventListener('touchend', e => {
    pointerDown = false;
    handleInput(e, true);
    touchStart = null;
}, { passive: false });
window.addEventListener('touchcancel', () => {
    pointerDown = false;
    touchStart = null;
}, { passive: true });

// Until the visitor opens the site, CSS keeps everything after the hero out of
// the layout on phones, so there is nothing to scroll to. The class is set in
// the document head to avoid a flash of the full page.
function initMobileLanding() {
    const root = document.documentElement;
    if (!root.classList.contains('landing-only')) return;
    document.querySelectorAll('#pixel-site a[href^="#"]').forEach(link => {
        link.addEventListener('click', event => {
            if (!root.classList.contains('landing-only') || !isMobileLayout()) return;
            event.preventDefault();
            root.classList.remove('landing-only');
            // The URL stays clean on purpose: a leftover hash would skip the
            // landing on the next visit.
            document.querySelector(link.getAttribute('href')).scrollIntoView({
                behavior: reducedMotion ? 'auto' : 'smooth'
            });
        });
    });
}

initMobileLanding();
init();
