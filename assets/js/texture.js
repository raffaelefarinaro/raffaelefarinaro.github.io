// Mobile landing texture: one living pixel surface. Slow noise is dithered into
// a few blues; touches push a wave through the same cells, bending the pattern
// and lifting its colour. Nothing is drawn on top of the texture.
(function () {
    const surface = document.getElementById('pixel-texture');
    const hero = document.getElementById('pixel-site');
    if (!surface || !hero) return;

    const mobile = window.matchMedia('(max-width: 600px)');
    const still = window.matchMedia('(prefers-reduced-motion: reduce)');
    const g = surface.getContext('2d');
    const CELL = 6;
    const STEP = 1000 / 60;
    const IDLE_FRAME = 1000 / 15; // the drift is slow, so it needs few frames
    // Dark to light. The surface rests in the first four; only waves reach the rest.
    const PALETTE = ['#1b3273', '#213a82', '#26418f', '#2f4da2', '#4767c4', '#7f9cec', '#d1ddff', '#f1c40f']
        .map(hex => {
            const n = parseInt(hex.slice(1), 16);
            return (255 << 24 | (n & 255) << 16 | (n >> 8 & 255) << 8 | n >> 16) >>> 0;
        });
    const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);

    const LATTICE = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) LATTICE[i] = Math.random();

    let cols = 0, rows = 0, h, prev, next, image, pixels;
    let energy = 0, drift = 0, last = 0, lag = 0, lastDraw = 0, raf = 0, onScreen = true;

    function noise(x, y) {
        const xi = Math.floor(x), yi = Math.floor(y);
        let fx = x - xi, fy = y - yi;
        fx = fx * fx * (3 - 2 * fx);
        fy = fy * fy * (3 - 2 * fy);
        const x0 = xi & 63, x1 = (xi + 1) & 63, y0 = (yi & 63) << 6, y1 = ((yi + 1) & 63) << 6;
        const a = LATTICE[y0 | x0], b = LATTICE[y0 | x1], c = LATTICE[y1 | x0], d = LATTICE[y1 | x1];
        const top = a + (b - a) * fx;
        return top + (c + (d - c) * fx - top) * fy;
    }

    function resize() {
        const c = Math.ceil(hero.clientWidth / CELL), r = Math.ceil(hero.offsetHeight / CELL);
        if (c === cols && r === rows) return;
        cols = surface.width = c;
        rows = surface.height = r;
        surface.style.width = `${c * CELL}px`;
        surface.style.height = `${r * CELL}px`;
        h = new Float32Array(c * r);
        prev = new Float32Array(c * r);
        next = new Float32Array(c * r);
        image = g.createImageData(c, r);
        pixels = new Uint32Array(image.data.buffer);
        energy = 0;
        draw();
    }

    function step() {
        energy = 0;
        if (still.matches) { // light up in place and fade, without travelling
            for (let i = 0; i < h.length; i++) {
                h[i] *= 0.94;
                energy = Math.max(energy, Math.abs(h[i]));
            }
            return;
        }
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const i = y * cols + x, v = h[i];
                const sum = (x ? h[i - 1] : v) + (x < cols - 1 ? h[i + 1] : v) +
                    (y ? h[i - cols] : v) + (y < rows - 1 ? h[i + cols] : v);
                const n = (v + (v - prev[i]) + 0.42 * (sum - 4 * v)) * 0.988;
                next[i] = n;
                if (n > energy) energy = n; else if (-n > energy) energy = -n;
            }
        }
        const spare = prev;
        prev = h; h = next; next = spare;
    }

    function draw() {
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                const i = y * cols + x, v = h[i];
                // The slope of the wave refracts the pattern underneath it.
                const sx = x + (v - (x < cols - 1 ? h[i + 1] : v)) * 30;
                const sy = y + (v - (y < rows - 1 ? h[i + cols] : v)) * 30;
                const warp = noise(sx * 0.035 + drift * 0.5, sy * 0.035) * 3;
                const n = noise(sx * 0.055 + warp, sy * 0.045 - drift + warp) * 0.75 +
                    noise(sx * 0.16 - drift, sy * 0.16 + warp) * 0.25;
                const base = Math.max(0, Math.min(3, (n - 0.24) * 6));
                // Soft curve: spent waves stay visible, fresh ones reach gold.
                const lift = v * 5.5 / (0.16 + Math.abs(v));
                let shade = Math.floor(base + lift + BAYER[(y & 3) << 2 | (x & 3)]);
                if (shade < 0) shade = 0; else if (shade > 7) shade = 7;
                pixels[i] = PALETTE[shade];
            }
        }
        g.putImageData(image, 0, 0);
    }

    function frame(now) {
        raf = requestAnimationFrame(frame);
        const dt = Math.min(50, now - last);
        last = now;
        const active = energy > 0.004;
        if (active) {
            for (lag += dt; lag >= STEP; lag -= STEP) step();
        } else if (energy) {
            h.fill(0); prev.fill(0); energy = 0;
        }
        if (!still.matches) drift += dt * 0.00009;
        else if (!active) { draw(); stop(); return; }
        if (active || now - lastDraw >= IDLE_FRAME) {
            lastDraw = now;
            draw();
        }
    }

    function stop() { cancelAnimationFrame(raf); raf = 0; }
    function sync() {
        const run = mobile.matches && onScreen && !document.hidden;
        if (mobile.matches) resize();
        if (run && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
        if (!run) stop();
    }

    // Coordinates are CSS pixels inside the hero.
    function disturb(px, py, strength, radius) {
        if (!mobile.matches || !cols) return;
        const cx = px / CELL, cy = py / CELL, reach = Math.ceil(radius * 2.5);
        for (let y = Math.max(0, Math.floor(cy - reach)); y <= Math.min(rows - 1, cy + reach); y++) {
            for (let x = Math.max(0, Math.floor(cx - reach)); x <= Math.min(cols - 1, cx + reach); x++) {
                const d = ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (radius * radius);
                const i = y * cols + x, push = strength * Math.exp(-d);
                h[i] = Math.min(1.8, h[i] + push);
                prev[i] = Math.min(1.8, prev[i] + push);
            }
        }
        energy = Math.max(energy, strength);
        sync();
    }
    window.pixelTexture = { disturb };

    let trail = null;
    function local(e) {
        const r = hero.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top, inside: e.clientY < r.bottom };
    }
    window.addEventListener('pointerdown', e => {
        const p = local(e);
        if (!p.inside) return;
        trail = p;
        disturb(p.x, p.y, 1.5, 3);
    }, { passive: true });
    window.addEventListener('pointermove', e => {
        if (!trail) return;
        const p = local(e);
        if (Math.hypot(p.x - trail.x, p.y - trail.y) < CELL * 2) return;
        trail = p;
        if (p.inside) disturb(p.x, p.y, 0.45, 2);
    }, { passive: true });
    ['pointerup', 'pointercancel'].forEach(t => window.addEventListener(t, () => { trail = null; }, { passive: true }));

    new IntersectionObserver(entries => { onScreen = entries[entries.length - 1].isIntersecting; sync(); }).observe(hero);
    new ResizeObserver(sync).observe(hero);
    document.addEventListener('visibilitychange', sync);
    mobile.addEventListener('change', sync);
    still.addEventListener('change', sync);
    sync();
})();
